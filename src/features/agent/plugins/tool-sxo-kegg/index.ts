/** SXO KEGG snapshot tools. These are independent of the live official tool-kegg client. */
import type { Context } from '@deepseek-ai/cordis'
import {
  defineTool, excerpt, isPng, pngDataUrl, pngDimensions, TOOL_RESULT_CHARS_EVIDENCE,
  renderBatch, EVIDENCE_BATCH_BUDGET,
} from '../tools'
export { refdbUrl, refdbXml } from './refdb'
import { adductShiftTable } from '@/shared/chem/adducts'
import { getAnnotationRows, type TurnPage } from '../../bridge/analysisContext'
import type { AnnotationRow } from '../../bridge/analysisTypes'
import {
  mapBounded, normalizeEntryId, SxoKeggClient, sourceLink,
  type BriteNode, type SxoCollection, type SxoCompound, type SxoEntry, type SxoMatch, type SxoPathway,
} from './client'

const massShifts = adductShiftTable([
  'M+H', 'M+Na', 'M+K', 'M+NH4', 'M+Li', 'M-H', 'M+Cl', 'M+HCOO', 'M+CH3COO', 'M-2H+Na', 'M-2H+K',
])
const collection = { type: 'string', required: true, enum: ['compounds', 'reactions', 'pathways', 'brite'] } as const
const id = { type: 'string', required: true, description: 'One entry id, e.g. C00031, R00001, map00010 or br08001.' } as const
const resultWindow = {
  offset: { type: 'integer', description: 'Zero-based result position (default 0).' },
  limit: { type: 'integer', description: 'Page size (default 50, max 200).' },
} as const

function pageWindow(offset?: number, limit?: number): { offset: number; limit: number } {
  return { offset: Math.max(0, Math.floor(offset ?? 0)), limit: Math.min(200, Math.max(1, Math.floor(limit ?? 50))) }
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

export function formatSxoEntry(entry: SxoEntry): string {
  const lines = [`entry: ${entry.id}`, `refdb: ${sourceLink(`${entry.database === 'compound' ? 'compounds' : entry.database === 'pathway' ? 'pathways' : entry.database === 'reaction' ? 'reactions' : 'brite'}`, entry.id)}`]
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
  const shift = massShifts[adduct]
  if (typeof shift !== 'number') throw new Error(`Unknown adduct "${adduct}"`)
  if (!Number.isFinite(mz) || mz <= 0 || !Number.isFinite(ppm) || ppm <= 0) throw new Error('Provide positive m/z and ppm')
  const neutralMass = mz - shift
  const tolerance = mz * ppm / 1e6
  const lo = Math.max(1e-6, neutralMass - tolerance)
  const hi = neutralMass + tolerance
  if (hi < lo) throw new Error('The selected adduct gives no positive neutral-mass range')
  const client = new SxoKeggClient(signal)
  const matches: { id: string; adduct: string; exactMass: number; deltaPpm: number }[] = []
  let queryOffset = 0
  let complete = false
  const queryLimit = 200
  const maxScanned = 2000
  while (queryOffset < maxScanned) {
    const data = await client.search('compounds', `${lo.toFixed(6)}-${hi.toFixed(6)}`, 'exact_mass', queryOffset, queryLimit)
    for (const entry of data.entries) {
      if (typeof entry.exact_mass !== 'number') continue
      const deltaPpm = (entry.exact_mass - neutralMass) / mz * 1e6
      if (Math.abs(deltaPpm) <= ppm) matches.push({ id: entry.id, adduct, exactMass: entry.exact_mass, deltaPpm })
    }
    queryOffset += data.entries.length
    if (data.entries.length < data.limit) { complete = true; break }
  }
  matches.sort((a, b) => Math.abs(a.deltaPpm) - Math.abs(b.deltaPpm) || a.id.localeCompare(b.id))
  const selected = matches.slice(offset, offset + limit)
  return JSON.stringify({
    queryMz: mz, adduct, ppm, neutralMass, exactMassRange: [lo, hi],
    window: { offset, limit, returned: selected.length, hasMore: selected.length < matches.length, ...(selected.length < matches.length ? { nextOffset: offset + selected.length } : {}) },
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

type Identity = 'id' | 'name' | 'formula'
const identityRank: Record<Identity, number> = { formula: 0, name: 1, id: 2 }
interface MemberIndex { ids: Set<string>; names: Map<string, string[]>; formulas: Map<string, string[]> }
function addIndex(map: Map<string, string[]>, key: string, id: string): void {
  if (!key) return
  const ids = map.get(key) ?? []
  if (!ids.includes(id)) ids.push(id)
  map.set(key, ids)
}
function indexMember(entry: SxoCompound, index: MemberIndex): void {
  index.ids.add(entry.id)
  for (const name of entry.names) addIndex(index.names, name.trim().toLocaleLowerCase(), entry.id)
  addIndex(index.formulas, entry.formula.replace(/\s+/g, ''), entry.id)
}
function matchAnnotation(row: AnnotationRow, index: MemberIndex) {
  const evidence = new Map<string, Identity>()
  const types = new Set<string>()
  const names = new Set<string>()
  const add = (ids: string[] | undefined, type: string, identity: Identity) => {
    if (!ids?.length) return
    types.add(type)
    for (const id of ids) {
      const previous = evidence.get(id)
      if (previous === undefined || identityRank[identity] > identityRank[previous]) evidence.set(id, identity)
    }
  }
  for (const candidate of row.candidates) {
    const id = candidate.id.trim().replace(/^cpd:/i, '').toUpperCase()
    if (index.ids.has(id)) { add([id], 'kegg-id', 'id'); names.add(candidate.name) }
    const hits = index.names.get(candidate.name.trim().toLocaleLowerCase())
    if (hits) { add(hits, 'exact-name', 'name'); names.add(candidate.name) }
  }
  const primary = index.names.get(row.name.trim().toLocaleLowerCase())
  if (primary) { add(primary, 'exact-name', 'name'); names.add(row.name) }
  add(index.formulas.get(row.formula.replace(/\s+/g, '')), 'formula', 'formula')
  if (!evidence.size) return undefined
  const keggIds = [...evidence.keys()].sort()
  return {
    rank: row.rank, primaryName: row.name, matchedNames: [...names], formula: row.formula,
    adduct: row.adduct, obsMz: row.obsMz, keggIds,
    idEvidence: Object.fromEntries(keggIds.map((id) => [id, evidence.get(id)])),
    matchTypes: [...types], identity: keggIds.reduce<Identity>((best, id) => identityRank[evidence.get(id)!] > identityRank[best] ? evidence.get(id)! : best, 'formula'),
  }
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
  const index: MemberIndex = { ids: new Set(), names: new Map(), formulas: new Map() }
  const missing: string[] = []
  const failed: { id: string; error: string }[] = []
  let scanned = 0
  await mapBounded(selected, async (id) => {
    if (scanned > 0 && Date.now() > deadline) return
    try {
      const entry = await client.entry<SxoCompound>('compounds', id, true)
      if (entry) indexMember(entry, index)
      else missing.push(id)
    } catch (error) {
      signal.throwIfAborted()
      failed.push({ id, error: error instanceof Error ? error.message : String(error) })
    }
    scanned++
  }, signal)
  const matches = rows.map((row) => matchAnnotation(row, index)).filter((row): row is NonNullable<typeof row> => row !== undefined).sort((a, b) => a.rank - b.rank)
  const confirmed = new Set<string>()
  const formulaOnly = new Set<string>()
  // Formula-only candidates stay visible per row, even when another row confirms
  // the same compound by id/name. This avoids hiding isomer ambiguity in totals.
  for (const match of matches) for (const [id, evidence] of Object.entries(match.idEvidence)) {
    if (evidence === 'formula') formulaOnly.add(id)
    else confirmed.add(id)
  }
  const nextOffset = memberOffset + scanned
  const complete = nextOffset === members.length && !failed.length && !missing.length
  return JSON.stringify({
    pathway: { id: map, name: pathway!.name, refdb: sourceLink('pathways', map) },
    memberCount: members.length, memberWindow: { from: memberOffset, scanned, nextOffset },
    resolvedMemberCount: index.ids.size, missingMemberIds: missing.sort(), failedMembers: failed,
    annotationRowsScanned: rows.length, matchedRowCount: matches.length,
    matchedMoleculeCount: confirmed.size, formulaOnlyCandidateCount: formulaOnly.size,
    scanComplete: complete, nextMemberOffset: nextOffset, matches,
    note: 'This SXO snapshot does not expose KEGG DBLINKS/HMDB cross-references; matching uses KEGG ids, exact names and formulas. Formula-only matches are ambiguous isomer candidates. Descriptive co-membership, not enrichment, activity or biological absence.' +
      (complete ? '' : ' PARTIAL SCAN: counts are lower bounds; continue with nextMemberOffset and union member ids before reporting a total.'),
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

  for (const [tool, collection] of [['sxo_kegg_compound', 'compounds'], ['sxo_kegg_pathway', 'pathways'], ['sxo_kegg_reaction', 'reactions']] as const) {
    if (collection === 'pathways') continue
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
      if (!isPng(bytes)) throw new Error('SXO RefDB pathway image response is not PNG')
      if (bytes.length > 2 * 1024 * 1024) throw new Error('SXO RefDB pathway image exceeds the 2 MB limit; use the text entry instead')
      const { width, height } = pngDimensions(bytes)
      return { text, images: [{ dataUrl: pngDataUrl(bytes), mime: 'image/png' as const, width, height, label: `SXO RefDB KEGG pathway ${map}` }] }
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
    description: 'DEFAULT PATHWAY REVERSE SEARCH: given one SXO RefDB reference pathway, reverse-search EVERY loaded MassVision annotation row for members. This is not just pathway detail/membership lookup. Fetches its compounds and individual compound details (up to 100 members per call), then grades evidence per KEGG id: id > exact name > formula. Formula-only hits are isomer candidates. No DBLINKS/HMDB cross-references exist in this snapshot, so no HMDB-id matching is claimed. Continue with nextMemberOffset; until scanComplete=true, all counts are lower bounds. A completed zero-match result is a result, not a reason to repeat with live KEGG. Descriptive co-membership, not enrichment, activity or biological absence.',
    parameters: { pathwayId: { type: 'string', required: true, description: 'Reference map id, e.g. map00010 or path:map00010.' }, memberOffset: { type: 'integer', description: 'Sorted member start (default 0); continue with nextMemberOffset.' } },
    execute: (args, exec) => sxoKeggPathwayAnnotations(args.pathwayId, exec.signal, args.memberOffset ?? 0, exec.turnPage),
  }))
}
