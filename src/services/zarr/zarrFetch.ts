/**
 * zarr 对象的 HTTP 读取：整页共用一个请求队列，给 zarrita 当存储接口用。
 *
 * GET /processes/{run_id}/zarr 返回 zarr 根目录的 CDN URL（尾带 /），对象地址 =
 * 根 URL + zarr 内相对路径（zarr.json、chunk key……）。所有 zarr 读取都经过
 * 这里的队列，主数据和 UMAP 都一样。
 *
 * - 不带 cookie、不加自定义请求头：属于 CORS 简单请求，不触发 OPTIONS 预检
 * - 全页分级队列；后台任务额外受限，不能占满全部交互位置
 * - 404：默认交给 zarrita（chunk 按 fill_value 补，节点视为不存在）；调用方传
 *   missing: 'error' 时直接报错（offsets、coordinates 这类索引数组不能补 0）
 * - 403 → forbidden，绝不能当 404 处理，否则读不到的 chunk 会被静默填成 fill_value
 * - 超时 / 限流 / 5xx / 网络错误重试两次，指数退避加随机抖动；重试重新排队，
 *   等待期间不占并发位；其余 4xx 不重试
 * - zarr.json 是元数据，用 no-cache 每次回验；chunk 写完不再修改，走浏览器默认 HTTP 缓存
 */

import PQueue from 'p-queue'
import type { AbsolutePath, AsyncReadable } from 'zarrita'

import { zarrDefaults, zarrSettings, type ZarrConfig } from '@/shared/config/zarr'
import { priorityRank, type Demand, type ZarrPriority } from './sharedRequest'
export type { ZarrPriority } from './sharedRequest'

/**
 * 读取参数。zarrita 的 getChunk 会把第二个参数原样交给存储接口，所以这些字段
 * 可以从 getChunk 一路带到这里；经 zarr.get 发出的请求只带 signal，按默认值处理。
 */
export interface ZarrRequestOptions {
  demand?: Demand
  signal?: AbortSignal
  /** 交互读取（首图、像素谱、离子图）优先，区域扫描用 background */
  priority?: ZarrPriority
  /** 对象不存在时：'absent' 交给 zarrita；'error' 直接报 not_found */
  missing?: 'absent' | 'error'
}

type TransportFailure = 'timeout' | 'network' | 'incomplete'

export class ZarrFetchError extends Error {
  constructor(
    readonly code: 'not_found' | 'forbidden' | 'http' | TransportFailure,
    readonly url: string,
    readonly attempts: number,
    readonly status?: number,
    readonly cause?: unknown,
  ) {
    const http = status === undefined ? '' : ` HTTP ${status}`
    super(`[zarrFetch] ${code}${http} (attempts=${attempts}): ${url}`)
    this.name = 'ZarrFetchError'
  }
}

export interface ZarrFetchStore extends AsyncReadable {
  get(key: AbsolutePath, options?: ZarrRequestOptions): Promise<Uint8Array | undefined>
  /** 某个数组已下载 chunk 的平均压缩大小（字节）；还没下载过返回 null */
  averageChunkBytes(arrayPath: string): number | null
}

const DEFAULT_CONCURRENCY = zarrDefaults.maxConcurrency
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504])
const RETRY_BASE_MS = 300
const queue = new PQueue({ concurrency: DEFAULT_CONCURRENCY })
const background = new PQueue({ concurrency: zarrDefaults.backgroundConcurrency })

export function setZarrConcurrency(
  concurrency: number,
  backgroundLimit = zarrDefaults.backgroundConcurrency,
): void {
  if (Number.isFinite(concurrency)) {
    queue.concurrency = Math.max(1, Math.floor(concurrency))
    background.concurrency = Math.max(1, Math.min(queue.concurrency, backgroundLimit))
  }
}

/** 队列现状：正在请求的个数、排队的个数 */
export function zarrQueueState(): { running: number; waiting: number } {
  return { running: queue.pending, waiting: queue.size + background.size }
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
  | { kind: TransportFailure; status?: number; cause: unknown }

// 所有 zarr.json 共用元数据时限，平均谱和 UMAP 的专用时限仅用于数据块。
function idleTimeoutKey(relative: string, priority: ZarrPriority) {
  if (relative.endsWith('zarr.json')) return 'metadataTimeoutMs'
  if (relative.startsWith('analysis/umap/')) return 'umapTimeoutMs'
  if (relative.startsWith('stats/mean_spectrum/')) return 'meanSpectrumTimeoutMs'
  return priority === 'background' ? 'backgroundTimeoutMs' : 'interactiveTimeoutMs'
}

export function createZarrFetchStore(
  rootUrl: string,
  settings?: Partial<ZarrConfig>,
): ZarrFetchStore {
  if (!rootUrl) throw new Error('[zarrFetch] rootUrl is required')
  const config = zarrSettings(settings)
  const root = rootUrl.endsWith('/') ? rootUrl : `${rootUrl}/`
  const byteStats = new Map<string, { bytes: number; chunks: number }>()

  async function attempt(relative: string, options: ZarrRequestOptions): Promise<Attempt> {
    const { signal, demand } = options
    const getPriority = () => demand?.priority ?? options.priority ?? 'interactive'
    const download = async (): Promise<Attempt> => {
      signal?.throwIfAborted()
      const timeout = new AbortController()
      const attemptSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal
      const key = idleTimeoutKey(relative, getPriority())
      const ms = config[key]
      let status: number | undefined
      const parts: Uint8Array[] = []
      let size = 0
      const expire = (kind: 'idle' | 'total', limit: number) => {
        timeout.abort(
          new DOMException(
            `Zarr ${kind} timeout after ${limit} ms (${key}=${ms}, ${size} bytes received)`,
            'TimeoutError',
          ),
        )
      }
      const onIdle = () => expire('idle', ms)
      let timer = setTimeout(onIdle, ms)
      const deadline = setTimeout(() => expire('total', ms * 4), ms * 4)
      try {
        const cache = relative.endsWith('zarr.json') ? 'no-cache' : 'default'
        const res = await fetch(root + relative, { credentials: 'omit', cache, signal: attemptSignal })
        status = res.status
        if (!res.ok) {
          res.body?.cancel().catch(() => {})
          return { kind: 'status', status: res.status }
        }
        if (!res.body) return { kind: 'ok', bytes: new Uint8Array(await res.arrayBuffer()) }
        // A slow transfer that continues to make progress gets a fresh idle
        // budget on each packet. Keep a separate upper bound on the attempt.
        const reader = res.body.getReader()
        for (;;) {
          clearTimeout(timer)
          timer = setTimeout(onIdle, ms)
          const { done, value } = await reader.read()
          if (done) break
          parts.push(value)
          size += value.byteLength
        }
        attemptSignal.throwIfAborted()
      } catch (cause) {
        // External cancellation is control flow. A generic fetch rejection
        // before headers cannot identify CORS, DNS, a proxy or a lost connection.
        signal?.throwIfAborted()
        const kind = timeout.signal.aborted
          ? 'timeout'
          : status === undefined
            ? 'network'
            : 'incomplete'
        return { kind, status, cause: timeout.signal.reason ?? cause }
      } finally {
        clearTimeout(timer)
        clearTimeout(deadline)
      }
      // Local allocation failures are not transport failures and must not retry.
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const part of parts) {
        bytes.set(part, offset)
        offset += part.length
      }
      return { kind: 'ok', bytes }
    }
    // Promote across both queues by re-enqueuing only if fetch hasn't begun.
    for (;;) {
      signal?.throwIfAborted()
      const slot = new AbortController()
      const queuedSignal = signal ? AbortSignal.any([signal, slot.signal]) : slot.signal
      let started = false
      const promote = () => {
        if (!started) slot.abort()
      }
      demand?.promotions.add(promote)
      const enqueue = () =>
        queue.add(
          () => {
            queuedSignal.throwIfAborted()
            started = true
            return download()
          },
          { priority: priorityRank[getPriority()], signal: queuedSignal },
        )
      try {
        return await (getPriority() === 'background'
          ? background.add(enqueue, { signal: queuedSignal })
          : enqueue())
      } catch (e) {
        if (!slot.signal.aborted || signal?.aborted) throw e
      } finally {
        demand?.promotions.delete(promote)
      }
    }
  }

  async function get(key: AbsolutePath, options: ZarrRequestOptions = {}) {
    const relative = key.replace(/^\/+/, '')
    if (!relative) throw new Error('[zarrFetch] key is required')
    const url = root + relative
    const { signal, missing = 'absent' } = options

    for (let tries = 0; ; tries++) {
      const canRetry =
        tries <
        (relative.startsWith('analysis/umap/') ? Math.min(1, config.maxRetries) : config.maxRetries)
      const result = await attempt(relative, options)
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
      const attempts = tries + 1
      if (canRetry && (result.kind !== 'status' || RETRY_STATUS.has(result.status))) {
        options.demand?.onRetry(relative, attempts)
        await sleep(backoffMs(tries), signal)
        continue
      }
      if (result.kind !== 'status') {
        throw new ZarrFetchError(result.kind, url, attempts, result.status, result.cause)
      }
      const { status } = result
      if (status === 404 && missing === 'absent') return undefined
      const code = status === 404 ? 'not_found' : status === 403 ? 'forbidden' : 'http'
      throw new ZarrFetchError(code, url, attempts, status)
    }
  }

  function averageChunkBytes(arrayPath: string): number | null {
    const stat = byteStats.get(arrayPath.replace(/^\/+|\/+$/g, ''))
    return stat && stat.chunks ? stat.bytes / stat.chunks : null
  }

  return { get, averageChunkBytes }
}
