/**
 * Europe PMC 开放获取全文读取（GET /rest/{PMCID}/fullTextXML，JATS XML）。
 * 支持按章节（abstract/introduction/methods/results/discussion/conclusion）或关键词提取相关段落，
 * 跳过参考文献列表（<back>）与原始大表格，并将输出控制在证据字符预算内。
 */

import { getText } from '../tools'
import { fetchWithRetry, formatPaperIds } from './shared'
import { errorText } from '@/shared/utils/errorText'

const EPMC_REST_BASE = 'https://www.ebi.ac.uk/europepmc/webservices/rest'
const FULLTEXT_BODY_BUDGET = 44000
const MAX_CACHED_FULLTEXTS = 8
const fulltextXmlCache = new Map<string, string>()

export const FULLTEXT_SECTIONS = [
  'all',
  'abstract',
  'introduction',
  'methods',
  'results',
  'discussion',
  'conclusion',
] as const

export type FulltextSection = (typeof FULLTEXT_SECTIONS)[number]

export interface EuropePmcFulltextOptions {
  section?: FulltextSection
  keywords?: string[]
  signal?: AbortSignal
  attemptTimeoutMs?: number
  retryDelayMs?: number
}

interface ParsedBlock {
  topSecType: string
  topTitle: string
  secType: string
  headingPath: string[]
  paragraphs: string[]
}

/** 校验并规范化 PMCID（接受 PMC1234567 / PMCID:PMC1234567，大小写不敏感） */
export function normalizePmcid(raw: string): string {
  const cleaned = raw.trim().replace(/^pmcid\s*:\s*/i, '').toUpperCase()
  if (!/^PMC\d+$/.test(cleaned)) {
    throw new Error(`Invalid PMCID "${raw}". Provide an open-access PMCID such as PMC1234567.`)
  }
  return cleaned
}

function normText(node: Node | null | undefined): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function directChildren(el: Element, localName?: string): Element[] {
  const out: Element[] = []
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType !== 1) continue
    const elem = child as Element
    const name = (elem.localName || elem.tagName).toLowerCase()
    if (!localName || name === localName) out.push(elem)
  }
  return out
}

function firstDirectChild(el: Element, localName: string): Element | undefined {
  return directChildren(el, localName)[0]
}

function extractDirectParagraphs(container: Element): string[] {
  const out: string[] = []
  for (const child of directChildren(container)) {
    const name = (child.localName || child.tagName).toLowerCase()
    if (name === 'p') {
      const text = normText(child)
      if (text) out.push(text)
    } else if (name === 'fig' || name === 'table-wrap') {
      const label = normText(firstDirectChild(child, 'label'))
      const caption = firstDirectChild(child, 'caption')
      const capText = caption ? normText(caption) : ''
      if (capText) out.push(label ? `[${label}] ${capText}` : capText)
    } else if (name === 'list') {
      const items = directChildren(child, 'list-item')
        .map((item) => normText(item))
        .filter(Boolean)
      if (items.length) out.push(items.map((item) => `- ${item}`).join(' '))
    }
  }
  return out
}

function collectSectionBlocks(
  sec: Element,
  topSecType: string,
  topTitle: string,
  parentPath: string[],
  out: ParsedBlock[],
): void {
  const secType = (sec.getAttribute('sec-type') ?? '').trim().toLowerCase()
  const title = normText(firstDirectChild(sec, 'title')) || secType || 'Untitled'
  const headingPath = [...parentPath, title]
  const paragraphs = extractDirectParagraphs(sec)

  if (paragraphs.length > 0) {
    out.push({
      topSecType: topSecType || secType,
      topTitle: topTitle || title,
      secType,
      headingPath,
      paragraphs,
    })
  }
  for (const sub of directChildren(sec, 'sec')) {
    collectSectionBlocks(sub, topSecType || secType, topTitle || title, headingPath, out)
  }
}

function matchesSectionTarget(secType: string, title: string, target: FulltextSection): boolean {
  if (target === 'all') return true
  switch (target) {
    case 'abstract':
      return secType === 'abstract' || /\babstract\b/i.test(title)
    case 'introduction':
      return /intro|background/i.test(secType) || /\b(introduction|background)\b/i.test(title)
    case 'methods':
      return (
        /method|material/i.test(secType) ||
        /\b(methods?|materials?|experimental|methodology|procedures?|study design)\b/i.test(title)
      )
    case 'results':
      return /result/i.test(secType) || /\b(results?|findings?)\b/i.test(title)
    case 'discussion':
      return /discussion/i.test(secType) || /\bdiscussion\b/i.test(title)
    case 'conclusion':
      return /conclu/i.test(secType) || /\b(conclusions?|summary)\b/i.test(title)
  }
}

function blockMatchesSection(block: ParsedBlock, target: FulltextSection): boolean {
  if (target === 'all') return true
  if (matchesSectionTarget(block.topSecType, block.topTitle, target)) return true
  const leafTitle = block.headingPath[block.headingPath.length - 1] ?? ''
  return matchesSectionTarget(block.secType, leafTitle, target)
}

function findArticleId(root: Document | Element, pubIdType: string): string | undefined {
  for (const node of Array.from(root.getElementsByTagName('article-id'))) {
    if ((node.getAttribute('pub-id-type') ?? '').toLowerCase() === pubIdType) {
      const value = normText(node)
      if (value) return value
    }
  }
  return undefined
}

function findPubYear(root: Document | Element): string {
  for (const pubDate of Array.from(root.getElementsByTagName('pub-date'))) {
    const year = normText(pubDate.getElementsByTagName('year')[0])
    if (year) return year
  }
  return ''
}

/** 解析 JATS XML 并按 section / keywords 提取正文 */
export function parseJatsFulltext(
  xml: string,
  pmcid: string,
  options: Pick<EuropePmcFulltextOptions, 'section' | 'keywords'> = {},
): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error(`Invalid JATS XML returned for ${pmcid}`)
  }

  const front = doc.getElementsByTagName('front')[0] ?? doc
  // DOMParser 已解码 XML 实体并剥离标签，不能再跑 strip-HTML 的 cleanTitle，否则会误删标题里的 `< ... >`
  const title =
    normText(front.getElementsByTagName('article-title')[0])
      .replace(/\s*\.\s*$/, '')
      .trim() || pmcid
  const journal = normText(front.getElementsByTagName('journal-title')[0])
  const year = findPubYear(front)
  const pmid = findArticleId(front, 'pmid')
  const doi = findArticleId(front, 'doi')

  const blocks: ParsedBlock[] = []

  // Abstract（位于 <front>）
  const abstractEl = front.getElementsByTagName('abstract')[0]
  if (abstractEl) {
    const direct = extractDirectParagraphs(abstractEl)
    if (direct.length) {
      blocks.push({
        topSecType: 'abstract',
        topTitle: 'Abstract',
        secType: 'abstract',
        headingPath: ['Abstract'],
        paragraphs: direct,
      })
    }
    for (const sub of directChildren(abstractEl, 'sec')) {
      collectSectionBlocks(sub, 'abstract', 'Abstract', ['Abstract'], blocks)
    }
  }

  // Body（明确跳过 <back> 参考文献/致谢）
  const bodyEl = doc.getElementsByTagName('body')[0]
  if (bodyEl) {
    const bare = extractDirectParagraphs(bodyEl)
    if (bare.length) {
      blocks.push({
        topSecType: '',
        topTitle: 'Body',
        secType: '',
        headingPath: ['Body'],
        paragraphs: bare,
      })
    }
    for (const sec of directChildren(bodyEl, 'sec')) {
      const secType = (sec.getAttribute('sec-type') ?? '').trim().toLowerCase()
      const secTitle = normText(firstDirectChild(sec, 'title')) || secType || 'Untitled'
      collectSectionBlocks(sec, secType, secTitle, [], blocks)
    }
  }

  const availableSections = [...new Set(blocks.map((b) => b.topTitle))]
  const section: FulltextSection = options.section ?? 'all'
  const keywords = (options.keywords ?? []).map((k) => k.trim()).filter(Boolean)
  const loweredKeywords = keywords.map((k) => k.toLowerCase())

  const headerLines = [
    `title: ${title}`,
    `source: ${[journal, year].filter(Boolean).join(' ')}${journal || year ? ' | ' : ''}PMCID ${pmcid}${pmid ? ` | PMID ${pmid}` : ''}${doi ? ` | doi:${doi}` : ''} | https://europepmc.org/articles/${pmcid}`,
    `paper_ids: ${formatPaperIds({ pmid, pmcid, doi })}`,
  ]
  if (availableSections.length) {
    headerLines.push(`available_sections: ${availableSections.join(' | ')}`)
  }

  if (blocks.length === 0) {
    return [...headerLines, '', 'No readable abstract or body paragraphs found in full-text XML.'].join(
      '\n',
    )
  }

  const sectionBlocks = blocks.filter((b) => blockMatchesSection(b, section))
  if (sectionBlocks.length === 0) {
    return [
      ...headerLines,
      '',
      `No section matched "${section}". Check available_sections above or retry with section="all" or keywords.`,
    ].join('\n')
  }

  const filteredBlocks =
    loweredKeywords.length === 0
      ? sectionBlocks
      : sectionBlocks
          .map((block) => ({
            ...block,
            paragraphs: block.paragraphs.filter((p) => {
              const lower = p.toLowerCase()
              return loweredKeywords.some((kw) => lower.includes(kw))
            }),
          }))
          .filter((b) => b.paragraphs.length > 0)

  if (filteredBlocks.length === 0) {
    return [
      ...headerLines,
      '',
      `No paragraphs matched keywords [${keywords.join(', ')}] in section "${section}". Try broader keywords or section="all".`,
    ].join('\n')
  }

  const bodyChunks: string[] = []
  let usedChars = 0
  let totalParagraphs = 0
  let shownParagraphs = 0
  let truncated = false

  for (const b of filteredBlocks) totalParagraphs += b.paragraphs.length

  for (const block of filteredBlocks) {
    const heading = `## ${block.headingPath.join(' > ')}`
    let headingAdded = false
    for (const para of block.paragraphs) {
      const piece = headingAdded ? `\n${para}` : `${bodyChunks.length ? '\n\n' : ''}${heading}\n${para}`
      if (usedChars + piece.length > FULLTEXT_BODY_BUDGET) {
        if (shownParagraphs === 0) {
          const budget = Math.max(200, FULLTEXT_BODY_BUDGET - heading.length - 4)
          bodyChunks.push(`${heading}\n${para.slice(0, budget)}…`)
          shownParagraphs++
        }
        truncated = true
        break
      }
      bodyChunks.push(piece)
      usedChars += piece.length
      headingAdded = true
      shownParagraphs++
    }
    if (truncated) break
  }

  const out = [...headerLines, `matched_paragraphs: ${shownParagraphs}/${totalParagraphs}`, '', bodyChunks.join('')]
  if (truncated) {
    out.push(
      '',
      `note: output capped to stay within the evidence limit (omitted ${totalParagraphs - shownParagraphs} paragraphs); narrow with section or keywords to inspect specific passages.`,
    )
  }
  return out.join('\n')
}

/** 读取 Europe PMC 开放获取文章的 JATS 全文 XML（同会话按 PMCID 缓存，换 section/keywords 免重复拉取） */
export async function europepmcFulltext(
  rawPmcid: string,
  options: EuropePmcFulltextOptions = {},
): Promise<string> {
  const pmcid = normalizePmcid(rawPmcid)
  let xml = fulltextXmlCache.get(pmcid)
  if (xml === undefined) {
    const url = `${EPMC_REST_BASE}/${pmcid}/fullTextXML`
    try {
      xml = await fetchWithRetry((signal) => getText(url, { signal }), {
        signal: options.signal,
        attemptTimeoutMs: options.attemptTimeoutMs ?? 40000,
        maxAttempts: 2,
        retryDelayMs: options.retryDelayMs ?? 1500,
      })
    } catch (error) {
      const message = errorText(error)
      if (/HTTP 404|Not found in database/i.test(message)) {
        throw new Error(
          `Full-text XML is not available for ${pmcid} (not open access or not in the Europe PMC OA XML subset).`,
        )
      }
      throw error
    }
  }
  const parsed = parseJatsFulltext(xml, pmcid, options)
  if (fulltextXmlCache.has(pmcid)) {
    fulltextXmlCache.delete(pmcid)
  } else if (fulltextXmlCache.size >= MAX_CACHED_FULLTEXTS) {
    const oldest = fulltextXmlCache.keys().next().value
    if (oldest) fulltextXmlCache.delete(oldest)
  }
  fulltextXmlCache.set(pmcid, xml)
  return parsed
}
