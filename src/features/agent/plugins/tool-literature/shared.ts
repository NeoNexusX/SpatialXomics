/** 文献工具共享常量、参数校验、标识符去重与瞬时失败重试。 */
import { timeoutSignal } from '../tools'
import { errorText } from '@/shared/utils/errorText'
import { sleep } from '@/shared/utils/sleep'

export const MAX_ABSTRACT_CHARS = 2000
export const MAX_KEYWORDS = 5
export const MAX_AUTHORS = 3
export const MAX_TYPES = 3
export const MAX_EXCLUSION_OVERFETCH = 50
export const MIN_YEAR = 1800
export const MAX_YEAR = 2100

/** 两个检索都支持的选项 */
export interface SearchOptions {
  maxResults?: number
  excludeIds?: string[]
  fromYear?: number
  toYear?: number
  signal?: AbortSignal
  retryDelayMs?: number
}

/** 校验查询词，返回限制在 1–10 范围内的结果数 */
export function resultCount(query: string, maxResults = 5): number {
  if (!query.trim()) throw new Error('Provide a nonempty search query')
  return Math.min(Math.max(maxResults, 1), 10)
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
    if (value !== undefined && (value < MIN_YEAR || value > MAX_YEAR)) {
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
  return /^HTTP (429|502|503|504):/.test(errorText(error))
}

export interface RetryOptions {
  signal?: AbortSignal
  /** 单次请求的时限，到点放弃 */
  timeoutMs: number
  retryDelayMs: number
}

/** 上游 429/502/503/504 或单次请求超时，重试一次；signal 中止时立即停止 */
export async function fetchWithRetry<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  { signal, timeoutMs, retryDelayMs }: RetryOptions,
): Promise<T> {
  for (let retried = false; ; retried = true) {
    signal?.throwIfAborted()
    const attempt = timeoutSignal(timeoutMs, signal)
    try {
      return await fn(attempt)
    } catch (error) {
      if (signal?.aborted) throw error
      const timedOut = attempt.aborted
      if (retried || !(timedOut || isRetryableHttpError(error)))
        throw timedOut ? new Error(`Upstream request timed out after ${timeoutMs}ms`) : error
      await sleep(retryDelayMs, signal)
    }
  }
}
