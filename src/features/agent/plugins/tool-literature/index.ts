/**
 * 文献检索与全文读取工具集：PubMed / Europe PMC（全部只读、CORS 友好）。
 *
 * 常规同行评审文献检索默认先用 PubMed；需要预印本、开放获取全文、引用排序或游标翻页时可直接选 Europe PMC。
 * - pubmed_search：PubMed E-utilities（esearch + esummary + efetch），擅长 MeSH 与字段标签精确检索同行评审期刊。
 * - europepmc_search：Europe PMC REST（resultType=core），含预印本、开放获取全文标记与被引次数，支持按时间/被引排序与游标翻页。
 * - europepmc_fulltext：按开放获取 PMCID 读取 JATS 全文 XML，可按章节或关键词提取相关段落。
 *
 * PubMed 无结果、报错或摘要不足时尝试 Europe PMC；需要其他来源时沿用 web_search / exa_web_search 回退（须声明为网页摘录）。
 * 两个工具的摘要上限均放宽至 2000 字符；所有工具均受 TOOL_RESULT_CHARS_EVIDENCE（48000）约束。
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, TOOL_RESULT_CHARS_EVIDENCE } from '../tools'
import { europepmcSearch, type EuropePmcSearchOptions } from './europepmc'
import { europepmcFulltext, FULLTEXT_SECTIONS, type EuropePmcFulltextOptions } from './fulltext'
import { PUBMED_PUB_TYPES, pubmedSearch, type PubmedSearchOptions } from './pubmed'

export { europepmcSearch, buildEuropePmcQuery } from './europepmc'
export type { EuropePmcSearchOptions, EuropePmcSort, EuropePmcSource } from './europepmc'
export { europepmcFulltext, normalizePmcid, parseJatsFulltext, FULLTEXT_SECTIONS } from './fulltext'
export type { EuropePmcFulltextOptions, FulltextSection } from './fulltext'
export { pubmedSearch, PUBMED_PUB_TYPES } from './pubmed'
export type { PubmedSearchOptions, PubmedPubType, PubmedSort } from './pubmed'
export { MAX_ABSTRACT_CHARS } from './shared'

const PUBMED_PUB_TYPE_ENUM = Object.keys(PUBMED_PUB_TYPES) as Array<keyof typeof PUBMED_PUB_TYPES>

export const name = 'tool-literature'
export const inject = ['tools']

export function apply(ctx: Context) {
  ctx.tools.register(
    defineTool({
      name: 'pubmed_search',
      timeoutMs: 60000,
      category: 'literature',
      description:
        'Search PubMed first for routine peer-reviewed biomedical literature supporting or challenging a ' +
        'specific claim. For usual journal-evidence requests, start here; its MeSH ([MeSH Terms]), field ' +
        'tags ([tiab], [au], [ta]), and publication-type filters make precise peer-reviewed searches a good ' +
        'default. Use europepmc_search directly when the request specifically needs preprints, citation ' +
        'counts/sorting, open-access filtering or cursor pagination. If PubMed errors, returns no useful hits, ' +
        'or its abstracts do not contain the needed evidence, try europepmc_search; use both when broader ' +
        'coverage matters. Results include total_hits, authors (first 3 + et al.), journal, date, publication ' +
        'types, keywords, PMID/PMCID/DOI, stable paper_ids, a full-text hint when a PMCID is present ' +
        '(readable via europepmc_fulltext if open access), and full abstracts up to 2000 characters ' +
        '(structured abstracts keep section labels). If the abstract fetch fails you get metadata only — ' +
        'state so and do not infer conclusions from titles. When both literature databases are insufficient, ' +
        'reformulate or use web search (web_search or exa_web_search, labeling findings as web-source) until ' +
        'evidence is sufficient or absence is reasonably confirmed; repeating the exact same query is ' +
        'pointless. Zero hits or tool errors do not mean a claim is false. Verify the abstract supports every ' +
        'cited claim. English queries work best.',
      parameters: {
        query: {
          type: 'string',
          required: true,
          description:
            'PubMed search expression built from the claim being checked (supports MeSH [MeSH Terms] and field tags such as [tiab]); English works best; must be non-empty.',
        },
        maxResults: {
          type: 'integer',
          description: 'Max non-excluded papers returned, default 5, clamped 1–10.',
        },
        sort: {
          type: 'string',
          enum: ['relevance', 'date'],
          description: 'Result ordering: relevance (default) or date (newest publication date first).',
        },
        fromYear: {
          type: 'integer',
          description: 'Optional lower publication year bound (inclusive, e.g. 2020).',
        },
        toYear: {
          type: 'integer',
          description: 'Optional upper publication year bound (inclusive, e.g. 2026).',
        },
        pubType: {
          type: 'string',
          enum: PUBMED_PUB_TYPE_ENUM,
          description:
            'Optional PubMed publication type filter (applied as [pt]). For uncommon types, write "<Type>"[pt] directly in query.',
        },
        excludeIds: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional PMID, PMCID, DOI, or Provider:SOURCE:ID identifiers already seen (e.g. from prior searches or europepmc_search) to exclude.',
        },
      },
      maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
      async execute(args, exec) {
        const options: PubmedSearchOptions = {
          maxResults: args.maxResults ?? 5,
          signal: exec.signal,
          excludeIds: args.excludeIds ?? [],
          sort: args.sort,
          fromYear: args.fromYear,
          toYear: args.toYear,
          pubType: args.pubType,
        }
        return pubmedSearch(args.query!, options)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'europepmc_search',
      timeoutMs: 60000,
      category: 'literature',
      description:
        'Search Europe PMC when the request needs preprints, open-access full-text availability, citation ' +
        'counts/sorting, cursor pagination, or when PubMed errors, returns no useful hits, or its abstracts ' +
        'lack needed evidence. For ordinary peer-reviewed journal evidence, start with pubmed_search; choose ' +
        'freely between databases only when a source-specific need justifies it, and use both when broader ' +
        'coverage matters. Europe PMC includes preprints, which must be identified as not peer-reviewed. Do not ' +
        'carry PubMed field syntax over: Europe PMC does not understand [tiab] or [MeSH Terms] and silently ' +
        'treats them as noise words instead of erroring, collapsing results. Use concise plain keywords ' +
        '(3–6 core terms) or Europe PMC fields such as TITLE_ABS: rather than long natural-language ' +
        'sentences (which scan full text and run slowly). Returns total_hits, next_cursor for pagination, ' +
        'authors (first 3 + et al.), first publication date, publication types, citation count, top keywords, ' +
        'identifiers (PMID/PMCID/DOI), paper_ids, full-text availability, and full abstracts up to 2000 ' +
        'characters. When an OA PMCID has abstract-insufficient details, follow up with europepmc_fulltext. ' +
        'When results are thin or off-topic, reformulate the query or try PubMed; use web search (web_search ' +
        'or exa_web_search, labeling findings as web-source) when the literature databases remain insufficient. ' +
        'Repeating the exact same query is pointless. Zero hits or tool errors do not mean a claim is false. ' +
        'Verify the abstract or full text supports every cited claim.',
      parameters: {
        query: {
          type: 'string',
          required: true,
          description:
            'Europe PMC search expression; use 3–6 concise keywords or Europe PMC fields (e.g. TITLE_ABS:), never PubMed [tiab]/[MeSH Terms] tags; English works best; must be non-empty.',
        },
        maxResults: {
          type: 'integer',
          description: 'Max non-excluded papers returned, default 5, clamped 1–10.',
        },
        sort: {
          type: 'string',
          enum: ['relevance', 'cited', 'date'],
          description: 'Result ordering: relevance (default), cited (most cited first), or date (newest first).',
        },
        fromYear: {
          type: 'integer',
          description: 'Optional lower publication year bound (inclusive, e.g. 2020).',
        },
        toYear: {
          type: 'integer',
          description: 'Optional upper publication year bound (inclusive, e.g. 2026).',
        },
        openAccessOnly: {
          type: 'boolean',
          description: 'When true, restrict results to open-access articles (OPEN_ACCESS:y).',
        },
        source: {
          type: 'string',
          enum: ['all', 'peer_reviewed', 'preprint'],
          description:
            'Filter corpus: all (default), peer_reviewed (excludes preprints), or preprint (preprints only, not peer-reviewed).',
        },
        cursor: {
          type: 'string',
          description: 'Optional pagination cursor returned as next_cursor by a previous europepmc_search call.',
        },
        excludeIds: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional PMID, PMCID, DOI, or Provider:SOURCE:ID identifiers already seen (e.g. from pubmed_search) to exclude.',
        },
      },
      maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
      async execute(args, exec) {
        const options: EuropePmcSearchOptions = {
          maxResults: args.maxResults ?? 5,
          signal: exec.signal,
          excludeIds: args.excludeIds ?? [],
          sort: args.sort,
          fromYear: args.fromYear,
          toYear: args.toYear,
          openAccessOnly: args.openAccessOnly,
          source: args.source,
          cursor: args.cursor,
        }
        return europepmcSearch(args.query!, options)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'europepmc_fulltext',
      timeoutMs: 90000,
      category: 'literature',
      description:
        'Read the open-access full text (JATS XML) of an article from Europe PMC by PMCID. Use ' +
        'when an abstract lacks critical experimental details (e.g. tissue preparation, matrix, ' +
        'ionization mode, spatial localization, or quantitative results) and the paper has an ' +
        'open-access PMCID (check fulltext availability in europepmc_search, or try a PMCID from ' +
        'pubmed_search). Skips the reference list and raw data tables; optionally filter to one ' +
        'section (abstract, introduction, methods, results, discussion, conclusion) and/or supply ' +
        'keywords to return only matching paragraphs. Output is bounded by the evidence character ' +
        'limit; if capped, narrow with section or keywords. Returns an explicit error if the PMCID ' +
        'is not open-access in Europe PMC.',
      parameters: {
        pmcid: {
          type: 'string',
          required: true,
          description: 'Open-access PubMed Central ID (e.g. "PMC7654321").',
        },
        section: {
          type: 'string',
          enum: FULLTEXT_SECTIONS,
          description:
            'Optional section to extract: all (default), abstract, introduction, methods, results, discussion, or conclusion.',
        },
        keywords: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 10,
          description:
            'Optional case-insensitive keywords; when given, only paragraphs matching at least one keyword are returned.',
        },
      },
      maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
      async execute(args, exec) {
        const options: EuropePmcFulltextOptions = {
          section: args.section,
          keywords: args.keywords,
          signal: exec.signal,
        }
        return europepmcFulltext(args.pmcid!, options)
      },
    }),
  )
}
