/**
 * 通用 zarr 读取器：每个 zarr 根目录一个，同一个 run 的主数据和 UMAP 共用
 * （acquireZarrReader / releaseZarrReader 按 URL 共享，最后一个使用者释放时清空）。
 *
 * 解析交给 zarrita：zarr.json、chunk key、编解码、N 维整条读取。这里负责：
 * - 请求都走 zarrFetch 的全局队列（并发上限、优先级、取消）
 * - 解码后的 chunk 放进按字节计的 LRU，同一个 chunk 正在请求时不重复发
 * - 每个 zarr.json 只读一次；整条读取的数组读一次就记住，失败下次重读
 *
 * 读取接口：
 * - readChunk：单个 chunk（offsets 索引、区域扫描用；扫描传 cache: false 不进缓存）
 * - readRange：一维切片，只取覆盖到的 chunk，走 chunk 缓存（像素谱、离子图）
 * - readAll：整条读（coordinates、stats、m/z 轴、平均谱、UMAP）
 * - scanChunks：按给定顺序流式处理一批 chunk，最多预取 window 个，可取消
 *
 * 数组按用途分两种打开方式：数据数组（intensity、mz）缺 chunk 时 zarrita 按
 * fill_value 补，这是 zarr 规范允许的稀疏写法；strict 数组（offsets、coordinates、
 * stats、axes、UMAP）缺 chunk 直接报错，补 0 会静默算错。
 */

import * as zarr from 'zarrita'
import { decodeContext } from './zarrCodecs'
import { SharedRequests, demands, type ReadOptions } from './sharedRequest'
import { ZarrWorkers } from './workers/zarrWorkerClient'
import { zarrDefaults, zarrLimits, type ZarrConfig } from '@/shared/config/zarr'
export type { ReadOptions } from './sharedRequest'
import {
  createZarrFetchStore,
  ZarrFetchError,
  type ZarrFetchStore,
  type ZarrPriority,
  type ZarrRequestOptions,
} from './zarrFetch'
import { LruCache } from '@/shared/utils/lruCache'

export type ZarrArray = zarr.Array<zarr.DataType, zarr.Readable>
export type ZarrGroup = zarr.Group<zarr.Readable>

/** 本读取器支持的数值类型（chunk 解码后的数组类型） */
export type NumericData =
  | Int8Array
  | Int16Array
  | Int32Array
  | Uint8Array
  | Uint16Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array

export interface WholeArray {
  data: NumericData
  shape: number[]
}

export interface ChunkReadOptions extends ReadOptions {
  /** 读到的 chunk 是否放进缓存；区域扫描传 false，免得挤掉刚看过的谱 */
  cache?: boolean
}

export interface ScanOptions {
  /** 同时在下载、等待处理的 chunk 上限 */
  window?: number
  signal?: AbortSignal
  priority?: ZarrPriority
  onProgress?: (done: number, total: number) => void
}

export interface ZarrReaderOptions {
  config?: ZarrConfig
  /** 解码后 chunk 缓存的容量（字节） */
  chunkCacheBytes?: number
}

const MIB = 1024 * 1024
const SCAN_YIELD_EVERY = 4

const TYPED_ARRAYS = {
  int8: Int8Array,
  int16: Int16Array,
  int32: Int32Array,
  int64: BigInt64Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
  uint32: Uint32Array,
  uint64: BigUint64Array,
  float32: Float32Array,
  float64: Float64Array,
} as const

type NumericDtype = keyof typeof TYPED_ARRAYS

function isNumericDtype(dtype: string): dtype is NumericDtype {
  return Object.prototype.hasOwnProperty.call(TYPED_ARRAYS, dtype)
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

/** zarrita 找不到节点，或 strict 读取遇到 404 */
export function isZarrNotFound(error: unknown): boolean {
  return (
    error instanceof zarr.NotFoundError ||
    (error instanceof ZarrFetchError && error.code === 'not_found')
  )
}

function combineSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (!a) return b
  if (!b) return a
  return AbortSignal.any([a, b])
}

/** 同类型数组首尾相接（调用方保证 parts 与 out 是同一种 TypedArray） */
function concatInto(out: NumericData, parts: NumericData[]): void {
  let offset = 0
  for (const part of parts) {
    ;(out as Float64Array).set(part as unknown as Float64Array, offset)
    offset += part.length
  }
}

type DecodedChunk = Awaited<ReturnType<ZarrArray['getChunk']>>
export class ZarrReader {
  readonly workers: ZarrWorkers
  private readonly metadata = new Map<string, Uint8Array>()
  readonly url: string
  private readonly store: ZarrFetchStore
  private readonly lenientRoot: zarr.Location<zarr.Readable>
  private readonly strictRoot: zarr.Location<zarr.Readable>
  private readonly lifetime = new AbortController()
  private readonly chunkCache: LruCache<string, DecodedChunk>
  private readonly inFlight = new SharedRequests<string, DecodedChunk>()
  private readonly nodes = new Map<string, ZarrArray | ZarrGroup>()
  private readonly opening = new SharedRequests<string, ZarrArray | ZarrGroup | null>()
  private readonly wholeArrays = new Map<ZarrArray, WholeArray>()
  private readonly reading = new SharedRequests<ZarrArray, WholeArray>()
  private _disposed = false

  constructor(url: string, options: ZarrReaderOptions = {}) {
    this.url = url
    this.store = createZarrFetchStore(url, options.config)
    this.workers = new ZarrWorkers(options.config?.workerCount ?? zarrDefaults.workerCount)
    this.chunkCache = new LruCache<string, DecodedChunk>({
      maxBytes: Math.min(
        options.chunkCacheBytes ?? (options.config ?? zarrDefaults).chunkCacheMB * MIB,
        zarrLimits.chunkCacheMB * MIB,
      ),
      sizeOf: (chunk) => (chunk.data as NumericData).buffer.byteLength,
    })
    // UMAP 可能在主数据打开后才写入。字节缓存与节点缓存都不能记住 404。
    const metadata = this.metadata
    const metadataOnce = zarr.withByteCaching(this.store, {
      cache: {
        has: (key) => metadata.has(key),
        get: (key) => metadata.get(key),
        set: (key, bytes) => {
          if (bytes) metadata.set(key, bytes)
        },
      },
      keyFor: (path, range) =>
        range === undefined && path.endsWith('zarr.json') ? path : undefined,
    })
    const lifetime = this.lifetime.signal
    const view = (missing: 'absent' | 'error'): zarr.AsyncReadable => ({
      get: async (key: zarr.AbsolutePath, options?: ZarrRequestOptions) => {
        const signal = combineSignals(options?.signal, lifetime)
        const demand = options?.signal ? demands.get(options.signal) : undefined
        const bytes = await metadataOnce.get(key, {
          ...options,
          demand,
          missing: key.endsWith('zarr.json') ? 'absent' : missing,
          signal,
        } as ZarrRequestOptions)
        signal?.throwIfAborted()
        if (bytes && !key.endsWith('zarr.json'))
          decodeContext.set(bytes, { workers: this.workers, signal })
        return bytes
      },
    })
    this.lenientRoot = zarr.root(view('absent'))
    this.strictRoot = zarr.root(view('error'))
  }

  get disposed(): boolean {
    return this._disposed
  }

  /** 打开组；不存在返回 null。path 相对 zarr 根目录，'' 为根组 */
  group(path: string, options: ReadOptions = {}): Promise<ZarrGroup | null> {
    return this.node(`group:${path}`, options, async (signal) => {
      try {
        return await zarr.open.v3(this.locate(this.lenientRoot, path), { kind: 'group', signal })
      } catch (e) {
        if (isZarrNotFound(e)) return null
        throw e
      }
    }) as Promise<ZarrGroup | null>
  }

  /**
   * 打开数组；不存在返回 null。strict 数组缺 chunk 直接报错。
   * 只接受数值类型，其余类型（字符串、布尔）在这里就报错，免得之后读出空数组。
   */
  array(path: string, options: ReadOptions & { strict?: boolean } = {}): Promise<ZarrArray | null> {
    const strict = !!options.strict
    return this.node(`array:${strict ? 'strict' : 'data'}:${path}`, options, async (signal) => {
      let arr: ZarrArray
      try {
        arr = await zarr.open.v3(this.locate(strict ? this.strictRoot : this.lenientRoot, path), {
          kind: 'array',
          signal,
        })
      } catch (e) {
        if (isZarrNotFound(e)) return null
        throw e
      }
      if (!isNumericDtype(arr.dtype)) {
        throw new Error(`[ZarrReader] ${path}: unsupported dtype ${arr.dtype}`)
      }
      if (!arr.shape.length || arr.chunks.length !== arr.shape.length) {
        throw new Error(
          `[ZarrReader] ${path}: invalid shape ${JSON.stringify(arr.shape)} / chunks ${JSON.stringify(arr.chunks)}`,
        )
      }
      return arr
    }) as Promise<ZarrArray | null>
  }

  /** 和 array 相同，但不存在时报错 */
  async requireArray(
    path: string,
    options: ReadOptions & { strict?: boolean } = {},
  ): Promise<ZarrArray> {
    const arr = await this.array(path, options)
    if (!arr) throw new Error(`[ZarrReader] required array ${path} not found`)
    return arr
  }

  /**
   * 读一个解码后的 chunk（数据长度是完整 chunk 大小，末尾块的多余部分是 fill_value）。
   * 命中缓存直接返回；同一个 chunk 正在请求时共用那次请求。
   */
  async readChunk(
    arr: ZarrArray,
    coords: number[],
    options: ChunkReadOptions = {},
  ): Promise<NumericData> {
    return (await this.chunk(arr, coords, options)).data as NumericData
  }

  private chunkKey(arr: ZarrArray, coords: number[]) {
    return `${arr.store === this.strictRoot.store ? 'strict' : 'data'}:${arr.path}|${coords.join(',')}`
  }

  private async chunk(
    arr: ZarrArray,
    coords: number[],
    options: ChunkReadOptions,
  ): Promise<DecodedChunk> {
    this.assertAlive()
    options.signal?.throwIfAborted()
    const key = this.chunkKey(arr, coords)
    const cached = this.chunkCache.get(key)
    if (cached) return cached
    const result = await this.inFlight.run(key, options, async (demand) => {
      const chunk = await arr.getChunk(coords, { signal: demand.signal })
      const expected = arr.chunks.reduce((a, b) => a * b, 1)
      if (chunk.data.length !== expected)
        throw new Error(`[ZarrReader] ${key}: unexpected chunk length`)
      return chunk
    })
    this.assertAlive()
    options.signal?.throwIfAborted()
    if (options.cache !== false) this.chunkCache.set(key, result)
    return result
  }

  /** 一维数组的 [start, end) 切片，返回新数组（不与缓存共用内存） */
  async readRange(
    arr: ZarrArray,
    start: number,
    end: number,
    options: ReadOptions = {},
  ): Promise<NumericData> {
    this.assertAlive()
    options.signal?.throwIfAborted()
    if (arr.shape.length !== 1)
      throw new Error(`[ZarrReader] ${arr.path}: readRange needs a 1D array`)
    const length = arr.shape[0]!
    if (!(start >= 0 && end <= length && start <= end)) {
      throw new RangeError(
        `[ZarrReader] ${arr.path}: range [${start}, ${end}) outside 0..${length}`,
      )
    }
    const Ctor = TYPED_ARRAYS[arr.dtype as NumericDtype]
    if (start === end) return new Ctor(0)
    const cs = arr.chunks[0]!
    const first = Math.floor(start / cs)
    const last = Math.floor((end - 1) / cs)
    const chunks = await Promise.all(
      Array.from({ length: last - first + 1 }, (_, k) => this.readChunk(arr, [first + k], options)),
    )
    const parts = chunks.map((chunk, k) => {
      const chunkStart = (first + k) * cs
      return chunk.subarray(
        Math.max(start, chunkStart) - chunkStart,
        Math.min(end, chunkStart + cs) - chunkStart,
      )
    })
    const out = new Ctor(end - start)
    concatInto(out, parts as NumericData[])
    return out
  }

  /** 整条读（按 C 顺序展平），结果记住；失败不记，下次重读 */
  async readAll(arr: ZarrArray, options: ReadOptions = {}): Promise<WholeArray> {
    this.assertAlive()
    options.signal?.throwIfAborted()
    const cached = this.wholeArrays.get(arr)
    if (cached) return cached
    return this.reading.run(arr, options, async (demand) => {
      const total = arr.shape.reduce((n, size, i) => n * Math.ceil(size / arr.chunks[i]!), 1)
      options.onProgress?.(arr.path, 0, total)
      let done = 0
      const keys: string[] = []
      // Keep zarrita's handling of shape, stride and padded edges. Route its
      // chunk calls through the same LRU so a retry only needs missing chunks.
      const getChunk = async (coords: number[]) => {
        const chunk = await this.chunk(arr, coords, demand)
        keys.push(this.chunkKey(arr, coords))
        demand.onProgress(arr.path, ++done, total)
        return chunk
      }
      const view = new Proxy(arr, {
        get: (target, key) => (key === 'getChunk' ? getChunk : Reflect.get(target, key)),
      })
      const chunk = (await zarr.get(view, null, {
        signal: demand.signal,
      })) as zarr.Chunk<zarr.DataType>
      demand.signal.throwIfAborted()
      this.assertAlive()
      const whole = { data: chunk.data as NumericData, shape: [...chunk.shape] }
      this.wholeArrays.set(arr, whole)
      // Only incomplete arrays need a second copy in the bounded retry cache.
      for (const key of keys) this.chunkCache.delete(key)
      return whole
    })
  }

  /**
   * 按 chunkIndices 的顺序逐个交给 onChunk 处理（一维数组；多个数组时取同号 chunk），
   * 同时最多预取 window 个。按顺序处理保证跨 chunk 的行，其各段连续到达。
   * 读到的 chunk 不进缓存（缓存里已有的直接用）。
   */
  async scanChunks(
    arrays: ZarrArray[],
    chunkIndices: ArrayLike<number>,
    onChunk: (chunkIndex: number, data: NumericData[]) => void,
    options: ScanOptions = {},
  ): Promise<void> {
    const total = chunkIndices.length
    const window = Math.max(1, Math.floor(options.window ?? zarrDefaults.scanWindow))
    this.assertAlive()
    const scan = new AbortController()
    const signal = AbortSignal.any([
      combineSignals(options.signal, this.lifetime.signal)!,
      scan.signal,
    ])
    signal.throwIfAborted()
    const priority = options.priority ?? 'background'
    const fetchAt = (i: number) => {
      const request = Promise.all(
        arrays.map((arr) =>
          this.readChunk(arr, [chunkIndices[i]!], { signal, priority, cache: false }),
        ),
      )
      // 提前退出时，预取中的请求不能变成未处理的拒绝
      request.catch(() => {})
      return request
    }
    const ahead: Promise<NumericData[]>[] = []
    let next = 0
    try {
      while (next < total && ahead.length < window) ahead.push(fetchAt(next++))
      for (let i = 0; i < total; i++) {
        signal.throwIfAborted()
        const data = await ahead.shift()!
        signal.throwIfAborted()
        await onChunk(chunkIndices[i]!, data)
        signal.throwIfAborted()
        options.onProgress?.(i + 1, total)
        signal.throwIfAborted()
        if (next < total) ahead.push(fetchAt(next++))
        if ((i + 1) % SCAN_YIELD_EVERY === 0) await new Promise((r) => setTimeout(r, 0))
      }
      signal.throwIfAborted()
    } finally {
      scan.abort()
    }
  }

  /** 已下载 chunk 的平均压缩大小（字节），还没下载过返回 null */
  averageChunkBytes(arr: ZarrArray): number | null {
    return this.store.averageChunkBytes(arr.path)
  }

  /** 取消这个读取器的全部请求（排队中的直接移除），清空缓存 */
  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this.lifetime.abort(new DOMException('zarr reader disposed', 'AbortError'))
    this.workers.dispose()
    this.opening.clear()
    this.reading.clear()
    this.metadata.clear()
    this.chunkCache.clear()
    this.inFlight.clear()
    this.nodes.clear()
    this.wholeArrays.clear()
  }

  private locate(root: zarr.Location<zarr.Readable>, path: string): zarr.Location<zarr.Readable> {
    const relative = path.replace(/^\/+|\/+$/g, '')
    return relative ? root.resolve(relative) : root
  }

  private async node(
    key: string,
    options: ReadOptions,
    open: (signal: AbortSignal) => Promise<ZarrArray | ZarrGroup | null>,
  ): Promise<ZarrArray | ZarrGroup | null> {
    this.assertAlive()
    options.signal?.throwIfAborted()
    const cached = this.nodes.get(key)
    if (cached) return cached
    return this.opening.run(key, options, async (demand) => {
      const node = await open(demand.signal)
      demand.signal.throwIfAborted()
      this.assertAlive()
      if (node) this.nodes.set(key, node)
      return node
    })
  }

  private assertAlive(): void {
    if (this._disposed) throw new DOMException('zarr reader disposed', 'AbortError')
  }
}

// ---------- 按 URL 共享 ----------

const shared = new Map<string, { reader: ZarrReader; refs: number }>()

function normalizeUrl(url: string): string {
  return url.endsWith('/') ? url : `${url}/`
}

/** 取得某个 zarr 根目录的读取器（同一 URL 共用一个）；用完调用 releaseZarrReader */
export function acquireZarrReader(url: string, options?: ZarrReaderOptions): ZarrReader {
  const key = normalizeUrl(url)
  let entry = shared.get(key)
  if (!entry || entry.reader.disposed) {
    entry = { reader: new ZarrReader(key, options), refs: 0 }
    shared.set(key, entry)
  }
  entry.refs++
  return entry.reader
}

/** 归还读取器；最后一个使用者归还时取消它的请求、清空缓存 */
export function releaseZarrReader(reader: ZarrReader): void {
  const entry = shared.get(reader.url)
  if (!entry || entry.reader !== reader) {
    reader.dispose()
    return
  }
  entry.refs--
  if (entry.refs <= 0) {
    shared.delete(reader.url)
    reader.dispose()
  }
}
