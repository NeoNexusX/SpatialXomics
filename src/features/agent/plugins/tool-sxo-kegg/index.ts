/** SXO KEGG snapshot tools. These are independent of the live official tool-kegg client. */
import type { Context } from '@deepseek-ai/cordis'
import {
  defineTool, excerpt, pngToolImage, TOOL_RESULT_CHARS_EVIDENCE,
  renderBatch, EVIDENCE_BATCH_BUDGET,
} from '../tools'
import { massShifts, neutralMassRange, PathwayMemberIndex, rankMassHits } from '../tool-kegg'
import { getAnnotationRows, type TurnPage } from '../../bridge/analysisContext'
import { rankWindowMeta } from '../../bridge/analysisTypes'
import {
  mapBounded, normalizeEntryId, SxoKeggClient, sourceLink,
  type BriteNode, type SxoCollection, type SxoCompound, type SxoEntry, type SxoMatch, type SxoPathway,
} from './client'
import { errorText } from '@/shared/utils/errorText'

export { refdbUrl, refdbXml } from './refdb'

const collection = { type: 'string', required: true, enum: ['compounds', 'reactions', 'pathways', 'brite'] } as const
const id = { type: 'string', required: true, description: 'One entry id, e.g. C00031, R00001, map00010 or br08001.' } as const
const resultWindow = {
  offset: { type: 'integer', description: 'Zero-based result position (default 0).' },
  limit: { type: 'integer', description: 'Page size (default 50, max 200).' },
} as const

function pageWindow(offset = 0, limit = 50): { offset: number; limit: number } {
  return { offset: Math.max(0, offset), limit: Math.min(200, Math.max(1, limit)) }
}

function pageResult(data: Awaited<ReturnType<SxoKeggClient['search']>>, query?: string, match?: SxoMatch): string {
  const nextOffset = data.entries.length === data.limit && data.limit > 0 ? data.offset + data.entries.length : undefined
  return JSON.stringify({
    query, match, offset: data.offset, limit: data.limit,
    returned: data.entries.length,
    ...(nextOffset !== undefined ? { nextOffset, hasMore: true } : { hasMore: false }),
    entries: data.entries,
    note: 'This snapshot API has no total count; hasMore means the page was full, not that another entry is guaranteed.',
  }, null, 2)
}

function refLines(refs: { id: string; name: string }[], collection: SxoCollection): string[] {
  return refs.map((ref) => `- ${ref.name} (${ref.id}) | ${sourceLink(collection, ref.id)}`)
}

const entryCollections = { compound: 'compounds', pathway: 'pathways', reaction: 'reactions', brite: 'brite' } as const

function formatSxoEntry(entry: SxoEntry): string {
  const lines = [`entry: ${entry.id}`, `refdb: ${sourceLink(entryCollections[entry.database], entry.id)}`]
  if (entry.database === 'brite') {
    lines.push(`name: ${entry.name}`, `title: ${entry.title}`, `category: ${entry.category}`, `node_count: ${entry.node_count}`)
    return lines.join('\n')
  }
  lines.push(`names: ${'names' in entry ? entry.names.join('; ') || entry.name || '(none)' : entry.name}`)
  if (entry.database === 'compound') {
    if (entry.formula) lines.push(`formula: ${entry.formula}`)
    if (entry.exact_mass !== null) lines.push(`exact_mass: ${entry.exact_mass}`)
    if (entry.mol_weight !== null) lines.push(`mol_weight: ${entry.mol_weight}`)
    if (entry.comment) lines.push(`comment: ${excerpt(entry.comment, 800)}`)
    if (entry.pathways.length) lines.push('pathways:', ...refLines(entry.pathways, 'pathways'))
    if (entry.reactions.length) lines.push(`reactions: ${entry.reactions.join(', ')}`)
    if (entry.brite.length) lines.push('brite:', ...entry.brite.map((item) => `- ${item.id} ${item.name}: ${item.path.join(' > ')}`))
  } else if (entry.database === 'pathway') {
    if (entry.class) lines.push(`class: ${entry.class}`)
    if (entry.description) lines.push(`description: ${excerpt(entry.description, 1000)}`)
    if (entry.image) lines.push(`image: ${JSON.stringify(entry.image)}`)
    if (entry.compounds.length) lines.push(`compounds (${entry.compounds.length}):`, ...refLines(entry.compounds, 'compounds'))
    if (entry.reactions.length) lines.push(`reactions: ${entry.reactions.join(', ')}`)
  } else {
    for (const key of ['definition', 'equation', 'remark', 'comment'] as const) {
      if (entry[key]) lines.push(`${key}: ${entry[key]}`)
    }
    if (entry.compounds.length) lines.push('compounds:', ...refLines(entry.compounds, 'compounds'))
    if (entry.pathways.length) lines.push('pathways:', ...refLines(entry.pathways, 'pathways'))
  }
  return lines.join('\n')
}

// page = 工具的 offset/limit（输入分页）。不传下去的话 schema 里声明的分页就是摆设：
// limit=8 仍只出 5 条，模型按脚注带 offset 续取又会拿到同一批。
async function batchEntries(
  ids: string[],
  collection: SxoCollection,
  signal: AbortSignal,
  page: { offset?: number; limit?: number } = {},
): Promise<string> {
  if (!ids.length) throw new Error('Provide "ids"')
  const client = new SxoKeggClient(signal)
  const text = await renderBatch(ids, (id) => id, async (value) => {
    const entry = await client.entry(collection, value, true)
    return entry ? formatSxoEntry(entry) : `No ${collection} entry ${normalizeEntryId(value, collection)} exists in this SXO RefDB snapshot. This is a snapshot lookup miss, not biological absence.`
  }, { ...page, ...EVIDENCE_BATCH_BUDGET, signal })
  return `${text}\n${await client.source()}`
}

export async function sxoKeggMassSearch(
  mz: number, adduct: string, ppm: number, offset: number, limit: number, signal?: AbortSignal,
): Promise<string> {
  const query = { mz, adduct, ppm }
  const { neutralMass, lo, hi } = neutralMassRange(query)
  const client = new SxoKeggClient(signal)
  const hits: { id: string; exactMass: number }[] = []
  let queryOffset = 0
  let complete = false
  const queryLimit = 200
  const maxScanned = 2000
  while (queryOffset < maxScanned) {
    const data = await client.search('compounds', `${lo.toFixed(6)}-${hi.toFixed(6)}`, 'exact_mass', queryOffset, queryLimit)
    for (const entry of data.entries) {
      if (typeof entry.exact_mass === 'number') hits.push({ id: entry.id, exactMass: entry.exact_mass })
    }
    queryOffset += data.entries.length
    if (data.entries.length < data.limit) { complete = true; break }
  }
  const matches = rankMassHits(hits, query, neutralMass)
  const selected = matches.slice(offset, offset + limit)
  return JSON.stringify({
    queryMz: mz, adduct, ppm, neutralMass, exactMassRange: [lo, hi],
    window: rankWindowMeta(matches.length, offset, limit, selected.length),
    scanned: queryOffset, complete, matches: selected,
    note: complete ? 'Candidates only, not identity confirmation.' : `Search stopped at ${maxScanned} snapshot entries; this result is incomplete. Narrow the mass range before reporting a total.`,
  }, null, 2) + `\n${await client.source()}`
}

interface BriteSummary { nodeCount: number; entryCount: number; entries: Record<string, number>; preview: BriteNode[]; truncated: boolean }
export function summarizeBrite(root: BriteNode): BriteSummary {
  const entries: Record<string, number> = {}
  let nodeCount = 0
  let entryCount = 0
  let remaining = 180
  function visit(node: BriteNode, depth: number): BriteNode {
    nodeCount++
    if (node.entry_id) { entryCount++; entries[node.entry_type ?? 'unknown'] = (entries[node.entry_type ?? 'unknown'] ?? 0) + 1 }
    if (remaining-- <= 0) return { name: '[truncated]' }
    const children = node.children?.map((child) => visit(child, depth + 1)).filter((child) => child.name !== '[truncated]')
    return { name: node.name, ...(node.entry_id ? { entry_id: node.entry_id, entry_type: node.entry_type } : {}), ...(children?.length ? { children } : {}) }
  }
  const tree = visit(root, 0)
  return { nodeCount, entryCount, entries, preview: [tree], truncated: remaining < 0 }
}

/** One bounded continuation; never pretend a page's counts cover an unscanned pathway. */
export async function sxoKeggPathwayAnnotations(pathwayId: string, signal: AbortSignal, memberOffset = 0, turn?: TurnPage): Promise<string> {
  const map = normalizeEntryId(pathwayId, 'pathways')
  if (!Number.isInteger(memberOffset) || memberOffset < 0) throw new Error('memberOffset must be a non-negative integer')
  const rows = getAnnotationRows(turn)
  if (!rows?.length) throw new Error('Annotation data is unavailable; load annotations before scanning a pathway')
  const client = new SxoKeggClient(signal)
  const pathway = await client.entry<SxoPathway>('pathways', map)
  const members = pathway!.compounds.map((entry) => entry.id).sort()
  if (memberOffset > members.length) throw new Error(`memberOffset ${memberOffset} exceeds ${members.length} members`)
  const deadline = Date.now() + 145_000
  const pageSize = 100
  const selected = members.slice(memberOffset, memberOffset + pageSize)
  const index = new PathwayMemberIndex()
  const missing: string[] = []
  const failed: { id: string; error: string }[] = []
  let scanned = 0
  await mapBounded(selected, async (id) => {
    if (scanned > 0 && Date.now() > deadline) return
    try {
      const entry = await client.entry<SxoCompound>('compounds', id, true)
      if (entry) index.add(entry)
      else missing.push(id)
    } catch (error) {
      signal.throwIfAborted()
      failed.push({ id, error: errorText(error) })
    }
    scanned++
  }, signal)
  // Formula-only candidates stay in the total even when another row confirms the same
  // compound by id/name. This avoids hiding isomer ambiguity.
  const { matches, confirmed, formulaOnly } = index.matchRows(rows)
  const nextOffset = memberOffset + scanned
  const more = nextOffset < members.length
  const paged = more || memberOffset > 0
  const unresolved = missing.length + failed.length > 0
  const notes = [
    'This SXO snapshot does not expose KEGG DBLINKS/HMDB cross-references; matching uses KEGG ids, exact names and formulas. Formula-only matches are ambiguous isomer candidates. Descriptive co-membership, not enrichment, activity or biological absence.',
  ]
  if (paged) notes.push(`PARTIAL SCAN: counts cover memberWindow only and are lower bounds. ${more ? 'Continue with memberOffset=nextMemberOffset' : 'This is the last page'}; union member ids across pages before reporting a total.`)
  if (unresolved) notes.push('Members in missingMemberIds/failedMembers were not matched, so counts are lower bounds.')
  return JSON.stringify({
    pathway: { id: map, name: pathway!.name, refdb: sourceLink('pathways', map) },
    memberCount: members.length, memberWindow: { from: memberOffset, scanned },
    resolvedMemberCount: index.keggIds.size, missingMemberIds: missing.sort(), failedMembers: failed,
    annotationRowsScanned: rows.length, matchedRowCount: matches.length,
    matchedMoleculeCount: confirmed.size, formulaOnlyCandidateCount: formulaOnly.size,
    scanComplete: !paged && !unresolved, nextMemberOffset: more ? nextOffset : null, matches,
    note: notes.join(' '),
  }, null, 2) + `\n${await client.source()}`
}

export const name = 'sxo-kegg'
export const inject = ['tools']

export function apply(ctx: Context) {
  ctx.tools.register(defineTool({
    name: 'sxo_kegg_search', category: 'biology', timeoutMs: 60_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
    description: 'DEFAULT KEGG SEARCH: use the SXO RefDB snapshot before live official KEGG. Search compounds, reactions, pathways or brite. Default keyword terms separated by whitespace become + AND terms; quote a phrase to keep it intact. match=formula means component-wise partial formula matching, exact_mass/mol_weight accept a decimal or a-b inclusive range, and nop keeps the whole string. Results are JSON-derived with id, name and available masses/formula. No total count exists; use nextOffset when present. A miss is only absence from this snapshot. Fall back to kegg_find only when this snapshot misses, is unavailable, or current official data is specifically required. Verify identity with sxo_kegg_compound.',
    parameters: {
      collection, query: { type: 'string', description: 'Optional ID/name keywords; omit to list this collection.' },
      match: { type: 'string', enum: ['formula', 'exact_mass', 'mol_weight', 'nop'], description: 'Compound match mode; nop is whole-string keyword matching.' },
      ...resultWindow,
    },
    async execute(args, exec) {
      const page = pageWindow(args.offset, args.limit)
      const client = new SxoKeggClient(exec.signal)
      return pageResult(await client.search(args.collection, args.query, args.match, page.offset, page.limit), args.query, args.match) + `\n${await client.source()}`
    },
  }))

  for (const [tool, collection] of [['sxo_kegg_compound', 'compounds'], ['sxo_kegg_reaction', 'reactions']] as const) {
    ctx.tools.register(defineTool({
      name: tool, category: 'biology', timeoutMs: 60_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
      description: `DEFAULT ${collection} DETAIL SOURCE: use the SXO RefDB KEGG snapshot before live official KEGG. JSON-derived names, annotations and associations; each id is fetched individually (no official 10-id get batching). Supports prefix forms where appropriate. ${collection === 'compounds' ? 'Includes formula, exact/molecular mass, comments, pathway/reaction links and BRITE paths; no DBLINKS/HMDB cross-reference field is available.' : 'Includes names, definition, equation, remark, comment and linked compounds/pathways.'} Batch with ids (at most 25); a missing item does not discard other results. Fall back to the corresponding live official tool only on a snapshot miss/unavailability or when current official data is specifically required.`,
      parameters: { ids: { type: 'array', required: true, items: { type: 'string' }, maxItems: 25, description: '1–25 entry ids, fetched individually.' }, offset: { type: 'integer', description: 'Input start (default 0).' }, limit: { type: 'integer', description: 'Input page size (default 5, max 8).' } },
      execute: (args, exec) => batchEntries(args.ids, collection, exec.signal, args),
    }))
  }

  ctx.tools.register(defineTool({
    name: 'sxo_kegg_pathway', category: 'biology', timeoutMs: 60_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
    description: 'DEFAULT PATHWAY SOURCE: use the SXO RefDB KEGG snapshot before live official KEGG. Each map id is a separate request; only map##### is supported, not organism-specific hsa#####. Returns class, description, member compounds and reactions. Add withImage=true for exactly one id to attach the stored pathway PNG. The diagram is not quantitative evidence. Use kegg_pathway only after a snapshot miss/unavailability or when current official data is specifically required.',
    parameters: { ids: { type: 'array', required: true, items: { type: 'string' }, maxItems: 25, description: '1–25 reference map ids.' }, offset: { type: 'integer', description: 'Input start (default 0).' }, limit: { type: 'integer', description: 'Input page size (default 5, max 8).' }, withImage: { type: 'boolean', description: 'Attach one map PNG; requires exactly one id and no input pagination.' } },
    async execute(args, exec) {
      if (args.withImage && (args.ids.length !== 1 || args.offset !== undefined || args.limit !== undefined)) throw new Error('withImage requires exactly one id without offset/limit')
      const text = await batchEntries(args.ids, 'pathways', exec.signal, args)
      if (!args.withImage) return text
      const map = normalizeEntryId(args.ids[0]!, 'pathways')
      const bytes = await new SxoKeggClient(exec.signal).pathwayImage(map)
      return { text, images: [pngToolImage(bytes, `SXO RefDB KEGG pathway ${map}`)] }
    },
    output: { render: (_args, value) => typeof value === 'string' ? value : value.text, images: (_args, value) => typeof value === 'string' ? undefined : value.images },
  }))

  ctx.tools.register(defineTool({
    name: 'sxo_kegg_tree', category: 'biology', timeoutMs: 60_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
    description: 'Read one BRITE hierarchy from the SXO RefDB KEGG snapshot using its metadata endpoint and /tree endpoint. Always returns br##### metadata plus a bounded tree preview, node/entry counts and entry types. A truncated preview is not the complete tree. Leaf entry_type may be drug, enzyme or another unsupported detail collection; do not fetch those as compounds.',
    parameters: { entryId: { ...id, description: 'One BRITE hierarchy id, e.g. br08001 or br:br08001.' } },
    async execute(args, exec) {
      const client = new SxoKeggClient(exec.signal)
      const entry = await client.entry('brite', args.entryId)
      const text = formatSxoEntry(entry!)
      return `${text}\ntree: ${JSON.stringify(summarizeBrite(await client.briteTree(entry!.id)), null, 2)}\n${await client.source()}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'sxo_kegg_link', category: 'biology', timeoutMs: 60_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
    description: 'Read links for ONE entry in the SXO RefDB KEGG snapshot. Collections are compounds, reactions, pathways and brite; compound↔pathway, compound↔reaction, reaction↔pathway and compound↔brite relationships are stored. Some combinations have no source data and may be empty or unavailable; no species databases, modules or glycans. Returns source/target JSON-derived pairs, not official TXT.',
    parameters: { collection, entryId: { ...id }, target: collection },
    async execute(args, exec) {
      const client = new SxoKeggClient(exec.signal)
      const entry = normalizeEntryId(args.entryId, args.collection)
      const links = await client.links(args.collection, entry, args.target)
      return JSON.stringify({ collection: args.collection, entry, target: args.target, count: links.length, links }, null, 2) + `\n${await client.source()}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'sxo_kegg_mass_search', category: 'biology', timeoutMs: 60_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
    description: 'DEFAULT MASS CANDIDATE SEARCH: use the SXO RefDB KEGG snapshot before live kegg_mass_search. Input one observed m/z and explicit adduct; converts to a neutral exact-mass range using observed-m/z ppm tolerance, retrieves exact_mass=a-b pages (max 2000 scanned), ranks by absolute delta ppm and returns signed errors. Candidates, not identity confirmation. If complete=false, narrow the range before claiming totals. Fall back to live kegg_mass_search only on a snapshot miss/unavailability or when current official data is specifically required. For lipid annotation use the annotation library.',
    parameters: {
      mz: { type: 'number', required: true, description: 'One observed m/z.' },
      adduct: { type: 'string', required: true, enum: Object.keys(massShifts), description: 'One adduct consistent with polarity.' },
      ppm: { type: 'integer', description: 'Tolerance in ppm (default 10, clamped 1–50).' },
      offset: { type: 'integer', description: 'Offset into ranked matches (default 0).' },
      limit: { type: 'integer', description: 'Ranked hits to return (default 10, max 25).' },
    },
    execute(args, exec) {
      const page = pageWindow(args.offset, Math.min(args.limit ?? 10, 25))
      return sxoKeggMassSearch(args.mz, args.adduct, Math.min(50, Math.max(1, args.ppm ?? 10)), page.offset, page.limit, exec.signal)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'sxo_kegg_pathway_reverse_search', category: 'biology', timeoutMs: 180_000, maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
    description: 'DEFAULT PATHWAY REVERSE SEARCH: given one SXO RefDB reference pathway, reverse-search EVERY loaded annotation row for members. This is not just pathway detail/membership lookup. Fetches its compounds and individual compound details (up to 100 members per call), then grades evidence per KEGG id: id > exact name > formula. Formula-only hits are isomer candidates. No DBLINKS/HMDB cross-references exist in this snapshot, so no HMDB-id matching is claimed. While nextMemberOffset is not null, continue with memberOffset=nextMemberOffset and union member ids across pages; counts of a page with scanComplete=false are lower bounds. A completed zero-match result is a result, not a reason to repeat with live KEGG. Descriptive co-membership, not enrichment, activity or biological absence.',
    parameters: { pathwayId: { type: 'string', required: true, description: 'Reference map id, e.g. map00010 or path:map00010.' }, memberOffset: { type: 'integer', description: 'Sorted member start (default 0); continue with the returned nextMemberOffset.' } },
    execute: (args, exec) => sxoKeggPathwayAnnotations(args.pathwayId, exec.signal, args.memberOffset ?? 0, exec.turnPage),
  }))
}
