import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MissingTicError,
  RegionScanDeclinedError,
  RegionStatsUnavailableError,
  ZarrIncompatibleError,
  ZarrStore,
  type ScanEstimate,
} from '../zarrStore'
import { coords3, int64, rootAttrs, ZarrFixture } from './zarrFixture'

// 2×3 网格上采集了 5 个像素（(3, 2) 是未采集的背景），坐标 1-based
const COORDS: [number, number][] = [
  [1, 1],
  [2, 1],
  [3, 1],
  [1, 2],
  [2, 2],
]
const N_PIXELS = COORDS.length
const MZ_AXIS = [100.5, 200.5, 300.5, 400.5]
const N_MZ = MZ_AXIS.length

let fixture: ZarrFixture
const stores: ZarrStore[] = []

async function putCommon(
  coords: [number, number][] = COORDS,
  spatialShape: [number, number] = [2, 3],
) {
  await fixture.group('', rootAttrs(spatialShape))
  await fixture.array(
    'axes/coordinates',
    'uint32',
    [coords.length, 3],
    [coords.length, 3],
    coords3(coords),
  )
}

/** v1.1 continuous：ion_image（离子主序）+ 可选的 spectra（像素主序，像素 p 的第 k 个值为 p*10+k） */
async function putContinuous(options: { spectra?: boolean; spectraOffsets?: number[] } = {}) {
  await putCommon()
  await fixture.array('axes/mz', 'float64', [N_MZ], [N_MZ], Float64Array.from(MZ_AXIS))
  await fixture.group('ion_image', { row_axis: 'ion', encoding: 'continuous' })
  await fixture.array(
    'ion_image/intensity',
    'float32',
    [N_MZ * N_PIXELS],
    [10],
    Float32Array.from({ length: N_MZ * N_PIXELS }, (_, i) => i),
  )
  await fixture.array(
    'ion_image/offsets',
    'int64',
    [N_MZ + 1],
    [N_MZ + 1],
    int64([0, 5, 10, 15, 20]),
  )
  if (options.spectra === false) return
  await fixture.group('spectra', { row_axis: 'pixel', encoding: 'continuous' })
  // chunk 为 6 个值：像素 1（元素 4..7）和像素 4（元素 16..19）的谱都跨 chunk 边界
  await fixture.array(
    'spectra/intensity',
    'float32',
    [N_PIXELS * N_MZ],
    [6],
    Float32Array.from(
      { length: N_PIXELS * N_MZ },
      (_, i) => Math.floor(i / N_MZ) * 10 + (i % N_MZ),
    ),
  )
  const offsets = options.spectraOffsets ?? [0, 4, 8, 12, 16, 20]
  // offsets 两个值一块：只该读到用到的那几块
  await fixture.array('spectra/offsets', 'int64', [offsets.length], [2], int64(offsets))
}

/** v1.1 processed：只有 spectra（像素主序，每个点自带 m/z），没有 ion_image、axes/mz、平均谱 */
async function putProcessed() {
  await putCommon()
  await fixture.group('spectra', { row_axis: 'pixel', encoding: 'processed' })
  await fixture.array(
    'spectra/intensity',
    'float32',
    [7],
    [4],
    Float32Array.from([1, 2, 3, 4, 5, 6, 7]),
  )
  await fixture.array(
    'spectra/mz',
    'float64',
    [7],
    [4],
    Float64Array.from([101, 102, 103, 201, 202, 301, 302]),
  )
  // 像素 2 与像素 4 的谱为空
  await fixture.array('spectra/offsets', 'int64', [N_PIXELS + 1], [2], int64([0, 3, 5, 5, 7, 7]))
}

async function openStore() {
  const store = new ZarrStore(fixture.url)
  stores.push(store)
  await store.init()
  return store
}

describe('ZarrStore', () => {
  beforeEach(() => {
    fixture = new ZarrFixture()
    fixture.install()
    // DEV 模式下 init 会打印结构表，测试里静音
    vi.spyOn(console, 'table').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    for (const store of stores.splice(0)) store.dispose()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens continuous images while spectra metadata stalls and reopens spectra on demand', async () => {
    await putContinuous()
    const serve = globalThis.fetch
    let aborted = false
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (!url.endsWith('/spectra/zarr.json') || aborted) return serve(url, init)
      return new Promise<Response>((_, reject) => {
        init.signal!.addEventListener('abort', () => {
          aborted = true
          reject(init.signal!.reason)
        })
      })
    })
    const store = new ZarrStore(fixture.url)
    stores.push(store)
    await store.init({ priority: 'critical' }, true)
    expect(Array.from(await store.getSummedIonImageByMzIndices([2]))).toEqual([
      10, 11, 12, 13, 14, 0,
    ])
    expect(aborted).toBe(true)
    expect(fixture.requests('spectra/')).toEqual([])
    expect(fixture.requests('stats/')).toEqual([])
    expect(fixture.requests('analysis/')).toEqual([])
    expect(Array.from((await store.getPixelSpectrum(1))!.intensity)).toEqual([10, 11, 12, 13])
  })

  it('surfaces coordinate failure while TIC hangs, cancels its siblings and permits retry', async () => {
    await putProcessed()
    await fixture.array('stats/tic', 'float64', [N_PIXELS], [2], Float64Array.of(6, 9, 0, 13, 0))
    const serve = globalThis.fetch
    let ticSignal: AbortSignal | undefined
    let failCoordinates: (() => void) | undefined
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.endsWith('/stats/tic/c/0')) {
        return new Promise<Response>((_, reject) => {
          ticSignal = init.signal!
          ticSignal.addEventListener('abort', () => reject(init.signal!.reason))
        })
      }
      if (url.endsWith('/axes/coordinates/c/0/0')) {
        return new Promise<Response>((resolve) => {
          failCoordinates = () => resolve(new Response(null, { status: 403 }))
        })
      }
      return serve(url, init)
    })
    const store = new ZarrStore(fixture.url)
    stores.push(store)
    const pending = store.init({ priority: 'critical' }, true)
    await vi.waitFor(() => expect(ticSignal && failCoordinates).toBeDefined())
    failCoordinates!()
    await expect(pending).rejects.toMatchObject({ code: 'forbidden' })
    expect(ticSignal!.aborted).toBe(true)
    vi.stubGlobal('fetch', serve)
    await store.init({ priority: 'critical' }, true)
    expect(Array.from(await store.loadTIC())).toEqual([6, 9, 0, 13, 0, 0])
  })

  it('opens pixel rows once for simultaneous reads and preserves offsets for a sparse ROI', async () => {
    await putContinuous()
    await fixture.array(
      'spectra/intensity',
      'float32',
      [20],
      [20],
      Float32Array.from({ length: 20 }, (_, i) => i),
    )
    const store = await openStore()
    const open = vi.spyOn(store['reader'], 'requireArray')
    const [a, b] = await Promise.all([store.getPixelSpectrum(1), store.getPixelSpectrum(2)])
    expect(open.mock.calls.map(([path]) => path)).toEqual(['spectra/intensity', 'spectra/offsets'])
    expect(Array.from(a!.intensity)).toEqual([4, 5, 6, 7])
    expect(Array.from(b!.intensity)).toEqual([8, 9, 10, 11])
    const result = await store.compareRegions([Uint8Array.of(0, 0, 1, 0, 0, 0)], { binWidth: 0.1 })
    expect(Array.from(result.sum[0]!)).toEqual([8, 9, 10, 11])
  })

  it('rejects an axis with a different number of ions than the offset table', async () => {
    await putContinuous()
    await fixture.array('axes/mz', 'float64', [3], [3], Float64Array.of(100, 200, 300))
    await expect(openStore()).rejects.toThrow('shared m/z axis')
  })

  it('cancels a failed sum without interrupting another consumer of the same slice', async () => {
    await putContinuous()
    const store = await openStore()
    const serve = globalThis.fetch
    let release!: () => void
    let shared: AbortSignal | undefined
    let fail!: () => void
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.endsWith('/ion_image/intensity/c/0')) {
        shared = init.signal!
        return new Promise<Response>((resolve) => {
          release = () => resolve(serve(url, init))
        })
      }
      if (url.endsWith('/ion_image/intensity/c/1')) {
        return new Promise<Response>((resolve) => {
          fail = () => resolve(new Response(null, { status: 403 }))
        })
      }
      return serve(url, init)
    })
    const sum = store.getSummedIonImageByMzIndices([0, 2])
    const other = store.getSummedIonImageByMzIndices([1])
    await vi.waitFor(() => expect(shared && fail).toBeDefined())
    fail()
    await expect(sum).rejects.toMatchObject({ code: 'forbidden' })
    expect(shared!.aborted).toBe(false)
    release()
    expect(Array.from(await other)).toEqual([5, 6, 7, 8, 9, 0])
    expect(fixture.requests('ion_image/intensity/c/0')).toHaveLength(1)
  })

  it('opens a processed TIC without requesting ion, mean or pixel data', async () => {
    await putProcessed()
    await fixture.array(
      'stats/tic',
      'float64',
      [N_PIXELS],
      [2],
      Float64Array.from([6, 9, 0, 13, 0]),
    )
    const store = new ZarrStore(fixture.url)
    stores.push(store)
    await store.init({ priority: 'critical' }, true)
    expect(Array.from(await store.loadTIC())).toEqual([6, 9, 0, 13, 0, 0])
    expect(fixture.requests('spectra/')).toEqual(['spectra/zarr.json'])
    expect(fixture.requests('ion_image/')).toEqual([])
    expect(fixture.requests('metadata/')).toEqual([])
    expect(fixture.requests('stats/mean_spectrum/')).toEqual([])
    expect(fixture.requests('stats/tic/c/')).toHaveLength(3)
  })

  it('rejects an incomplete sum and reuses intact dense slices on retry across windows', async () => {
    await putContinuous()
    await fixture.array(
      'ion_image/intensity',
      'float32',
      [20],
      [5],
      Float32Array.from({ length: 20 }, (_, i) => i),
    )
    const store = new ZarrStore(fixture.url, { ionReadWindow: 2 })
    stores.push(store)
    await store.init()
    fixture.statuses.set('ion_image/intensity/c/3', 403)
    await expect(store.getSummedIonImageByMzIndices([0, 1, 2, 3])).rejects.toMatchObject({
      code: 'forbidden',
    })
    fixture.statuses.clear()
    expect(Array.from(await store.getSummedIonImageByMzIndices([0, 1, 2, 3]))).toEqual([
      30, 34, 38, 42, 46, 0,
    ])
    expect(fixture.requests('ion_image/intensity/c/0')).toHaveLength(1)
    expect(fixture.requests('ion_image/intensity/c/3')).toHaveLength(2)
  })

  it('rejects the v1.0 single data/ group layout as incompatible', async () => {
    await putCommon()
    await fixture.array('axes/mz', 'float64', [N_MZ], [N_MZ], Float64Array.from(MZ_AXIS))
    await fixture.group('data', { row_axis: 'ion', encoding: 'continuous' })
    await fixture.array(
      'data/intensity',
      'float32',
      [N_MZ * N_PIXELS],
      [10],
      new Float32Array(N_MZ * N_PIXELS),
    )
    await fixture.array('data/offsets', 'int64', [N_MZ + 1], [N_MZ + 1], int64([0, 5, 10, 15, 20]))

    await expect(openStore()).rejects.toBeInstanceOf(ZarrIncompatibleError)
  })

  it('reads a continuous pixel spectrum from the spectra group across chunk boundaries', async () => {
    await putContinuous()
    const store = await openStore()
    expect(store.dataMode).toBe('continuous')
    expect(store.hasSpectra).toBe(true)

    const second = await store.getPixelSpectrum(1)
    expect(Array.from(second!.intensity)).toEqual([10, 11, 12, 13])
    expect({ x: second!.x, y: second!.y }).toEqual({ x: 2, y: 1 })
    // m/z 直接复用共享轴，不复制
    expect(second!.mz).toBe(await store.loadMzAxis())

    const last = await store.getPixelSpectrum(4)
    expect(Array.from(last!.intensity)).toEqual([40, 41, 42, 43])
    expect({ x: last!.x, y: last!.y }).toEqual({ x: 2, y: 2 })
  })

  it('reads only the offsets chunks a pixel needs', async () => {
    await putContinuous()
    const store = await openStore()
    await store.getPixelSpectrum(1)
    // 像素 1 需要 offsets[1]、offsets[2]：第 0、1 块
    expect(fixture.requests('spectra/offsets/c/').sort()).toEqual([
      'spectra/offsets/c/0',
      'spectra/offsets/c/1',
    ])
  })

  it('sums ion slices into a 2D image', async () => {
    await putContinuous()
    const store = await openStore()
    // 离子 i 在像素 p 的值为 i*5+p，离子 0 与 1 相加为 5+2p
    const image = await store.getSummedIonImageByMzIndices([0, 1])
    const expected = new Float32Array(6)
    COORDS.forEach(([x, y], p) => (expected[(y - 1) * 3 + (x - 1)] = 5 + 2 * p))
    expect(Array.from(image)).toEqual(Array.from(expected))
  })

  it('maps a clicked grid cell to its pixel, falling back to the nearest neighbour', async () => {
    await putContinuous()
    const store = await openStore()
    // (col 1, row 1) → 1-based 坐标 (2, 2) → 第 5 个采集像素
    expect(await store.findPixelByPosition(1, 1)).toBe(4)
    // (col 2, row 1) 是背景：相邻的像素 2 与 4 一样近，取行号小的
    expect(await store.findPixelByPosition(2, 1)).toBe(2)
    expect(await store.findPixelByPosition(9, 9)).toBe(-1)
    expect(await store.findPixelByXY(2, 2)).toBe(4)
    expect(await store.findPixelByXY(3, 2)).toBe(-1)
  })

  it('rasterizes the acquired cells, leaving background and out-of-grid coordinates out', async () => {
    await putContinuous()
    const store = await openStore()
    // 2×3 网格，(3, 2) 没有采集
    expect(Array.from(await store.loadAcquiredRaster())).toEqual([1, 1, 1, 1, 1, 0])
  })

  it('skips coordinates outside the grid when rasterizing', async () => {
    // 第 3 个像素的坐标落在网格外（x = 4），不占任何格子
    await putCommon(COORDS.map(([x, y], i) => (i === 2 ? [4, y] : [x, y])))
    await fixture.array('axes/mz', 'float64', [N_MZ], [N_MZ], Float64Array.from(MZ_AXIS))
    await fixture.group('ion_image', { row_axis: 'ion', encoding: 'continuous' })
    await fixture.array('ion_image/intensity', 'float32', [20], [10], new Float32Array(20))
    await fixture.array('ion_image/offsets', 'int64', [5], [5], int64([0, 5, 10, 15, 20]))
    const store = await openStore()
    expect(Array.from(await store.loadAcquiredRaster())).toEqual([1, 1, 0, 1, 1, 0])
  })

  it('requires the spectra group for continuous pixel spectra', async () => {
    await putContinuous({ spectra: false })
    const store = await openStore()
    expect(store.hasSpectra).toBe(false)
    await expect(store.getPixelSpectrum(0)).rejects.toThrow(/spectra group/)
  })

  it('rejects spectra rows whose length does not match the m/z axis', async () => {
    await putContinuous({ spectraOffsets: [0, 3, 8, 12, 16, 20] })
    const store = await openStore()
    await expect(store.getPixelSpectrum(0)).rejects.toThrow(/has 3 values, expected 4/)
  })

  it('reads processed spectra when spectra/ is the main data group', async () => {
    await putProcessed()
    const store = await openStore()
    expect(store.dataMode).toBe('processed')

    const spectrum = await store.getPixelSpectrum(1)
    expect(Array.from(spectrum!.mz)).toEqual([201, 202])
    expect(Array.from(spectrum!.intensity)).toEqual([4, 5])
    expect(await store.getPixelSpectrum(2)).toBeNull()
  })

  it('fills a missing data chunk but fails on a missing offsets chunk', async () => {
    await putProcessed()
    fixture.remove('spectra/intensity/c/1')
    fixture.remove('spectra/offsets/c/2')
    const store = await openStore()
    // 像素 1 的强度在第 0、1 块：第 1 块缺失按 fill_value 0 补
    expect(Array.from((await store.getPixelSpectrum(1))!.intensity)).toEqual([4, 0])
    // 像素 4 需要 offsets 的第 2 块：缺失直接报错
    await expect(store.getPixelSpectrum(4)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('settles processed data from spectra/ without requesting objects it cannot have', async () => {
    await putProcessed()
    await openStore()

    // CDN 不缓存 404：processed 没有 ion_image/ 和平均谱，请求它们每次都要回源
    expect(fixture.requested).not.toContain('ion_image/zarr.json')
    expect(fixture.requested).not.toContain('stats/mean_spectrum/zarr.json')
    expect(fixture.requests('spectra/zarr.json')).toHaveLength(1)
  })

  it('reads each group zarr.json once when opening continuous data', async () => {
    await putContinuous()
    const store = await openStore()

    expect(store.hasSpectra).toBe(true)
    expect(fixture.requests('spectra/zarr.json')).toHaveLength(1)
    expect(fixture.requests('ion_image/zarr.json')).toHaveLength(1)
  })

  it('still opens continuous data without pixel spectra when spectra/zarr.json is unreadable', async () => {
    await putContinuous()
    fixture.statuses.set('spectra/zarr.json', 403)

    const store = await openStore()
    expect(store.dataMode).toBe('continuous')
    expect(store.hasSpectra).toBe(false)
  })

  it('fails when spectra/ would be the main data group but cannot be read', async () => {
    await putProcessed()
    fixture.statuses.set('spectra/zarr.json', 403)

    await expect(openStore()).rejects.toMatchObject({ code: 'forbidden' })
  })

  describe('TIC', () => {
    it('maps the pre-computed stats/tic onto the grid', async () => {
      await putProcessed()
      await fixture.array(
        'stats/tic',
        'float64',
        [N_PIXELS],
        [2],
        Float64Array.from([6, 9, 0, 13, 0]),
      )
      const store = await openStore()
      expect(store.hasTIC).toBe(true)
      expect(Array.from(await store.loadTIC())).toEqual([6, 9, 0, 13, 0, 0])
    })

    it('reports a missing stats/tic instead of computing it', async () => {
      await putProcessed()
      const store = await openStore()
      expect(store.hasTIC).toBe(false)
      const error = await store.loadTIC().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(MissingTicError)
      expect(error).toMatchObject({ reason: 'missing' })
      // 不会去扫 intensity
      expect(fixture.requests('spectra/intensity/c/')).toEqual([])
    })

    it('reports a stats/tic shorter than the pixel count', async () => {
      await putProcessed()
      await fixture.array('stats/tic', 'float64', [3], [3], Float64Array.from([1, 2, 3]))
      const store = await openStore()
      await expect(store.loadTIC()).rejects.toMatchObject({
        name: 'MissingTicError',
        reason: 'length',
      })
    })
  })
})

// ---------- region comparison ----------

/** 3×4 网格上 10 个像素，按打乱的顺序存储：行号与空间位置无关 */
const REGION_COORDS: [number, number][] = [
  [3, 2],
  [1, 1],
  [4, 3],
  [2, 1],
  [1, 3],
  [3, 1],
  [2, 3],
  [4, 1],
  [1, 2],
  [2, 2],
]
const REGION_SHAPE: [number, number] = [3, 4]
const BIN = 0.01

/** 离散、互相重叠的两个区域（(3, 1) 两边都有），以及与之对应的栅格 */
const REGION_A: [number, number][] = [
  [1, 1],
  [3, 1],
  [4, 3],
  [2, 3],
]
const REGION_B: [number, number][] = [
  [3, 1],
  [1, 2],
  [2, 2],
  [4, 1],
]

function raster(cells: [number, number][]): Uint8Array {
  const [height, width] = REGION_SHAPE
  const out = new Uint8Array(height * width)
  for (const [x, y] of cells) out[(y - 1) * width + (x - 1)] = 1
  return out
}

interface Spectrum {
  mz: number[]
  intensity: number[]
}

/**
 * 每个像素的 processed 谱：一个峰在同一个 0.01 Da 箱里有三个点（profile 谱的情形，
 * 其中一个为 0），外加 0 值、NaN、m/z ≤ 0 这些应当跳过的点。长度各不相同，
 * 数据 chunk 只有 4 个点，所以大部分行都跨 chunk。
 */
function regionSpectra(): Spectrum[] {
  return REGION_COORDS.map((_, p) => {
    const spectrum: Spectrum = { mz: [], intensity: [] }
    const add = (mz: number, v: number) => {
      spectrum.mz.push(mz)
      spectrum.intensity.push(v)
    }
    add(150.001, p + 1)
    add(150.002, (p + 1) * 2)
    add(150.004, 0)
    add(200, p % 3)
    add(300, p % 2 === 0 ? Number.NaN : 1.5)
    if (p === 3) add(-1, 5)
    if (p % 4 === 1) add(400.004, 2)
    return spectrum
  })
}

/** 逐像素、逐点的参考实现：count 记的是有信号的像素集合 */
function referenceStats(spectra: Spectrum[], keyOf: (mz: number, k: number) => number | null) {
  const regions = [raster(REGION_A), raster(REGION_B)]
  const maps = regions.map(() => new Map<number, { sum: number; pixels: Set<number> }>())
  spectra.forEach((spectrum, p) => {
    const [x, y] = REGION_COORDS[p]!
    const cell = (y - 1) * REGION_SHAPE[1] + (x - 1)
    spectrum.intensity.forEach((v, k) => {
      if (v === 0 || !Number.isFinite(v)) return
      const key = keyOf(spectrum.mz[k]!, k)
      if (key === null) return
      regions.forEach((r, i) => {
        if (!r[cell]) return
        const entry = maps[i]!.get(key) ?? { sum: 0, pixels: new Set<number>() }
        entry.sum += v
        entry.pixels.add(p)
        maps[i]!.set(key, entry)
      })
    })
  })
  return maps
}

async function putRegionProcessed(spectra: Spectrum[]) {
  await putCommon(REGION_COORDS, REGION_SHAPE)
  await fixture.group('spectra', { row_axis: 'pixel', encoding: 'processed' })
  const intensity = spectra.flatMap((s) => s.intensity)
  const offsets = [0]
  for (const s of spectra) offsets.push(offsets[offsets.length - 1]! + s.intensity.length)
  await fixture.array(
    'spectra/intensity',
    'float32',
    [intensity.length],
    [4],
    Float32Array.from(intensity),
  )
  await fixture.array(
    'spectra/mz',
    'float64',
    [intensity.length],
    [4],
    Float64Array.from(spectra.flatMap((s) => s.mz)),
  )
  await fixture.array('spectra/offsets', 'int64', [offsets.length], [2], int64(offsets))
  return offsets
}

/** 区域 A ∪ B 的像素需要读的数据 chunk 与 offsets chunk */
function neededChunks(offsets: number[], chunk: number) {
  const regions = [raster(REGION_A), raster(REGION_B)]
  const data = new Set<number>()
  const offsetChunks = new Set<number>()
  REGION_COORDS.forEach(([x, y], p) => {
    const cell = (y - 1) * REGION_SHAPE[1] + (x - 1)
    if (!regions.some((r) => r[cell])) return
    offsetChunks.add(Math.floor(p / 2))
    offsetChunks.add(Math.floor((p + 1) / 2))
    const [start, end] = [offsets[p]!, offsets[p + 1]!]
    for (let c = Math.floor(start / chunk); c <= Math.floor((end - 1) / chunk); c++) data.add(c)
  })
  return { data, offsetChunks }
}

describe('ZarrStore.compareRegions', () => {
  beforeEach(() => {
    fixture = new ZarrFixture()
    fixture.install()
    vi.spyOn(console, 'table').mockImplementation(() => {})
  })

  afterEach(() => {
    for (const store of stores.splice(0)) store.dispose()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('bins processed points, counting each pixel once per bin, for scattered overlapping regions', async () => {
    const spectra = regionSpectra()
    await putRegionProcessed(spectra)
    const store = await openStore()

    const result = await store.compareRegions([raster(REGION_A), raster(REGION_B)], {
      binWidth: BIN,
    })

    const expected = referenceStats(spectra, (mz) =>
      mz > 0 && Number.isFinite(mz) ? Math.round(mz / BIN) : null,
    )
    const keys = [...new Set(expected.flatMap((m) => [...m.keys()]))].sort((a, b) => a - b)
    expect(Array.from(result.mz)).toEqual(keys.map((key) => key * BIN))
    expected.forEach((map, r) => {
      keys.forEach((key, i) => {
        expect(result.sum[r]![i]).toBeCloseTo(map.get(key)?.sum ?? 0, 6)
        expect(result.count[r]![i]).toBe(map.get(key)?.pixels.size ?? 0)
      })
    })
    expect(result.pixelCount).toEqual([REGION_A.length, REGION_B.length])
    // 峰的三个点落在同一个箱：每个像素只计一次，检出数不会超过像素数
    for (const count of result.count) expect(Math.max(...count)).toBeLessThanOrEqual(4)
  })

  it('reads only the chunks the region pixels occupy', async () => {
    const spectra = regionSpectra()
    const offsets = await putRegionProcessed(spectra)
    const store = await openStore()
    await store.compareRegions([raster(REGION_A), raster(REGION_B)], { binWidth: BIN })

    const { data, offsetChunks } = neededChunks(offsets, 4)
    const asKeys = (path: string, set: Set<number>) => [...set].map((c) => `${path}/c/${c}`).sort()
    expect([...new Set(fixture.requests('spectra/intensity/c/'))].sort()).toEqual(
      asKeys('spectra/intensity', data),
    )
    expect([...new Set(fixture.requests('spectra/mz/c/'))].sort()).toEqual(
      asKeys('spectra/mz', data),
    )
    expect([...new Set(fixture.requests('spectra/offsets/c/'))].sort()).toEqual(
      asKeys('spectra/offsets', offsetChunks),
    )
    const totalChunks = Math.ceil(offsets[offsets.length - 1]! / 4)
    expect(data.size).toBeLessThan(totalChunks)
  })

  it('uses axis positions as bins for dense continuous rows', async () => {
    const axis = [100, 200, 300]
    const rows = REGION_COORDS.map((_, p) => [p % 2 ? p : 0, p === 4 ? Number.NaN : p + 0.5, 1])
    await putCommon(REGION_COORDS, REGION_SHAPE)
    await fixture.array('axes/mz', 'float64', [3], [3], Float64Array.from(axis))
    await fixture.group('ion_image', { row_axis: 'ion', encoding: 'continuous' })
    await fixture.array('ion_image/intensity', 'float32', [30], [30], new Float32Array(30))
    await fixture.array('ion_image/offsets', 'int64', [4], [4], int64([0, 10, 20, 30]))
    await fixture.group('spectra', { row_axis: 'pixel', encoding: 'continuous' })
    await fixture.array('spectra/intensity', 'float32', [30], [4], Float32Array.from(rows.flat()))
    await fixture.array(
      'spectra/offsets',
      'int64',
      [11],
      [2],
      int64(rows.map((_, p) => p * 3).concat(30)),
    )
    const store = await openStore()

    const result = await store.compareRegions([raster(REGION_A), raster(REGION_B)], {
      binWidth: BIN,
    })

    const spectra = rows.map((intensity) => ({ mz: axis, intensity }))
    const expected = referenceStats(spectra, (_mz, k) => k)
    expect(Array.from(result.mz)).toEqual(axis)
    expected.forEach((map, r) => {
      axis.forEach((_, k) => {
        expect(result.sum[r]![k]).toBeCloseTo(map.get(k)?.sum ?? 0, 6)
        expect(result.count[r]![k]).toBe(map.get(k)?.pixels.size ?? 0)
      })
    })
  })

  it('estimates the download first and stops when the user declines', async () => {
    const offsets = await putRegionProcessed(regionSpectra())
    const store = await openStore()
    const estimates: ScanEstimate[] = []

    const run = store.compareRegions([raster(REGION_A), raster(REGION_B)], {
      binWidth: BIN,
      confirm: (estimate) => {
        estimates.push(estimate)
        return false
      },
    })

    await expect(run).rejects.toBeInstanceOf(RegionScanDeclinedError)
    const chunks = neededChunks(offsets, 4).data.size
    // 未压缩的 chunk：intensity 4×4 字节，mz 4×8 字节；估算前各读一块作样本
    expect(estimates).toEqual([{ chunks, requests: chunks * 2, bytes: (16 + 32) * chunks }])
    expect(fixture.requests('spectra/intensity/c/')).toHaveLength(1)
    expect(fixture.requests('spectra/mz/c/')).toHaveLength(1)
  })

  it('estimates sparse arrays when the sampled chunks are absent', async () => {
    const offsets = await putRegionProcessed(regionSpectra())
    const chunks = neededChunks(offsets, 4).data
    const first = Math.min(...chunks)
    fixture.remove(`spectra/intensity/c/${first}`)
    fixture.remove(`spectra/mz/c/${first}`)
    const store = await openStore()
    const confirm = vi.fn(() => false)
    await expect(
      store.compareRegions([raster(REGION_A), raster(REGION_B)], {
        binWidth: BIN,
        confirm,
      }),
    ).rejects.toBeInstanceOf(RegionScanDeclinedError)
    expect(confirm).toHaveBeenCalledWith({
      chunks: chunks.size,
      requests: chunks.size * 2,
      bytes: (16 + 32) * chunks.size,
    })
  })

  it('stops scanning when aborted', async () => {
    await putRegionProcessed(regionSpectra())
    const store = await openStore()
    const controller = new AbortController()

    const run = store.compareRegions([raster(REGION_A), raster(REGION_B)], {
      binWidth: BIN,
      signal: controller.signal,
      onProgress: () => controller.abort(),
    })
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does not read any spectra when a region has no acquired pixels', async () => {
    await putRegionProcessed(regionSpectra())
    const store = await openStore()
    const empty = new Uint8Array(12)

    const result = await store.compareRegions([raster(REGION_A), empty], { binWidth: BIN })
    expect(result.pixelCount).toEqual([REGION_A.length, 0])
    expect(fixture.requests('spectra/intensity/c/')).toEqual([])
  })

  it('needs the pixel-major spectra group for continuous data', async () => {
    await putContinuous({ spectra: false })
    const store = await openStore()
    await expect(
      store.compareRegions([new Uint8Array(6), new Uint8Array(6)], { binWidth: BIN }),
    ).rejects.toBeInstanceOf(RegionStatsUnavailableError)
  })
})
