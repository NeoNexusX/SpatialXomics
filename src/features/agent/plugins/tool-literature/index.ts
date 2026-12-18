/**
 * 文献检索与全文读取工具集：PubMed / Europe PMC（全部只读、CORS 友好）。
 *
 * 按需选用，不固定先后顺序，也可两库并用：
 * - pubmed_search：PubMed E-utilities（esearch + esummary + efetch），擅长 MeSH 与字段标签精确检索同行评审期刊。
 * - europepmc_search：Europe PMC REST（resultType=core），含预印本、开放获取全文标记与被引次数，支持按时间/被引排序与游标翻页。
 * - europepmc_fulltext：按开放获取 PMCID 读取 JATS 全文 XML，可按章节或关键词提取相关段落。
 *
 * 结果不足或报错时换另一个文献库，或配合 web_search / exa_web_search（须声明为网页摘录）。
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
        'Search PubMed for peer-reviewed biomedical journal literature supporting or challenging a ' +
        'specific claim. Choose freely between pubmed_search and europepmc_search by need (either ' +
        'can be used first, or both together with excludeIds): PubMed excels at precise peer-reviewed ' +
        'journal queries using MeSH ([MeSH Terms]), field tags ([tiab], [au], [ta]), and publication ' +
        'type filtering (pubType); use europepmc_search when you want preprints, citation counts, ' +
        'citation-sorted results, open-access filtering, or cursor pagination. Returns total_hits, ' +
        'authors (first 3 + et al.), journal, date, publication types, keywords, PMID/PMCID/DOI, ' +
        'stable paper_ids, a full-text hint when a PMCID is present (readable via europepmc_fulltext ' +
        'if open access), and full abstracts up to 2000 characters (structured abstracts keep section ' +
        'labels). If the abstract fetch fails you get metadata only — state so and do not infer ' +
        'conclusions from titles. When results are thin, off-topic, or errored, reformulate, broaden ' +
        'or narrow terms/filters, switch to europepmc_search, or use web search (web_search or ' +
        'exa_web_search, labeling findings as web-source) until evidence is sufficient or absence is ' +
        'reasonably confirmed; repeating the exact same query is pointless. Zero hits or tool errors ' +
        'do not mean a claim is false (only no match in searched sources or a coverage gap). Verify ' +
        'the abstract supports every cited claim. English queries work best.',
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
        'Search Europe PMC, a PubMed superset that includes preprints, open-access full-text flags, ' +
        'and citation counts. Choose freely between europepmc_search and pubmed_search by need ' +
        '(either can be used first, or both together with excludeIds): Europe PMC excels when you ' +
        'need preprints, open-access full text (follow up with europepmc_fulltext), citation counts, ' +
        'sorting by citations or newest date, or cursor pagination; use pubmed_search for precise ' +
        'MeSH/field-tag peer-reviewed journal searches. Do not carry PubMed field syntax over: ' +
        'Europe PMC does not understand [tiab] or [MeSH Terms] and silently treats them as noise ' +
        'words instead of erroring, collapsing results. Use concise plain keywords (3–6 core terms) ' +
        'or Europe PMC fields such as TITLE_ABS: rather than long natural-language sentences (which ' +
        'scan full text and run slowly). Returns total_hits, next_cursor for pagination, authors ' +
        '(first 3 + et al.), first publication date, publication types, citation count, top keywords, ' +
        'identifiers (PMID/PMCID/DOI), paper_ids, full-text availability, and full abstracts up to ' +
        '2000 characters. Preprints are explicitly marked as not peer-reviewed — always state that ' +
        'when citing one. When results are thin, off-topic, or errored, reformulate, broaden or ' +
        'narrow terms/filters, switch to pubmed_search, or use web search (web_search or ' +
        'exa_web_search, labeling findings as web-source) until evidence is sufficient or absence is ' +
        'reasonably confirmed; repeating the exact same query is pointless. Zero hits or tool errors ' +
        'do not mean a claim is false. Verify the abstract (or full text) supports every cited claim.',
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
