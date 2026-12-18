/**
 * PubMed 文献检索（NCBI E-utilities：esearch + esummary + efetch 三跳）。
 * 擅长 MeSH（[MeSH Terms]）、字段标签（[tiab]/[au]/[ta]）与文献类型（[pt]）精确检索同行评审期刊。
 */

import { excerpt, getJson, getText } from '../tools'
import {
  cleanTitle,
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

const EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'

export const PUBMED_PUB_TYPES = {
  journal_article: 'Journal Article',
  review: 'Review',
  systematic_review: 'Systematic Review',
  meta_analysis: 'Meta-Analysis',
  clinical_trial: 'Clinical Trial',
  case_reports: 'Case Reports',
} as const

export type PubmedPubType = keyof typeof PUBMED_PUB_TYPES
export type PubmedSort = 'relevance' | 'date'

export interface PubmedSearchOptions {
  maxResults?: number
  signal?: AbortSignal
  excludeIds?: string[]
  sort?: PubmedSort
  fromYear?: number
  toYear?: number
  pubType?: PubmedPubType
  attemptTimeoutMs?: number
  retryDelayMs?: number
}

interface PubmedArticleDetails {
  abstract?: string
  keywords: string[]
}

/**
 * efetch 取完整摘要与关键词（第三跳）。结构化摘要保留 Label（忽略 UNASSIGNED），
 * 失败不致命——esummary 元数据仍可用于判断命中情况。
 */
async function pubmedArticleDetails(
  ids: string[],
  options: { signal?: AbortSignal; attemptTimeoutMs?: number; retryDelayMs?: number },
): Promise<Map<string, PubmedArticleDetails>> {
  const url = `${EUTILS_BASE}/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(',')}`
  const xml = await fetchWithRetry((signal) => getText(url, { signal }), {
    signal: options.signal,
    attemptTimeoutMs: options.attemptTimeoutMs,
    maxAttempts: 2,
    retryDelayMs: options.retryDelayMs,
  })
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const out = new Map<string, PubmedArticleDetails>()

  for (const article of Array.from(doc.getElementsByTagName('PubmedArticle'))) {
    const pmid = article.getElementsByTagName('PMID')[0]?.textContent?.trim()
    if (!pmid) continue

    const parts = Array.from(article.getElementsByTagName('AbstractText'))
      .map((node) => {
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
        const label = node.getAttribute('Label')?.trim()
        if (!text) return ''
        return label && label.toUpperCase() !== 'UNASSIGNED' ? `${label}: ${text}` : text
      })
      .filter(Boolean)

    const authorKeywords = Array.from(article.getElementsByTagName('Keyword')).map(
      (n) => n.textContent ?? '',
    )
    const meshKeywords =
      authorKeywords.length > 0
        ? []
        : Array.from(article.getElementsByTagName('DescriptorName')).map((n) => n.textContent ?? '')

    out.set(pmid, {
      ...(parts.length ? { abstract: excerpt(parts.join(' '), MAX_ABSTRACT_CHARS) } : {}),
      keywords: formatKeywords(authorKeywords.length > 0 ? authorKeywords : meshKeywords),
    })
  }
  return out
}

function extractArticleId(
  articleIds: Array<{ idtype?: string; value?: string }> | undefined,
  type: 'doi' | 'pmc',
): string | undefined {
  const raw = articleIds?.find((item) => item?.idtype?.toLowerCase() === type)?.value?.trim()
  if (!raw) return undefined
  if (type === 'pmc') {
    const match = /PMC\d+/i.exec(raw)
    return match ? match[0].toUpperCase() : undefined
  }
  return raw
}

/** PubMed 文献检索：支持按相关度/时间排序、年份与文献类型过滤，返回完整摘要与元数据 */
export async function pubmedSearch(
  query: string,
  options: PubmedSearchOptions = {},
): Promise<string> {
  const n = resultCount(query, options.maxResults ?? 5)
  const { fromYear, toYear } = validateYearRange(options.fromYear, options.toYear)
  const excluded = parseExcludedIds(options.excludeIds)
  const retmax = searchCount(n, excluded)
  const retryDelayMs = options.retryDelayMs ?? 1000
  const attemptTimeoutMs = options.attemptTimeoutMs ?? 15000

  const baseQuery = query.trim()
  const pubTypeLabel = options.pubType ? PUBMED_PUB_TYPES[options.pubType] : undefined
  const term = pubTypeLabel ? `(${baseQuery}) AND "${pubTypeLabel}"[pt]` : baseQuery
  const sort = options.sort === 'date' ? 'pub_date' : 'relevance'

  const dateFilter =
    fromYear !== undefined || toYear !== undefined
      ? `&datetype=pdat&mindate=${fromYear ?? MIN_YEAR}/01/01&maxdate=${toYear ?? 3000}/12/31`
      : ''

  const searchUrl =
    `${EUTILS_BASE}/esearch.fcgi?db=pubmed&retmode=json&sort=${sort}&retmax=${retmax}` +
    `${dateFilter}&term=${encodeURIComponent(term)}`

  const search = (
    await fetchWithRetry((signal) => getJson(searchUrl, { signal }), {
      signal: options.signal,
      attemptTimeoutMs,
      maxAttempts: 2,
      retryDelayMs,
    })
  )?.esearchresult
  if (!search || search.ERROR) throw new Error(search?.ERROR ?? 'Invalid PubMed search response')

  const ids: string[] = search.idlist ?? []
  const candidateIds = ids.filter((pmid) => !isExcluded({ pmid }, excluded))
  const hasCrossIdExclusions = [...excluded].some((id) => !id.startsWith('pmid:'))
  const summaryIds = hasCrossIdExclusions ? candidateIds : candidateIds.slice(0, n)
  const noResultMessage = () =>
    excluded.size
      ? `No non-excluded PubMed results for "${query}" (excluded ${excluded.size} supplied identifiers).`
      : `No PubMed results for "${query}".`
  if (summaryIds.length === 0) return noResultMessage()

  const sumUrl = `${EUTILS_BASE}/esummary.fcgi?db=pubmed&retmode=json&id=${summaryIds.join(',')}`
  const result = (
    await fetchWithRetry((signal) => getJson(sumUrl, { signal }), {
      signal: options.signal,
      attemptTimeoutMs,
      maxAttempts: 2,
      retryDelayMs,
    })
  )?.result
  if (!result) throw new Error('Invalid PubMed summary response')

  const eligibleEntries: Array<{
    uid: string
    record: Record<string, unknown>
    doi?: string
    pmcid?: string
    paperIds: PaperIds
  }> = []
  for (const uid of (result?.uids ?? summaryIds) as string[]) {
    const record = result[uid]
    if (!record) continue
    const doi = extractArticleId(record.articleids, 'doi')
    const pmcid = extractArticleId(record.articleids, 'pmc')
    const paperIds: PaperIds = { pmid: uid, pmcid, doi }
    if (isExcluded(paperIds, excluded)) continue
    eligibleEntries.push({ uid, record, doi, pmcid, paperIds })
    if (eligibleEntries.length >= n) break
  }
  if (eligibleEntries.length === 0) return noResultMessage()

  const eligibleIds = eligibleEntries.map((entry) => entry.uid)
  let details = new Map<string, PubmedArticleDetails>()
  let efetchFailed = false
  try {
    details = await pubmedArticleDetails(eligibleIds, {
      signal: options.signal,
      attemptTimeoutMs,
      retryDelayMs,
    })
  } catch {
    options.signal?.throwIfAborted() // Cancellation must not become a successful partial result.
    efetchFailed = true
  }

  const lines = [`total_hits: ${search.count ?? ids.length}`]
  if (efetchFailed) {
    lines.push('note: abstract fetch failed; metadata only (do not infer conclusions from titles).')
  }

  for (const { uid, record: r, doi, pmcid, paperIds } of eligibleEntries) {
    const title = cleanTitle(r.title)
    const journal = String(r.fulljournalname ?? r.source ?? '').trim()
    const date = String(r.pubdate ?? '').trim() || String(r.sortpubdate ?? '').split(' ')[0] || ''

    const idParts = [
      `PMID ${uid}`,
      pmcid ? `PMCID ${pmcid}` : '',
      doi ? `doi:${doi}` : '',
      `https://pubmed.ncbi.nlm.nih.gov/${uid}/`,
    ].filter(Boolean)

    const venue = [journal, date].filter(Boolean).join(' ')
    lines.push(`- ${title}\n  ${venue ? `${venue} | ` : ''}${idParts.join(' | ')}`)

    const authors = formatAuthors(
      Array.isArray(r.authors) ? r.authors.map((a: { name?: string }) => String(a?.name ?? '')) : [],
    )
    if (authors) lines.push(`  authors: ${authors}`)

    const types = formatPubTypes(Array.isArray(r.pubtype) ? r.pubtype.map(String) : [])
    if (types.length) lines.push(`  types: ${types.join(', ')}`)

    const articleDetail = details.get(uid)
    if (articleDetail?.keywords.length) {
      lines.push(`  keywords: ${articleDetail.keywords.join(', ')}`)
    }
    if (pmcid) {
      lines.push(`  fulltext_hint: PMCID ${pmcid} (if open access, readable via europepmc_fulltext)`)
    }
    lines.push(`  paper_ids: ${formatPaperIds(paperIds)}`)
    if (articleDetail?.abstract) lines.push(`  abstract: ${articleDetail.abstract}`)
  }

  if (
    eligibleIds.length < n &&
    Number(search.count ?? ids.length) > eligibleIds.length &&
    ids.length >= retmax
  ) {
    lines.push(
      `  note: returned ${eligibleIds.length} non-excluded results; the bounded search window could not fill maxResults=${n}.`,
    )
  }
  return lines.join('\n')
}
