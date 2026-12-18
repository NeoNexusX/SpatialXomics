/**
 * On-demand reader for MassFlow MSI Zarr v1.1 data (stored in OSS, served via CDN).
 *
 * Intensities live in up to two groups, each carrying row_axis + encoding
 * attributes; the first one present is the main data group:
 *   - ion_image/ (ion-major, continuous) → ion image + mean spectrum
 *   - spectra/   (pixel-major) → processed: TIC image + per-pixel spectrum;
 *     continuous (next to ion_image/): per-pixel spectrum + region comparison
 *
 * The v1.0 layout (everything in a single data/ group) is not supported:
 * init() rejects it with {@link ZarrIncompatibleError}.
 *
 * Layout:
 *   <root>/zarr.json            — root attributes (format, spatial_shape, etc.)
 *   <root>/metadata/zarr.json   — semantic metadata
 *   <root>/axes/coordinates     — (n_pixels, 3) uint32, pixel coordinates; row p of
 *                                 spectra/ belongs to coordinates[p], but row order
 *                                 says nothing about position in the image
 *   <root>/axes/mz              — shared m/z axis (continuous only)
 *   <root>/ion_image/zarr.json  — row_axis=ion + encoding=continuous
 *   <root>/spectra/zarr.json    — row_axis=pixel + encoding
 *   <root>/<group>/intensity/   — 1D float32, flattened intensity values
 *   <root>/<group>/offsets/     — (n_rows+1,) int64, row boundary indices
 *   <root>/spectra/mz/          — per-point m/z (processed only)
 *   <root>/stats/mean_spectrum/ — optional, pre-computed mean spectrum
 *   <root>/stats/tic/           — optional, pre-computed TIC (both modes)
 *
 * All reads go through the run's shared ZarrReader (zarrita parses and decodes;
 * requests share one page-wide queue; decoded chunks share one byte-budgeted
 * cache). Offsets are read per chunk on demand and kept; see rowGroup.ts for
 * row reads and regionStats.ts for region comparison.
 */

import { zarrSettings, type ZarrConfig } from '@/shared/config/zarr'
import type { SpatialIndex } from './spatialIndex'
import { SharedRequests, withReadScope, type ReadOptions } from './sharedRequest'
import { setZarrConcurrency } from './zarrFetch'
import {
  acquireZarrReader,
  releaseZarrReader,
  type NumericData,
  type ZarrArray,
  type ZarrGroup,
  type ZarrReader,
} from './zarrReader'
import { RowGroup, toFloat32, toFloat64 } from './rowGroup'
import {
  computeRegionStats,
  RegionStatsUnavailableError,
  type RegionStats,
  type RegionStatsOptions,
} from './regionStats'
import type { DataMode, RootAttrs, DataAttrs, MetadataAttrs, PixelSpectrum } from './types/zarr'

// ---------- errors ----------

/**
 * The store is not in the MassFlow MSI Zarr v1.1 layout (e.g. a v1.0 single
 * data/ group). The UI shows a localized "incompatible format" message for it
 * instead of the raw reader error.
 */
export class ZarrIncompatibleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZarrIncompatibleError'
  }
}

/** 没有预计算的 TIC（stats/tic 缺失，或长度与像素数对不上）。前端不再自行计算 TIC */
export class MissingTicError extends Error {
  readonly reason: 'missing' | 'length'

  constructor(reason: 'missing' | 'length', message: string) {
    super(message)
    this.name = 'MissingTicError'
    this.reason = reason
  }
}

export {
  RegionStatsUnavailableError,
  RegionScanDeclinedError,
  type ScanEstimate,
} from './regionStats'

// ---------- options / results ----------

export type ZarrStoreOptions = Partial<ZarrConfig>

export interface RegionComparisonOptions extends Omit<RegionStatsOptions, 'binning' | 'window'> {
  /** processed 的 m/z 箱宽（Da）；continuous 按共享 m/z 轴的位置分箱，不用它 */
  binWidth: number
}

export interface RegionComparisonData extends RegionStats {
  /** 每个区域的像素（行）数 */
  pixelCount: number[]
}

// ---------- helpers ----------

/**
 * 只缓存派生对象（空间索引和行索引）。原始数组的去重及缓存归 ZarrReader。
 */
class DerivedValue<T> {
  private current: T | null = null
  private pending = new SharedRequests<0, T>()

  async get(options: ReadOptions, load: (options: ReadOptions) => Promise<T>): Promise<T> {
    options.signal?.throwIfAborted()
    if (this.current) return this.current
    return this.pending.run(0, options, async (demand) => {
      const value = await load(demand)
      demand.signal.throwIfAborted()
      this.current = value
      return value
    })
  }

  clear(): void {
    this.current = null
    this.pending.clear()
  }
}

/**
 * Validate a data group's row_axis + encoding. A group that exists without
 * them is a hard error, and so is an unknown value — a writer bug (e.g.
 * encoding: "raw") used to slip through a truthiness check and make every
 * `_dataMode === 'continuous'/'processed'` test silently false, leaving a
 * blank result page with no error.
 */
function dataGroupAttrs(path: string, group: ZarrGroup): DataAttrs {
  const rowAxis = group.attrs?.row_axis
  const encoding = group.attrs?.encoding
  if (!rowAxis || !encoding) {
    throw new Error(
      `[ZarrStore] ${path}/zarr.json missing required attributes (row_axis, encoding)`,
    )
  }
  if (rowAxis !== 'pixel' && rowAxis !== 'ion') {
    throw new Error(
      `[ZarrStore] ${path}/zarr.json invalid row_axis: ${JSON.stringify(rowAxis)} (expected "pixel" | "ion")`,
    )
  }
  if (encoding !== 'continuous' && encoding !== 'processed') {
    throw new Error(
      `[ZarrStore] ${path}/zarr.json invalid encoding: ${JSON.stringify(encoding)} (expected "continuous" | "processed")`,
    )
  }
  return { row_axis: rowAxis, encoding }
}

function isPixelGroup(group: ZarrGroup | null, mode: DataMode) {
  return group?.attrs.row_axis === 'pixel' && group.attrs.encoding === mode
}

function asUint32(data: NumericData): Uint32Array {
  return data instanceof Uint32Array ? data : Uint32Array.from(data as ArrayLike<number>)
}

// ---------- main store ----------

export class ZarrStore {
  private readonly reader: ZarrReader
  private readonly settings: ZarrConfig
  private spectraAvailable?: boolean
  private initialIndex?: Promise<SpatialIndex>
  private _disposed = false

  private _dataMode: DataMode | null = null
  private _rowAxis: 'pixel' | 'ion' | null = null
  private _spatialShape: [number, number] | null = null
  private coordinateBase = 1
  private _metadataAttrs: MetadataAttrs | null = null

  /** continuous 首图用的 ion_image（离子主序） */
  private main: RowGroup | null = null
  /** 两种模式都按需打开像素主序的 spectra 组 */
  private readonly pixelRows = new DerivedValue<RowGroup>()
  private coordinatesArray: ZarrArray | null = null
  private axesMzArray: ZarrArray | null = null
  private ticArray: ZarrArray | null = null

  private readonly pixelIndex = new DerivedValue<SpatialIndex>()
  private coordinates: Uint32Array | null = null
  private mzAxis: Float64Array | null = null

  constructor(zarrUrl: string, options: ZarrStoreOptions = {}) {
    this.settings = zarrSettings(options)
    setZarrConcurrency(this.settings.maxConcurrency, this.settings.backgroundConcurrency)
    this.reader = acquireZarrReader(zarrUrl, {
      config: this.settings,
    })
  }

  /** 释放缓存、取消请求；之后不能再用 */
  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this.coordinates = null
    this.pixelIndex.clear()
    this.mzAxis = null
    this.pixelRows.clear()
    this._metadataAttrs = null
    this.initialIndex = undefined
    this.main = null
    this.coordinatesArray = this.axesMzArray = this.ticArray = null
    releaseZarrReader(this.reader)
  }

  // ========== public accessors ==========

  get dataMode(): DataMode {
    if (!this._dataMode) throw new Error('[ZarrStore] call init() first')
    return this._dataMode
  }

  get rowAxis(): 'pixel' | 'ion' {
    if (!this._rowAxis) throw new Error('[ZarrStore] call init() first')
    return this._rowAxis
  }

  get spatialShape(): [number, number] {
    if (!this._spatialShape) throw new Error('[ZarrStore] call init() first')
    return this._spatialShape
  }

  get metadataAttrs(): MetadataAttrs | null {
    return this._metadataAttrs
  }

  /** 是否已确认存在 stats/tic（continuous 会在首次归一化时检查） */
  get hasTIC(): boolean {
    return !!this.ticArray
  }

  /** continuous 数据是否带像素主序的 spectra 组（像素谱、区域比较要用） */
  get hasSpectra(): boolean {
    return this._dataMode === 'continuous' && !!this.spectraAvailable
  }

  // ========== lifecycle ==========

  /** Only the current image gates the workbench. Each array starts its own
   * data read when its metadata arrives, without a page-wide metadata barrier. */
  init(options: ReadOptions = {}, initialImage = false): Promise<void> {
    return withReadScope(options, (read) => this.openLayout(read, initialImage))
  }

  private async openLayout(options: ReadOptions, initialImage: boolean) {
    this.initialIndex = undefined
    const root = this.reader.group('', options).then((group) => {
      const attrs = group?.attrs as unknown as RootAttrs | undefined
      if (!attrs) throw new Error('[ZarrStore] root zarr.json not found')
      this.validateRootAttrs(attrs)
      this._spatialShape = attrs.spatial_shape
      this.coordinateBase = attrs.coordinate_base
    })
    const coordinates = this.reader
      .requireArray('axes/coordinates', { ...options, strict: true })
      .then((arr) => {
        if (arr.shape.length !== 2 || arr.shape[1] !== 3)
          throw new Error('[ZarrStore] axes/coordinates: expected (n, 3)')
        this.coordinatesArray = arr
      })
    // A manual retry can reuse the verified layout, even if the first
    // probe of the optional pixel spectra was cancelled.
    const resolved = this._dataMode
      ? Promise.resolve(this._dataMode === 'processed' ? 'spectra' : 'ion_image')
      : this.resolveLayout(options)
    const layout = resolved.then(async (path) => {
      if (path === 'spectra') {
        this.ticArray = await this.reader.array('stats/tic', { ...options, strict: true })
        if (initialImage) {
          if (!this.ticArray) throw new MissingTicError('missing', '[ZarrStore] missing stats/tic')
          await this.reader.readAll(this.ticArray, options)
        }
        return
      }
      await Promise.all([
        this.reader.requireArray('axes/mz', { ...options, strict: true }).then(async (arr) => {
          this.axesMzArray = arr
          if (initialImage) await this.loadMzAxis(options)
        }),
        (this.main ? Promise.resolve(this.main) : this.openRows('ion_image', false, options)).then(
          async (rows) => {
            this.main = rows
            // The default selection is the middle ion. Only read its offsets.
            if (initialImage && rows.rowCount)
              await rows.bounds(Math.floor(rows.rowCount / 2), options)
          },
        ),
      ])
    })
    const spatial = Promise.all([root, coordinates])
    const ready = Promise.all([spatial, layout])
    if (initialImage) {
      // An index failure must surface even if TIC/axis is stalled. A successful
      // index must not delay fetching ion slices: the raster joins it below.
      const index = spatial.then(() => this.loadPixelIndex(options))
      this.initialIndex = index
      await Promise.race([ready, index.then(() => ready)])
    } else {
      await ready
    }
    options.signal?.throwIfAborted()
    if (
      this.main &&
      (this.axesMzArray?.shape.length !== 1 || this.axesMzArray.shape[0] !== this.main.rowCount)
    ) {
      throw new Error('[ZarrStore] shared m/z axis does not match ion_image rows')
    }
  }

  private async openRows(path: string, processed: boolean, options: ReadOptions) {
    const [intensity, offsets, mz] = await Promise.all([
      this.reader.requireArray(path + '/intensity', options),
      this.reader.requireArray(path + '/offsets', { ...options, strict: true }),
      processed ? this.reader.requireArray(path + '/mz', options) : null,
    ])
    return new RowGroup(this.reader, intensity, offsets, mz)
  }

  private async ensurePixels(options: ReadOptions) {
    if (this.spectraAvailable === undefined) {
      const group = await this.reader.group('spectra', options)
      options.signal?.throwIfAborted()
      this.spectraAvailable = isPixelGroup(group, this.dataMode)
    }
    if (!this.spectraAvailable) return null
    return this.pixelRows.get(options, (read) =>
      this.openRows('spectra', this.dataMode === 'processed', read),
    )
  }

  async loadMetadata() {
    const group = await this.reader.group('metadata', { priority: 'background' })
    if (!this._disposed) this._metadataAttrs = (group?.attrs as MetadataAttrs | undefined) ?? null
    return this._metadataAttrs
  }

  private async resolveLayout(options: ReadOptions) {
    const probe = new AbortController()
    const signal = options.signal ? AbortSignal.any([options.signal, probe.signal]) : probe.signal
    const read = async (path: 'spectra' | 'ion_image') => {
      try {
        const group = await this.reader.group(path, { ...options, signal })
        return { path, group, error: undefined }
      } catch (error) {
        return { path, group: null, error }
      }
    }
    // Fast processed runs never probe ion_image. After 300 ms either
    // compatible group may resolve the layout without waiting for the other.
    const spectra = read('spectra')
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const slow = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 300)
      })
      const early = await Promise.race([spectra, slow])
      signal.throwIfAborted()
      const pending = new Map([['spectra', spectra]])
      if (!early) pending.set('ion_image', read('ion_image'))
      let failure: unknown
      while (pending.size) {
        const { path, group, error } = await Promise.race(pending.values())
        signal.throwIfAborted()
        pending.delete(path)
        if (error) failure ??= error
        if (path === 'spectra') {
          if (!error) this.spectraAvailable = isPixelGroup(group, 'continuous')
          if (!isPixelGroup(group, 'processed')) {
            if (early) pending.set('ion_image', read('ion_image'))
            continue
          }
          this.spectraAvailable = true
        }
        if (!group) continue
        const attrs = dataGroupAttrs(path, group)
        if (path === 'ion_image' && (attrs.encoding !== 'continuous' || attrs.row_axis !== 'ion'))
          throw new Error('Invalid ion_image layout')
        this._rowAxis = attrs.row_axis
        this._dataMode = attrs.encoding
        return path
      }
      if (failure) throw failure
      throw new ZarrIncompatibleError('No compatible MassFlow MSI Zarr v1.1 image group')
    } finally {
      clearTimeout(timer)
      probe.abort()
    }
  }

  // ========== common data ==========

  /** Load pixel coordinates. Shape (n_pixels, 3), dtype uint32, one-based. */
  async loadCoordinates(options: ReadOptions = {}): Promise<Uint32Array> {
    options.signal?.throwIfAborted()
    if (this.coordinates) return this.coordinates
    if (!this.coordinatesArray) throw new Error('[ZarrStore] call init() first')
    const { data } = await this.reader.readAll(this.coordinatesArray, options)
    options.signal?.throwIfAborted()
    if (this._disposed) throw new DOMException('Store disposed', 'AbortError')
    return (this.coordinates ??= asUint32(data))
  }

  /**
   * 格子 → 行号表（H×W，-1 为没有数据）。同一格子有多行时取第一行，与原来
   * 按坐标逐个比较时的取法一致。顺带生成已采集掩膜。
   */
  private async loadPixelIndex(options: ReadOptions = {}): Promise<SpatialIndex> {
    return this.pixelIndex.get(options, async (options) => {
      const coords = await this.loadCoordinates(options)
      const [height, width] = this.spatialShape
      return this.reader.workers.run(
        { kind: 'index', coords, height, width, base: this.coordinateBase },
        options.signal,
        [],
        coords.length >= 196608,
      )
    })
  }

  private indexForImage(options: ReadOptions) {
    // Hand the initial request to the first image only. A rejected promise
    // must not poison later reads, and other consumers need their own signal.
    const initial = this.initialIndex
    this.initialIndex = undefined
    return initial ?? this.loadPixelIndex(options)
  }

  /**
   * Row-major H×W raster of the acquired grid cells (1 = the cell has a
   * spectrum). Ion and TIC images hold 0 both where an ion is missing and where
   * nothing was acquired, so only the coordinates tell the two apart.
   */
  async loadAcquiredRaster(): Promise<Uint8Array> {
    return (await this.loadPixelIndex()).acquired
  }

  /**
   * 点击的格子（0-based 列、行）→ 像素行号。点中的格子没有数据时，在
   * tolerance 格以内找最近的像素（距离相同取行号小的）；都没有返回 -1。
   */
  async findPixelByPosition(col: number, row: number, tolerance: number = 1.5): Promise<number> {
    const { table } = await this.loadPixelIndex()
    const [height, width] = this.spatialShape
    const reach = Math.floor(tolerance)
    let best = -1
    let bestDist = Infinity
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const r = row + dy
        const c = col + dx
        if (r < 0 || r >= height || c < 0 || c >= width) continue
        const p = table[r * width + c]!
        if (p < 0) continue
        const dist = Math.sqrt(dx * dx + dy * dy)
        if (dist > tolerance) continue
        if (dist < bestDist || (dist === bestDist && p < best)) {
          bestDist = dist
          best = p
        }
      }
    }
    return best
  }

  /** 1-based 采集坐标 (x, y) → 像素行号，没有采集返回 -1 */
  async findPixelByXY(x: number, y: number, options: ReadOptions = {}): Promise<number> {
    options.signal?.throwIfAborted()
    const { table } = await this.loadPixelIndex(options)
    options.signal?.throwIfAborted()
    const [height, width] = this.spatialShape
    const col = x - this.coordinateBase
    const row = y - this.coordinateBase
    if (row < 0 || row >= height || col < 0 || col >= width) return -1
    return table[row * width + col]!
  }

  /** 共享 m/z 轴（仅 continuous）；processed 返回 null */
  async loadMzAxis(options: ReadOptions = {}): Promise<Float64Array | null> {
    if (this._dataMode === 'processed') return null
    options.signal?.throwIfAborted()
    if (this.mzAxis) return this.mzAxis
    if (!this.axesMzArray) throw new Error('[ZarrStore] axes/mz metadata not loaded')
    const { data } = await this.reader.readAll(this.axesMzArray, options)
    options.signal?.throwIfAborted()
    if (this._disposed) throw new DOMException('Store disposed', 'AbortError')
    return (this.mzAxis ??= toFloat64(data))
  }

  private async mapPixels(
    values: Float32Array | Float64Array,
    index: SpatialIndex,
    options: ReadOptions,
    owned = false,
  ) {
    return this.reader.workers.run(
      { kind: 'map', values, cells: index.pixelToCell, size: index.table.length },
      options.signal,
      owned ? [values.buffer] : [],
      values.length >= 65536,
    )
  }

  /** Dense aligned slices can share the decoded chunk. Other ranges own their buffers. */
  private async readIonSlice(rows: RowGroup, index: number, pixels: number, options: ReadOptions) {
    const [from, to] = await rows.bounds(index, options)
    if (to - from !== pixels)
      throw new Error(`Ion ${index}: expected ${pixels} pixels, got ${to - from}`)
    if (rows.chunkSize === pixels && from === index * pixels) {
      const chunk = await this.reader.readChunk(rows.intensity, [index], options)
      const values = toFloat32(chunk)
      return { values, owned: values !== chunk }
    }
    const range = await this.reader.readRange(rows.intensity, from, to, options)
    return { values: toFloat32(range), owned: true }
  }

  private async sumIonSlices(rows: RowGroup, indices: number[], options: ReadOptions) {
    const pixels = this.coordinatesArray!.shape[0]!
    const progress = (done: number) =>
      options.onProgress?.('/ion_image/intensity', done, indices.length)
    progress(0)
    if (indices.length === 1) {
      const slice = await this.readIonSlice(rows, indices[0]!, pixels, options)
      progress(1)
      return slice
    }

    let sum: Float32Array = new Float32Array(pixels)
    const window = this.settings.ionReadWindow
    for (let start = 0; start < indices.length; start += window) {
      options.signal?.throwIfAborted()
      const batch = indices.slice(start, start + window)
      const parts = await Promise.all(batch.map((i) => this.readIonSlice(rows, i, pixels, options)))
      // Let structured clone copy shared chunks. Only private buffers can be detached.
      const slices = parts.map((part) => part.values)
      const transfer: Transferable[] = [sum.buffer]
      for (const part of parts) if (part.owned) transfer.push(part.values.buffer)
      sum = await this.reader.workers.run(
        { kind: 'sum', sum, slices },
        options.signal,
        transfer,
        pixels * slices.length >= 65536,
      )
      progress(start + batch.length)
    }
    return { values: sum, owned: true }
  }

  async getSummedIonImageByMzIndices(
    mzIndices: number[],
    options: ReadOptions = {},
  ): Promise<Float32Array> {
    const rows = this.main
    if (!rows || this.dataMode !== 'continuous')
      throw new Error('[ZarrStore] ion images need ion_image')
    if (
      !mzIndices.length ||
      mzIndices.some((i) => !Number.isInteger(i) || i < 0 || i >= rows.rowCount)
    )
      throw new RangeError('Invalid ion selection')
    return withReadScope(options, async (read) => {
      const [index, sum] = await Promise.all([
        this.indexForImage(read),
        this.sumIonSlices(rows, mzIndices, read),
      ])
      return this.mapPixels(sum.values, index, read, sum.owned)
    })
  }

  async loadMeanSpectrum(): Promise<Float32Array | null> {
    if (this.dataMode !== 'continuous') return null
    const options = { priority: 'background' } as const
    const arr = await this.reader.array('stats/mean_spectrum', { strict: true, ...options })
    if (!arr) return null
    return toFloat32((await this.reader.readAll(arr, options)).data)
  }

  async loadTIC(options: ReadOptions = {}): Promise<Float32Array> {
    return withReadScope(options, async (options) => {
      if (!this.ticArray && this.dataMode === 'continuous') {
        this.ticArray = await this.reader.array('stats/tic', { ...options, strict: true })
      }
      if (!this.ticArray) throw new MissingTicError('missing', '[ZarrStore] missing stats/tic')
      const [whole, index] = await Promise.all([
        this.reader.readAll(this.ticArray, options),
        this.indexForImage(options),
      ])
      if (whole.data.length !== index.pixelToCell.length)
        throw new MissingTicError('length', '[ZarrStore] stats/tic length mismatch')
      const values = whole.data instanceof Float32Array ? whole.data : toFloat64(whole.data)
      return this.mapPixels(values, index, options, values !== whole.data)
    })
  }

  // ========== pixel spectrum ==========

  /**
   * 一个像素的谱（像素行号，即 axes/coordinates 的顺序）。
   *
   * processed：mz 与 intensity 都取 [offsets[p], offsets[p+1])；空谱返回 null。
   * continuous：从 spectra 组取这一行，m/z 直接用共享轴（不复制）。
   */
  async getPixelSpectrum(
    pixelIndex: number,
    options: ReadOptions = {},
  ): Promise<PixelSpectrum | null> {
    if (!this._dataMode) throw new Error('[ZarrStore] call init() first')
    const continuous = this._dataMode === 'continuous'
    return withReadScope(options, async (options) => {
      const rows = await this.ensurePixels(options)
      if (!rows) {
        throw new Error(
          '[ZarrStore] pixel spectra require the spectra group (row_axis=pixel, encoding=continuous)',
        )
      }
      if (!Number.isInteger(pixelIndex) || pixelIndex < 0 || pixelIndex >= rows.rowCount) {
        throw new Error(
          `[ZarrStore] pixelIndex out of range: ${pixelIndex} (total ${rows.rowCount} pixels)`,
        )
      }

      const [row, coords, mzAxis] = await Promise.all([
        rows.readRow(pixelIndex, options),
        this.loadCoordinates(options),
        continuous ? this.loadMzAxis(options) : Promise.resolve(null),
      ])
      const x = coords[pixelIndex * 3]!
      const y = coords[pixelIndex * 3 + 1]!

      if (continuous) {
        if (!mzAxis) throw new Error('[ZarrStore] spectra offsets or m/z axis unavailable')
        // 与区域统计同样的稠密行约定：第 k 个值是共享轴第 k 个位置的强度
        if (row.end - row.start !== mzAxis.length) {
          throw new Error(
            `[ZarrStore] spectra row ${pixelIndex} has ${row.end - row.start} values, expected ${mzAxis.length} (m/z axis length)`,
          )
        }
        return { pixelIndex, x, y, mz: mzAxis, intensity: row.intensity }
      }

      if (row.start === row.end) return null // 空谱
      return { pixelIndex, x, y, mz: row.mz!, intensity: row.intensity }
    })
  }

  // ========== region comparison ==========

  /**
   * 区域比较的统计：rasters 是若干个 H×W 区域栅格（1 = 属于该区域）。
   * 每个像素按自己的坐标判断属于哪些区域（区域可以离散，行序与空间无关），
   * 再只读这些像素用到的数据 chunk。continuous 按共享 m/z 轴的位置分箱，
   * processed 按 binWidth 分箱。详见 regionStats.ts。
   */
  async compareRegions(
    rasters: Uint8Array[],
    options: RegionComparisonOptions,
  ): Promise<RegionComparisonData> {
    if (!this._dataMode) throw new Error('[ZarrStore] call init() first')
    const continuous = this._dataMode === 'continuous'
    return withReadScope({ signal: options.signal, priority: 'background' }, async (read) => {
      const rows = await this.ensurePixels(read)
      if (!rows) {
        throw new RegionStatsUnavailableError(
          '[ZarrStore] region comparison needs the pixel-major spectra group',
        )
      }
      const [index, mzAxis] = await Promise.all([
        this.loadPixelIndex(read),
        continuous ? this.loadMzAxis(read) : Promise.resolve(null),
      ])
      const nPixels = index.pixelToCell.length
      if (rows.rowCount !== nPixels) {
        throw new Error(
          `[ZarrStore] spectra has ${rows.rowCount} rows but axes/coordinates has ${nPixels} pixels`,
        )
      }

      const membership = new Uint8Array(nPixels)
      const pixelCount = rasters.map(() => 0)
      for (let p = 0; p < nPixels; p++) {
        const cell = index.pixelToCell[p]!
        if (cell < 0) continue
        let bits = 0
        for (let r = 0; r < rasters.length; r++) {
          if (rasters[r]![cell]) {
            bits |= 1 << r
            pixelCount[r]!++
          }
        }
        membership[p] = bits
      }
      // 有区域一个采集像素都没有时不必扫描，交给调用方提示
      if (pixelCount.some((count) => count === 0)) {
        return {
          mz: new Float64Array(0),
          sum: rasters.map(() => new Float64Array(0)),
          count: rasters.map(() => new Int32Array(0)),
          pixelCount,
        }
      }

      const stats = await computeRegionStats(rows, membership, rasters.length, {
        binning: continuous
          ? { kind: 'axis', axis: mzAxis! }
          : { kind: 'width', width: options.binWidth },
        window: this.settings.scanWindow,
        signal: read.signal,
        onProgress: options.onProgress,
        confirm: options.confirm,
      })
      return { ...stats, pixelCount }
    })
  }

  // ========== internal ==========

  private validateRootAttrs(attrs: RootAttrs): void {
    if (attrs.format !== 'massflow.msi_zarr') {
      throw new Error(`[ZarrStore] unsupported format: ${attrs.format}, expected massflow.msi_zarr`)
    }
    if (attrs.write_state !== 'complete') {
      throw new Error(
        `[ZarrStore] dataset write_state is "${attrs.write_state}", expected "complete"`,
      )
    }
    if (!attrs.spatial_shape || attrs.spatial_shape.length !== 2) {
      throw new Error(`[ZarrStore] invalid spatial_shape: ${JSON.stringify(attrs.spatial_shape)}`)
    }
  }
}
