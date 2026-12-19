/** 文献工具共享常量、参数校验、标识符去重与瞬时失败重试。 */

export const MAX_ABSTRACT_CHARS = 2000
export const MAX_KEYWORDS = 5
export const MAX_AUTHORS = 3
export const MAX_TYPES = 3
export const MAX_EXCLUSION_OVERFETCH = 50
export const MIN_YEAR = 1800
export const MAX_YEAR = 2100

/** 校验查询词，返回限制在 1–10 范围内的结果数 */
export function resultCount(query: string, maxResults: number): number {
  if (!query.trim()) throw new Error('Provide a nonempty search query')
  if (!Number.isFinite(maxResults)) throw new Error('maxResults must be finite')
  return Math.min(Math.max(Math.trunc(maxResults), 1), 10)
}

/** 校验可选年份区间 */
export function validateYearRange(
  fromYear?: number,
  toYear?: number,
): { fromYear?: number; toYear?: number } {
  for (const [name, value] of [
    ['fromYear', fromYear],
    ['toYear', toYear],
  ] as const) {
    if (value === undefined) continue
    if (!Number.isInteger(value) || value < MIN_YEAR || value > MAX_YEAR) {
      throw new Error(`${name} must be an integer between ${MIN_YEAR} and ${MAX_YEAR}`)
    }
  }
  if (fromYear !== undefined && toYear !== undefined && fromYear > toYear) {
    throw new Error('fromYear cannot be greater than toYear')
  }
  return { fromYear, toYear }
}

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10)
      return Number.isInteger(code) && code >= 0x20 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match
  })
}

export const cleanTitle = (title: unknown): string =>
  decodeHtmlEntities(String(title ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .replace(/\s*\.\s*$/, '')
    .trim()

/** 格式化作者列表：前 3 位，超出追加 et al. */
export function formatAuthors(names: string[]): string {
  const cleaned = names.map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (cleaned.length === 0) return ''
  if (cleaned.length <= MAX_AUTHORS) return cleaned.join(', ')
  return `${cleaned.slice(0, MAX_AUTHORS).join(', ')}, et al.`
}

function uniqueTrimmed(
  values: string[],
  limit: number,
  skip?: (value: string) => boolean,
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    const value = raw.replace(/\s+/g, ' ').trim()
    if (!value || skip?.(value)) continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= limit) break
  }
  return out
}

/** 清洗并去重文献类型：去掉纯资助标签，最多保留前 3 个 */
export function formatPubTypes(types: string[]): string[] {
  return uniqueTrimmed(types, MAX_TYPES, (value) => /^research support\b/i.test(value))
}

/** 清洗并去重关键词，最多保留前 5 个 */
export function formatKeywords(keywords: string[]): string[] {
  return uniqueTrimmed(keywords, MAX_KEYWORDS)
}

export type PaperIds = { pmid?: string; pmcid?: string; doi?: string; provider?: string }

export function normalizePaperId(value: string): string {
  // formatPaperIds 输出 `Provider:PPR:PPR3`，模型被要求原样回传给 excludeIds，
  // 先剥离这层包装，避免只有 provider id 的预印本永远排不掉。
  const raw = value.trim().replace(/^provider\s*:\s*/i, '')
  if (!raw) return ''
  const doi = raw.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi\s*:\s*/i, '')
  if (/^10\.\d{4,9}\/\S+$/i.test(doi)) return `doi:${doi.toLowerCase()}`
  const pmcid = /^(?:pmcid\s*:\s*)?(PMC\d+)$/i.exec(raw)
  if (pmcid) return `pmcid:${pmcid[1]!.toUpperCase()}`
  const pmid = /^(?:pmid\s*:\s*)?(\d+)$/i.exec(raw)
  if (pmid) return `pmid:${pmid[1]}`
  return raw.toLowerCase()
}

function paperIdSet(ids: PaperIds): Set<string> {
  return new Set(
    [
      ids.pmid ? normalizePaperId(`PMID:${ids.pmid}`) : '',
      ids.pmcid ? normalizePaperId(`PMCID:${ids.pmcid}`) : '',
      ids.doi ? normalizePaperId(`DOI:${ids.doi}`) : '',
      ids.provider ? normalizePaperId(ids.provider) : '',
    ].filter(Boolean),
  )
}

export function parseExcludedIds(values: string[] = []): Set<string> {
  return new Set(values.map(normalizePaperId).filter(Boolean))
}

export function isExcluded(ids: PaperIds, excluded: Set<string>): boolean {
  return [...paperIdSet(ids)].some((id) => excluded.has(id))
}

export function formatPaperIds(ids: PaperIds): string {
  return [
    ids.pmid ? `PMID:${ids.pmid}` : '',
    ids.pmcid ? `PMCID:${ids.pmcid}` : '',
    ids.doi ? `DOI:${ids.doi}` : '',
    ids.provider ? `Provider:${ids.provider}` : '',
  ]
    .filter(Boolean)
    .join(' | ')
}

export function searchCount(maxResults: number, exclusions: Set<string>): number {
  return Math.min(maxResults + exclusions.size, MAX_EXCLUSION_OVERFETCH)
}

/** 仅对上游限流/瞬时不可用状态码做重试，不重试 400/404 等确定性错误 */
function isRetryableHttpError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /^HTTP (429|502|503|504):/.test(message)
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    signal?.throwIfAborted()
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new Error('Aborted'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface RetryOptions {
  signal?: AbortSignal
  /** 单次尝试超时（ms）；设置后可在挂起连接上提前放弃并重试一次 */
  attemptTimeoutMs?: number
  /** 最大尝试次数（含首次），默认 2 */
  maxAttempts?: number
  /** 重试前退避毫秒数，默认 1500 */
  retryDelayMs?: number
}

/** 对上游瞬时 429/502/503/504 或单次挂起执行轻量重试，全程响应外层 AbortSignal */
export async function fetchWithRetry<T>(
  fn: (signal?: AbortSignal) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 2)
  const retryDelayMs = options.retryDelayMs ?? 1500
  const outer = options.signal

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    outer?.throwIfAborted()
    const attemptController = options.attemptTimeoutMs ? new AbortController() : undefined
    const timer =
      attemptController && options.attemptTimeoutMs
        ? setTimeout(
            () => attemptController.abort(new Error(`Attempt timed out after ${options.attemptTimeoutMs}ms`)),
            options.attemptTimeoutMs,
          )
        : undefined
    const attemptSignal = attemptController
      ? outer
        ? AbortSignal.any([outer, attemptController.signal])
        : attemptController.signal
      : outer

    try {
      return await fn(attemptSignal)
    } catch (error) {
      if (outer?.aborted) throw error
      const attemptTimedOut = Boolean(attemptController?.signal.aborted)
      const canRetry = attempt < maxAttempts && (attemptTimedOut || isRetryableHttpError(error))
      if (!canRetry) {
        if (attemptTimedOut) {
          throw new Error(`Upstream request timed out after ${options.attemptTimeoutMs}ms`)
        }
        throw error
      }
      await sleepAbortable(retryDelayMs, outer)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  throw new Error('Retry loop exhausted unexpectedly')
}
