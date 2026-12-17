/**
 * Europe PMC 文献检索（REST API search，resultType=core）。
 * 覆盖 PubMed 超集 + 预印本 + 开放获取全文标记 + 被引次数，支持排序、筛选与游标翻页。
 */

import { excerpt, getJson } from '../tools'
import {
  cleanTitle,
  decodeHtmlEntities,
  fetchWithRetry,
  formatAuthors,
  formatKeywords,
  formatPaperIds,
  formatPubTypes,
  isExcluded,
  MAX_ABSTRACT_CHARS,
  MIN_YEAR,
  parseExcludedIds,
  resultCount,
  searchCount,
  validateYearRange,
  type PaperIds,
} from './shared'

const EPMC_SEARCH_BASE = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'

export type EuropePmcSort = 'relevance' | 'cited' | 'date'
export type EuropePmcSource = 'all' | 'peer_reviewed' | 'preprint'

export interface EuropePmcSearchOptions {
  maxResults?: number
  signal?: AbortSignal
  excludeIds?: string[]
  sort?: EuropePmcSort
  fromYear?: number
  toYear?: number
  openAccessOnly?: boolean
  source?: EuropePmcSource
  cursor?: string
  attemptTimeoutMs?: number
  retryDelayMs?: number
}

interface EuropePmcAuthor {
  fullName?: string
  collectiveName?: string
  lastName?: string
  initials?: string
}

interface EuropePmcRecord {
  id?: string
  source?: string
  pmid?: string
  pmcid?: string
  doi?: string
  title?: string
  authorString?: string
  authorList?: { author?: EuropePmcAuthor[] }
  journalInfo?: { journal?: { title?: string }; yearOfPublication?: string }
  bookOrReportDetails?: { publisher?: string }
  pubYear?: string
  firstPublicationDate?: string
  pubTypeList?: { pubType?: string[] }
  citedByCount?: number
  keywordList?: { keyword?: string[] }
  meshHeadingList?: { meshHeading?: Array<{ descriptorName?: string }> }
  abstractText?: string
  isOpenAccess?: string
}

function cleanAbstract(raw: string): string {
  return excerpt(decodeHtmlEntities(raw.replace(/<[^>]*>/g, ' ')), MAX_ABSTRACT_CHARS)
}

function extractAuthors(r: EuropePmcRecord): string {
  const structured = r.authorList?.author
  if (Array.isArray(structured) && structured.length > 0) {
    return formatAuthors(
      structured.map(
        (a) =>
          a.fullName ||
          a.collectiveName ||
          [a.lastName, a.initials].filter(Boolean).join(' ') ||
          '',
      ),
    )
  }
  if (r.authorString) {
    return formatAuthors(r.authorString.split(/,\s*/).map((s) => s.replace(/\.$/, '')))
  }
  return ''
}

function extractKeywords(r: EuropePmcRecord): string[] {
  const authorKeywords = r.keywordList?.keyword
  if (Array.isArray(authorKeywords) && authorKeywords.length > 0) {
    return formatKeywords(authorKeywords.map(String))
  }
  const mesh = r.meshHeadingList?.meshHeading
  if (Array.isArray(mesh) && mesh.length > 0) {
    return formatKeywords(mesh.map((m) => String(m?.descriptorName ?? '')))
  }
  return []
}

/** 构造 Europe PMC 查询表达式（附加过滤条件时先括号包裹原查询，防 OR 优先级错乱） */
export function buildEuropePmcQuery(
  query: string,
  options: Pick<EuropePmcSearchOptions, 'fromYear' | 'toYear' | 'openAccessOnly' | 'source'>,
): string {
  const { fromYear, toYear } = validateYearRange(options.fromYear, options.toYear)
  const base = query.trim()
  const filters: string[] = []

  if (fromYear !== undefined || toYear !== undefined) {
    filters.push(`PUB_YEAR:[${fromYear ?? MIN_YEAR} TO ${toYear ?? 9999}]`)
  }
  if (options.openAccessOnly) {
    filters.push('OPEN_ACCESS:y')
  }
  if (options.source === 'peer_reviewed') {
    filters.push('NOT SRC:PPR')
  } else if (options.source === 'preprint') {
    filters.push('SRC:PPR')
  }

  return filters.length > 0 ? `(${base}) AND ${filters.join(' AND ')}` : base
}

/** Europe PMC 检索：支持排序、年份/OA/来源筛选与 cursor 翻页，返回完整元数据与摘要 */
export async function europepmcSearch(
  query: string,
  options: EuropePmcSearchOptions = {},
): Promise<string> {
  const n = resultCount(query, options.maxResults ?? 5)
  const fullQuery = buildEuropePmcQuery(query, options)
  const excluded = parseExcludedIds(options.excludeIds)
  const pageSize = searchCount(n, excluded)
  const cursorMark = options.cursor?.trim() || '*'

  const sortParam =
    options.sort === 'cited'
      ? '&sort=CITED%20desc'
      : options.sort === 'date'
        ? '&sort=P_PDATE_D%20desc'
        : ''

  const url =
    `${EPMC_SEARCH_BASE}?query=${encodeURIComponent(fullQuery)}` +
    `&format=json&resultType=core&pageSize=${pageSize}` +
    `&cursorMark=${encodeURIComponent(cursorMark)}${sortParam}`

  const data = await fetchWithRetry((signal) => getJson(url, { signal }), {
    signal: options.signal,
    attemptTimeoutMs: options.attemptTimeoutMs ?? 10000,
    maxAttempts: 2,
    retryDelayMs: options.retryDelayMs ?? 1500,
  })
  if (!Array.isArray(data?.resultList?.result)) {
    throw new Error('Invalid Europe PMC search response')
  }

  const hits: EuropePmcRecord[] = data.resultList.result
  const mapped = hits.map((r) => {
    const ids: PaperIds = {
      pmid: r.pmid || (r.source === 'MED' ? r.id : undefined),
      pmcid: r.pmcid,
      doi: r.doi,
      provider: r.source && r.id ? `${r.source}:${r.id}` : undefined,
    }
    return { record: r, ids }
  })

  const nonExcluded = mapped.filter(({ ids }) => !isExcluded(ids, excluded))
  const eligible = nonExcluded.slice(0, n)
  const locallyTruncated = nonExcluded.length > n

  if (eligible.length === 0) {
    return excluded.size
      ? `No non-excluded Europe PMC results for "${query}" (excluded ${excluded.size} supplied identifiers).`
      : `No Europe PMC results for "${query}".`
  }

  const totalHits = typeof data.hitCount === 'number' ? data.hitCount : hits.length
  const rawNextCursor = typeof data.nextCursorMark === 'string' ? data.nextCursorMark.trim() : ''
  const exhaustedFirstPage = cursorMark === '*' && hits.length >= totalHits
  const hasMore =
    Boolean(rawNextCursor) &&
    rawNextCursor !== cursorMark &&
    hits.length >= pageSize &&
    !exhaustedFirstPage

  const lines = [`total_hits: ${totalHits}`]
  if (hasMore && !locallyTruncated) {
    lines.push(`next_cursor: ${rawNextCursor}`)
  }

  for (const { record: r, ids: paperIds } of eligible) {
    const rawTypes = Array.isArray(r.pubTypeList?.pubType) ? r.pubTypeList.pubType.map(String) : []
    const isPreprint = r.source === 'PPR' || rawTypes.some((t) => /preprint/i.test(t))
    const title = cleanTitle(r.title)
    const preprintTag = isPreprint ? ' [PREPRINT — NOT PEER-REVIEWED]' : ''
    const journal =
      r.journalInfo?.journal?.title ??
      r.bookOrReportDetails?.publisher ??
      (isPreprint ? 'Preprint' : '')
    const date = r.firstPublicationDate ?? r.pubYear ?? r.journalInfo?.yearOfPublication ?? ''

    const idText = [
      paperIds.pmid ? `PMID ${paperIds.pmid}` : '',
      paperIds.pmcid ? `PMCID ${paperIds.pmcid}` : '',
      paperIds.doi ? `doi:${paperIds.doi}` : '',
    ]
      .filter(Boolean)
      .join(' | ')
    const venue = [journal, date].filter(Boolean).join(' ')
    lines.push(`- ${title}${preprintTag}\n  ${venue}${idText ? `${venue ? ' | ' : ''}${idText}` : ''}`)

    const authors = extractAuthors(r)
    if (authors) lines.push(`  authors: ${authors}`)

    const types = formatPubTypes(rawTypes)
    if (isPreprint) {
      const normalized = types.filter((t) => !/^preprint$/i.test(t))
      lines.push(`  types: ${['Preprint (not peer-reviewed)', ...normalized].join(', ')}`)
    } else if (types.length) {
      lines.push(`  types: ${types.join(', ')}`)
    }

    if (typeof r.citedByCount === 'number') {
      lines.push(`  cited_by: ${r.citedByCount}`)
    }

    const keywords = extractKeywords(r)
    if (keywords.length) lines.push(`  keywords: ${keywords.join(', ')}`)

    if (r.isOpenAccess === 'Y' && paperIds.pmcid) {
      lines.push(
        `  fulltext: available (OA PMCID ${paperIds.pmcid}; use europepmc_fulltext) | https://europepmc.org/articles/${paperIds.pmcid}`,
      )
    } else if (paperIds.pmcid) {
      lines.push(
        `  fulltext: unavailable via europepmc_fulltext (not open-access XML) | https://europepmc.org/articles/${paperIds.pmcid}`,
      )
    } else {
      lines.push('  fulltext: unavailable')
    }

    lines.push(`  paper_ids: ${formatPaperIds(paperIds)}`)
    if (r.abstractText) lines.push(`  abstract: ${cleanAbstract(String(r.abstractText))}`)
  }

  if (hasMore && locallyTruncated) {
    lines.push(
      '  note: next_cursor omitted because excludeIds overfetch truncated excess hits; paginate without excludeIds to avoid skipping results.',
    )
  } else if (eligible.length < n && totalHits > eligible.length && hits.length >= pageSize) {
    lines.push(
      `  note: returned ${eligible.length} non-excluded results; the bounded search window could not fill maxResults=${n}.`,
    )
  }

  return lines.join('\n')
}
