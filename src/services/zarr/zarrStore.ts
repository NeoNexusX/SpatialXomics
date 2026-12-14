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

export interface ZarrStoreOptions {
  /** 解码后 chunk 缓存的容量（MB），config.json 的 zarr.chunkCacheMB */
  chunkCacheMB?: number
  /** 整页请求的并发上限，config.json 的 zarr.maxConcurrency */
  maxConcurrency?: number
  /** 区域扫描同时预取的 chunk 数，config.json 的 zarr.scanWindow */
  scanWindow?: number
}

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
 * 只读一次的数据：并发调用共用一次读取，失败后下次重读；
 * store 释放后，还在路上的结果不再留下。
 */
class LoadOnce<T> {
  current: T | null = null
  private pending: Promise<T> | null = null

  constructor(private readonly disposed: () => boolean) {}

  async get(load: () => Promise<T>): Promise<T> {
    if (this.current) return this.current
    if (this.pending) return this.pending
    const pending = load().then((value) => {
      if (!this.disposed()) this.current = value
      return value
    })
    this.pending = pending
    try {
      return await pending
    } finally {
      if (this.pending === pending) this.pending = null
    }
  }

  clear(): void {
    this.current = null
    this.pending = null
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

/** 一个组 zarr.json 的读取结果：组不存在时 group 为 null；读取出错时带上 error */
interface GroupRead {
  group: ZarrGroup | null
  error?: unknown
}

/** 非致命读取：失败按缺失处理 */
function optional<T>(read: Promise<T>): Promise<T | null> {
  return read.then(
    (value) => value,
    () => null,
  )
}

/** 致命读取：失败以 Error 值返回，等同一轮请求全部结束后再由调用方抛出 */
function required<T>(read: Promise<T>): Promise<T | Error> {
  return read.then(
    (value) => value,
    (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
  )
}

function asUint32(data: NumericData): Uint32Array {
  return data instanceof Uint32Array ? data : Uint32Array.from(data as ArrayLike<number>)
}

// ---------- main store ----------

export class ZarrStore {
  private readonly reader: ZarrReader
  private readonly scanWindow: number
  private _disposed = false

  private _dataMode: DataMode | null = null
  private _rowAxis: 'pixel' | 'ion' | null = null
  private _spatialShape: [number, number] | null = null
  private coordinateBase = 1
  private _metadataAttrs: MetadataAttrs | null = null

  /** 主数据组：continuous 为 ion_image（离子主序），processed 为 spectra */
  private main: RowGroup | null = null
  /** 像素主序的谱：processed 就是主数据组；continuous 为 spectra 组（可能没有） */
  private pixelRows: RowGroup | null = null
  private coordinatesArray: ZarrArray | null = null
  private axesMzArray: ZarrArray | null = null
  private ticArray: ZarrArray | null = null
  private meanSpectrumArray: ZarrArray | null = null

  private coordinates = new LoadOnce<Uint32Array>(() => this._disposed)
  private pixelIndex = new LoadOnce<{ table: Int32Array; acquired: Uint8Array }>(
    () => this._disposed,
  )
  private mzAxis = new LoadOnce<Float64Array>(() => this._disposed)
  private meanSpectrum = new LoadOnce<Float32Array>(() => this._disposed)

  constructor(zarrUrl: string, options: ZarrStoreOptions = {}) {
    if (options.maxConcurrency) setZarrConcurrency(options.maxConcurrency)
    this.reader = acquireZarrReader(zarrUrl, {
      chunkCacheBytes: (options.chunkCacheMB ?? 128) * 1024 * 1024,
    })
    this.scanWindow = Math.max(1, Math.floor(options.scanWindow ?? 16))
  }

  /** 释放缓存、取消请求；之后不能再用 */
  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this.coordinates.clear()
    this.pixelIndex.clear()
    this.mzAxis.clear()
    this.meanSpectrum.clear()
    this._metadataAttrs = null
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

  /** 是否预存了 stats/tic */
  get hasTIC(): boolean {
    return !!this.ticArray
  }

  /** continuous 数据是否带像素主序的 spectra 组（像素谱、区域比较要用） */
  get hasSpectra(): boolean {
    return this._dataMode === 'continuous' && !!this.pixelRows
  }

  // ========== lifecycle ==========

  /**
   * 初始化：读根属性与数据组属性，判定数据模式（continuous / processed）和行轴，
   * 再并发读各数组的元数据。
   *
   * 请求按依赖分三轮：根 zarr.json 与 spectra/zarr.json → ion_image/zarr.json
   * （仅 continuous）→ 全部数组元数据。CDN 不缓存 404、每个 404 都要回源，所以
   * 只请求按格式应当存在的对象：processed 不读 ion_image/ 和 stats/mean_spectrum。
   */
  async init(): Promise<void> {
    // 1) 根组与 spectra 组互不依赖，并发读取。spectra 读取出错先记下，
    //    是否致命要等主数据组确定后再看（见 resolveDataGroups）
    const [rootGroup, spectraGroup] = await Promise.all([
      this.reader.group(''),
      this.reader.group('spectra').then(
        (group): GroupRead => ({ group }),
        (error: unknown): GroupRead => ({ group: null, error }),
      ),
    ])
    if (!rootGroup) throw new Error('[ZarrStore] root zarr.json not found')

    const rootAttrs = rootGroup.attrs as unknown as RootAttrs | undefined
    if (!rootAttrs?.format || !rootAttrs?.spatial_shape) {
      throw new Error(
        '[ZarrStore] root zarr.json missing required attributes (format, spatial_shape)',
      )
    }
    this.validateRootAttrs(rootAttrs)
    this._spatialShape = rootAttrs.spatial_shape
    this.coordinateBase = rootAttrs.coordinate_base

    // 2) 主数据组 → 数据模式与行轴
    const { path, attrs, pixelSpectra } = await this.resolveDataGroups(spectraGroup)
    this._rowAxis = attrs.row_axis
    this._dataMode = attrs.encoding
    const continuous = this._dataMode === 'continuous'
    const mzPath = continuous ? 'axes/mz' : `${path}/mz`

    // 3) 各数组的元数据互不依赖，全部并发读取。主数据组的数组和模式对应的 m/z 数组
    //    缺失属致命错误；metadata、stats 和像素主序的 spectra 组非致命，缺失时对应
    //    功能不可用，用到时再报错。索引类数组（offsets、coordinates、axes、stats）
    //    按 strict 打开：缺 chunk 直接报错
    const [
      intensity,
      offsets,
      coordinates,
      mz,
      metadataGroup,
      meanSpectrum,
      tic,
      spectraIntensity,
      spectraOffsets,
    ] = await Promise.all([
      required(this.reader.requireArray(`${path}/intensity`)),
      required(this.reader.requireArray(`${path}/offsets`, { strict: true })),
      required(this.reader.requireArray('axes/coordinates', { strict: true })),
      required(this.reader.requireArray(mzPath, { strict: continuous })),
      optional(this.reader.group('metadata')),
      // 平均谱依赖共享 m/z 轴，只有 continuous 有
      continuous ? optional(this.reader.array('stats/mean_spectrum', { strict: true })) : null,
      // stats/tic 两种模式都可选：processed 的 TIC 图、continuous 的 TIC 归一化
      optional(this.reader.array('stats/tic', { strict: true })),
      pixelSpectra && continuous ? optional(this.reader.array('spectra/intensity')) : null,
      pixelSpectra && continuous
        ? optional(this.reader.array('spectra/offsets', { strict: true }))
        : null,
    ])

    if (intensity instanceof Error) throw intensity
    if (offsets instanceof Error) throw offsets
    if (coordinates instanceof Error) throw coordinates
    if (mz instanceof Error) {
      throw new Error(`[ZarrStore] ${this._dataMode} mode requires ${mzPath} array`)
    }
    if (coordinates.shape.length !== 2 || coordinates.shape[1] !== 3) {
      throw new Error(
        `[ZarrStore] axes/coordinates: expected (n, 3), got (${coordinates.shape.join(', ')})`,
      )
    }

    this.coordinatesArray = coordinates
    this.main = new RowGroup(this.reader, intensity, offsets, continuous ? null : mz)
    if (continuous) {
      this.axesMzArray = mz
      if (spectraIntensity && spectraOffsets) {
        this.pixelRows =
          path === 'spectra'
            ? this.main
            : new RowGroup(this.reader, spectraIntensity, spectraOffsets, null)
      }
    } else {
      this.pixelRows = this.main
    }

    if (metadataGroup?.attrs) {
      this._metadataAttrs = metadataGroup.attrs as unknown as MetadataAttrs
    }
    this.meanSpectrumArray = meanSpectrum
    this.ticArray = tic

    if (import.meta.env.DEV) {
      console.table({
        source: this.reader.url,
        dataGroup: path,
        dataMode: this._dataMode,
        rowAxis: this._rowAxis,
        spatialShape: this._spatialShape.join('×'),
        totalIntensityPoints: intensity.shape[0]!.toLocaleString(),
        intensityDtype: intensity.dtype,
        intensityChunkShape: intensity.chunks.join(','),
        offsetsChunkShape: offsets.chunks.join(','),
        hasMeanSpectrum: !!this.meanSpectrumArray,
        hasTIC: !!this.ticArray,
        hasSpectra: this.hasSpectra,
      })
    }
  }

  // ========== common data ==========

  /** Load pixel coordinates. Shape (n_pixels, 3), dtype uint32, one-based. */
  async loadCoordinates(): Promise<Uint32Array> {
    const arr = this.coordinatesArray
    if (!arr && !this.coordinates.current) throw new Error('[ZarrStore] call init() first')
    return this.coordinates.get(async () => asUint32((await this.reader.readAll(arr!)).data))
  }

  /**
   * 格子 → 行号表（H×W，-1 为没有数据）。同一格子有多行时取第一行，与原来
   * 按坐标逐个比较时的取法一致。顺带生成已采集掩膜。
   */
  private loadPixelIndex(): Promise<{ table: Int32Array; acquired: Uint8Array }> {
    return this.pixelIndex.get(async () => {
      const coords = await this.loadCoordinates()
      const [height, width] = this.spatialShape
      const table = new Int32Array(height * width).fill(-1)
      const acquired = new Uint8Array(height * width)
      for (let p = 0; p < coords.length / 3; p++) {
        const col = coords[p * 3]! - this.coordinateBase
        const row = coords[p * 3 + 1]! - this.coordinateBase
        if (row < 0 || row >= height || col < 0 || col >= width) continue
        const cell = row * width + col
        if (table[cell] === -1) table[cell] = p
        acquired[cell] = 1
      }
      return { table, acquired }
    })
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
  async findPixelByXY(x: number, y: number): Promise<number> {
    const { table } = await this.loadPixelIndex()
    const [height, width] = this.spatialShape
    const col = x - this.coordinateBase
    const row = y - this.coordinateBase
    if (row < 0 || row >= height || col < 0 || col >= width) return -1
    return table[row * width + col]!
  }

  /** 共享 m/z 轴（仅 continuous）；processed 返回 null */
  async loadMzAxis(): Promise<Float64Array | null> {
    if (this._dataMode === 'processed') return null
    const arr = this.axesMzArray
    if (!arr && !this.mzAxis.current) throw new Error('[ZarrStore] axes/mz metadata not loaded')
    return this.mzAxis.get(async () => toFloat64((await this.reader.readAll(arr!)).data))
  }

  /**
   * Map a flat per-pixel value array to a 2D row-major matrix via
   * axes/coordinates (one-based → zero-based, out-of-bounds pixels skipped).
   * Shared by the ion-image and stats/tic paths.
   */
  private mapPixelsToMatrix(
    values: ArrayLike<number>,
    nPixels: number,
    coords: Uint32Array,
  ): Float32Array {
    const [height, width] = this.spatialShape
    const matrix = new Float32Array(height * width)
    for (let j = 0; j < nPixels; j++) {
      const x = coords[j * 3]!
      const y = coords[j * 3 + 1]!
      // one-based → zero-based
      const col = x - this.coordinateBase
      const row = y - this.coordinateBase
      if (row >= 0 && row < height && col >= 0 && col < width) {
        matrix[row * width + col] = values[j]!
      }
    }
    return matrix
  }

  // ========== data loading: continuous mode (ion image + mean spectrum) ==========

  /**
   * Sum ion slices in their shared 1D coordinate order, then map the combined
   * values to a 2D matrix once. A failed or malformed slice is skipped; the
   * method throws only when no requested slice can be loaded.
   */
  async getSummedIonImageByMzIndices(mzIndices: number[]): Promise<Float32Array> {
    if (this._dataMode !== 'continuous') {
      throw new Error('[ZarrStore] getSummedIonImageByMzIndices only available in continuous mode')
    }
    if (this._rowAxis !== 'ion' || !this.main) {
      throw new Error('[ZarrStore] ion images need the ion-major ion_image group')
    }
    if (!mzIndices.length) throw new Error('[ZarrStore] no m/z indices were selected')
    const rows = this.main
    for (const mzIndex of mzIndices) {
      if (mzIndex < 0 || mzIndex >= rows.rowCount) {
        throw new Error(
          `[ZarrStore] mzIndex out of range: ${mzIndex} (total ${rows.rowCount} ions)`,
        )
      }
    }

    const coords = await this.loadCoordinates()
    const nPixels = coords.length / 3
    const failures: Error[] = []
    const slices = await Promise.all(
      mzIndices.map(async (mzIndex) => {
        try {
          const row = await rows.readRow(mzIndex)
          if (row.end - row.start !== nPixels) {
            throw new Error(
              `ion slice length mismatch for mzIndex=${mzIndex}: expected ${nPixels}, got ${row.end - row.start}`,
            )
          }
          return row.intensity
        } catch (e) {
          const failure = e instanceof Error ? e : new Error(String(e))
          failures.push(failure)
          console.warn(`[ZarrStore] skip mzIndex=${mzIndex}:`, failure.message)
          return null
        }
      }),
    )

    const sum = new Float32Array(nPixels)
    let successfulSlices = 0
    for (const slice of slices) {
      if (!slice) continue
      successfulSlices++
      for (let i = 0; i < nPixels; i++) sum[i]! += slice[i]!
    }
    if (!successfulSlices) {
      const detail = failures[0]?.message ?? 'unknown ion-slice error'
      throw new Error(`Failed to load ion image data: ${detail}`)
    }
    return this.mapPixelsToMatrix(sum, nPixels, coords)
  }

  /**
   * Load pre-computed mean spectrum from stats/mean_spectrum.
   * Returns null if not available.
   */
  async loadMeanSpectrum(): Promise<Float32Array | null> {
    if (this._dataMode !== 'continuous') return null
    const arr = this.meanSpectrumArray
    if (!arr) return null
    return this.meanSpectrum.get(async () => toFloat32((await this.reader.readAll(arr)).data))
  }

  // ========== TIC ==========

  /**
   * 预计算的 TIC（stats/tic）映射成二维图。processed 用作主图，continuous 用于
   * TIC 归一化。缺失或长度不对时抛 MissingTicError，前端不再自行扫描全部数据计算。
   */
  async loadTIC(): Promise<Float32Array> {
    const arr = this.ticArray
    if (!arr) {
      throw new MissingTicError(
        'missing',
        '[ZarrStore] this dataset has no pre-computed TIC (stats/tic)',
      )
    }
    const [tic, coords] = await Promise.all([
      this.reader.readAll(arr).then((whole) => toFloat64(whole.data)),
      this.loadCoordinates(),
    ])
    const nPixels = coords.length / 3
    if (tic.length < nPixels) {
      throw new MissingTicError(
        'length',
        `[ZarrStore] stats/tic has ${tic.length} values, expected ${nPixels} (one per pixel)`,
      )
    }
    return this.mapPixelsToMatrix(tic, nPixels, coords)
  }

  // ========== pixel spectrum ==========

  /**
   * 一个像素的谱（像素行号，即 axes/coordinates 的顺序）。
   *
   * processed：mz 与 intensity 都取 [offsets[p], offsets[p+1])；空谱返回 null。
   * continuous：从 spectra 组取这一行，m/z 直接用共享轴（不复制）。
   */
  async getPixelSpectrum(pixelIndex: number): Promise<PixelSpectrum | null> {
    if (!this._dataMode) throw new Error('[ZarrStore] call init() first')
    const continuous = this._dataMode === 'continuous'
    const rows = this.pixelRows
    if (!rows) {
      throw new Error(
        '[ZarrStore] pixel spectra require the spectra group (row_axis=pixel, encoding=continuous)',
      )
    }
    if (pixelIndex < 0 || pixelIndex >= rows.rowCount) {
      throw new Error(
        `[ZarrStore] pixelIndex out of range: ${pixelIndex} (total ${rows.rowCount} pixels)`,
      )
    }

    const [row, coords, mzAxis] = await Promise.all([
      rows.readRow(pixelIndex),
      this.loadCoordinates(),
      continuous ? this.loadMzAxis() : Promise.resolve(null),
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
    const rows = this.pixelRows
    if (!rows) {
      throw new RegionStatsUnavailableError(
        '[ZarrStore] region comparison needs the pixel-major spectra group',
      )
    }
    const [coords, mzAxis] = await Promise.all([
      this.loadCoordinates(),
      continuous ? this.loadMzAxis() : Promise.resolve(null),
    ])
    const nPixels = coords.length / 3
    if (rows.rowCount !== nPixels) {
      throw new Error(
        `[ZarrStore] spectra has ${rows.rowCount} rows but axes/coordinates has ${nPixels} pixels`,
      )
    }

    const [height, width] = this.spatialShape
    const membership = new Uint8Array(nPixels)
    const pixelCount = rasters.map(() => 0)
    for (let p = 0; p < nPixels; p++) {
      const col = coords[p * 3]! - this.coordinateBase
      const row = coords[p * 3 + 1]! - this.coordinateBase
      if (row < 0 || row >= height || col < 0 || col >= width) continue
      const cell = row * width + col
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
      window: this.scanWindow,
      signal: options.signal,
      onProgress: options.onProgress,
      confirm: options.confirm,
    })
    return { ...stats, pixelCount }
  }

  // ========== internal ==========

  /**
   * 判定主数据组（决定数据模式与行轴），以及有没有可按像素读 continuous 谱的
   * spectra 组。
   *
   * v1.1 的强度最多分两组：ion_image/（离子主序）只有 continuous 才有；spectra/
   * （像素主序）两种模式都有，它的 encoding 就是整个数据集的编码。两组都在时
   * ion_image/ 为主数据组。
   *
   * 所以先看 spectra/：processed 数据没有共享 m/z 轴，不会有 ion_image/，读到
   * encoding=processed 即可定案，不去请求一个必然 404、且 CDN 不缓存的
   * ion_image/zarr.json。其余情况再读 ion_image/。spectra/ 读取出错只在它要当
   * 主数据组时才致命：continuous 数据仍可用 ion_image/ 打开，只是没有像素谱。
   * 两组都不存在即为不支持的布局（v1.0 把全部数据放在单个 data/ 组里）。
   */
  private async resolveDataGroups(
    spectra: GroupRead,
  ): Promise<{ path: 'ion_image' | 'spectra'; attrs: DataAttrs; pixelSpectra: boolean }> {
    const spectraAttrs = spectra.group?.attrs
    if (spectra.group && spectraAttrs?.encoding === 'processed') {
      return {
        path: 'spectra',
        attrs: dataGroupAttrs('spectra', spectra.group),
        pixelSpectra: false,
      }
    }
    const pixelSpectra =
      spectraAttrs?.row_axis === 'pixel' && spectraAttrs?.encoding === 'continuous'

    const ionImage = await this.reader.group('ion_image')
    if (ionImage) {
      if (spectra.error && import.meta.env.DEV) {
        console.warn(
          '[ZarrStore] spectra/zarr.json unreadable, pixel spectra disabled:',
          spectra.error,
        )
      }
      return { path: 'ion_image', attrs: dataGroupAttrs('ion_image', ionImage), pixelSpectra }
    }
    if (spectra.error) throw spectra.error
    if (spectra.group) {
      return { path: 'spectra', attrs: dataGroupAttrs('spectra', spectra.group), pixelSpectra }
    }
    throw new ZarrIncompatibleError(
      '[ZarrStore] no MassFlow MSI Zarr v1.1 data group found (tried spectra/, ion_image/)',
    )
  }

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
