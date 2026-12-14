/**
 * zarr 对象的 HTTP 读取：整页共用一个请求队列，给 zarrita 当存储接口用。
 *
 * GET /processes/{run_id}/zarr 返回 zarr 根目录的 CDN URL（尾带 /），对象地址 =
 * 根 URL + zarr 内相对路径（zarr.json、chunk key……）。所有 zarr 读取都经过
 * 这里的队列，主数据和 UMAP 都一样。
 *
 * - 不带 cookie、不加自定义请求头：属于 CORS 简单请求，不触发 OPTIONS 预检
 * - 队列：并发上限默认 128，与 CDN 每条 HTTP/2 连接允许的流数一致，远低于
 *   Chrome 单页约 1350 个挂起请求的上限（超过会直接以
 *   ERR_INSUFFICIENT_RESOURCES 失败）；交互读取优先于区域扫描；可用 AbortSignal 取消
 * - 404：默认交给 zarrita（chunk 按 fill_value 补，节点视为不存在）；调用方传
 *   missing: 'error' 时直接报错（offsets、coordinates 这类索引数组不能补 0）
 * - 403 → forbidden，绝不能当 404 处理，否则读不到的 chunk 会被静默填成 fill_value
 * - 超时 / 限流 / 5xx / 网络错误重试两次，指数退避加随机抖动；重试重新排队，
 *   等待期间不占并发位；其余 4xx 不重试
 * - zarr.json 是元数据，用 no-cache 每次回验；chunk 写完不再修改，走浏览器默认 HTTP 缓存
 */

import PQueue from 'p-queue'
import type { AbsolutePath, AsyncReadable } from 'zarrita'

export type ZarrPriority = 'interactive' | 'background'

/**
 * 读取参数。zarrita 的 getChunk 会把第二个参数原样交给存储接口，所以这些字段
 * 可以从 getChunk 一路带到这里；经 zarr.get 发出的请求只带 signal，按默认值处理。
 */
export interface ZarrRequestOptions {
  signal?: AbortSignal
  /** 交互读取（首图、像素谱、离子图）优先，区域扫描用 background */
  priority?: ZarrPriority
  /** 对象不存在时：'absent' 交给 zarrita；'error' 直接报 not_found */
  missing?: 'absent' | 'error'
}

export class ZarrFetchError extends Error {
  code: 'not_found' | 'forbidden' | 'network' | 'http'
  url: string
  status?: number

  constructor(code: ZarrFetchError['code'], message: string, url: string, status?: number) {
    super(message)
    this.name = 'ZarrFetchError'
    this.code = code
    this.url = url
    this.status = status
  }
}

export interface ZarrFetchStore extends AsyncReadable {
  get(key: AbsolutePath, options?: ZarrRequestOptions): Promise<Uint8Array | undefined>
  /** 某个数组已下载 chunk 的平均压缩大小（字节）；还没下载过返回 null */
  averageChunkBytes(arrayPath: string): number | null
}

const DEFAULT_CONCURRENCY = 128
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504])
const ATTEMPT_TIMEOUT_MS = 30_000
const MAX_RETRIES = 2
const RETRY_BASE_MS = 300
const PRIORITY: Record<ZarrPriority, number> = { interactive: 1, background: 0 }

const queue = new PQueue({ concurrency: DEFAULT_CONCURRENCY })

/** 设置整页的并发上限（config.json 的 zarr.maxConcurrency） */
export function setZarrConcurrency(concurrency: number): void {
  if (Number.isFinite(concurrency)) queue.concurrency = Math.max(1, Math.floor(concurrency))
}

/** 队列现状：正在请求的个数、排队的个数 */
export function zarrQueueState(): { running: number; waiting: number } {
  return { running: queue.pending, waiting: queue.size }
}

/** 300 ms × 2^attempt，再乘 0.5～1.5 的随机系数，避免同时失败的请求同时重试 */
function backoffMs(attempt: number): number {
  return RETRY_BASE_MS * 2 ** attempt * (0.5 + Math.random())
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** chunk key 前面的数组路径：'spectra/offsets/c/12' → 'spectra/offsets'；不是 chunk 返回 null */
function chunkArrayPath(relativePath: string): string | null {
  const match = /^(.*)\/c[/.]\d/.exec(relativePath)
  return match ? match[1]! : null
}

type Attempt =
  | { kind: 'ok'; bytes: Uint8Array }
  | { kind: 'status'; status: number }
  | { kind: 'network' }

export function createZarrFetchStore(rootUrl: string): ZarrFetchStore {
  if (!rootUrl) throw new Error('[zarrFetch] rootUrl is required')
  const root = rootUrl.endsWith('/') ? rootUrl : `${rootUrl}/`
  const byteStats = new Map<string, { bytes: number; chunks: number }>()

  async function attempt(
    url: string,
    cache: RequestCache,
    priority: ZarrPriority,
    signal: AbortSignal | undefined,
  ): Promise<Attempt> {
    return queue.add(
      async () => {
        // 从出队开始计时，覆盖响应头和响应体。超时可重试，外部取消直接退出。
        const timeout = new AbortController()
        const attemptSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal
        const timer = setTimeout(() => timeout.abort(), ATTEMPT_TIMEOUT_MS)
        let res: Response
        try {
          res = await fetch(url, { credentials: 'omit', cache, signal: attemptSignal })
          if (res.ok) return { kind: 'ok', bytes: new Uint8Array(await res.arrayBuffer()) }
        } catch (error) {
          if (signal?.aborted) throw signal.reason
          // 浏览器里 CORS 被拒和断网都只给一个 TypeError，两者区分不了
          return { kind: 'network' }
        } finally {
          clearTimeout(timer)
        }
        res.body?.cancel().catch(() => {})
        return { kind: 'status', status: res.status }
      },
      { priority: PRIORITY[priority], signal },
    )
  }

  async function get(key: AbsolutePath, options: ZarrRequestOptions = {}) {
    const relative = key.replace(/^\/+/, '')
    if (!relative) throw new Error('[zarrFetch] key is required')
    const url = root + relative
    const cache: RequestCache = relative.endsWith('zarr.json') ? 'no-cache' : 'default'
    const { signal, priority = 'interactive', missing = 'absent' } = options

    for (let tries = 0; ; tries++) {
      const canRetry = tries < MAX_RETRIES
      const result = await attempt(url, cache, priority, signal)
      if (result.kind === 'ok') {
        const arrayPath = chunkArrayPath(relative)
        if (arrayPath) {
          const stat = byteStats.get(arrayPath) ?? { bytes: 0, chunks: 0 }
          stat.bytes += result.bytes.byteLength
          stat.chunks++
          byteStats.set(arrayPath, stat)
        }
        return result.bytes
      }
      if (result.kind === 'network') {
        if (canRetry) {
          await sleep(backoffMs(tries), signal)
          continue
        }
        throw new ZarrFetchError('network', `[zarrFetch] network/CORS error: ${url}`, url)
      }
      const { status } = result
      if (status === 404) {
        if (missing === 'error') {
          throw new ZarrFetchError('not_found', `[zarrFetch] object not found: ${url}`, url, 404)
        }
        return undefined
      }
      if (status === 403) {
        throw new ZarrFetchError('forbidden', `[zarrFetch] access forbidden: ${url}`, url, 403)
      }
      if (canRetry && RETRY_STATUS.has(status)) {
        await sleep(backoffMs(tries), signal)
        continue
      }
      throw new ZarrFetchError('http', `[zarrFetch] HTTP ${status}: ${url}`, url, status)
    }
  }

  function averageChunkBytes(arrayPath: string): number | null {
    const stat = byteStats.get(arrayPath.replace(/^\/+|\/+$/g, ''))
    return stat && stat.chunks ? stat.bytes / stat.chunks : null
  }

  return { get, averageChunkBytes }
}
