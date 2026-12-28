/** Mass and pathway matching shared by the live KEGG tools and the SXO snapshot tools. */
import { adductShiftTable } from '@/shared/chem/adducts'
import type { TurnPage } from '../../bridge/analysisContext'
import type { AnnotationRow } from '../../bridge/analysisTypes'
import { normalizeCompoundId } from './kegg'

/** Adducts offered by both mass searches. All are singly charged monomers. */
export const massShifts = adductShiftTable([
  'M+H',
  'M+Na',
  'M+K',
  'M+NH4',
  'M+Li',
  'M-H',
  'M+Cl',
  'M+HCOO',
  'M+CH3COO',
  'M-2H+Na',
  'M-2H+K',
])

interface MassQuery {
  mz: number
  adduct: string
  ppm: number
}

/** Neutral exact-mass range of one observed ion. The ppm tolerance is relative to its m/z. */
export function neutralMassRange({ mz, adduct, ppm }: MassQuery) {
  const shift = massShifts[adduct]
  if (typeof shift !== 'number') throw new Error(`Unknown KEGG mass-search adduct "${adduct}"`)
  if (mz <= 0) throw new Error('Provide a positive m/z')
  if (ppm <= 0) throw new Error('Provide a positive ppm tolerance')
  const neutralMass = mz - shift
  const tolerance = (mz * ppm) / 1e6
  const lo = Math.max(1e-6, neutralMass - tolerance)
  const hi = neutralMass + tolerance
  if (hi < lo) throw new Error(`m/z ${mz} and ${adduct} give no positive neutral-mass range`)
  return { neutralMass, lo, hi }
}

/** Compounds inside the tolerance with signed errors, closest first. */
export function rankMassHits(
  hits: { id: string; exactMass: number }[],
  { mz, adduct, ppm }: MassQuery,
  neutralMass: number,
) {
  return hits
    .map(({ id, exactMass }) => ({
      id,
      adduct,
      exactMass,
      deltaPpm: ((exactMass - neutralMass) / mz) * 1e6,
    }))
    .filter((hit) => Math.abs(hit.deltaPpm) <= ppm)
    .sort((a, b) => Math.abs(a.deltaPpm) - Math.abs(b.deltaPpm) || a.id.localeCompare(b.id))
}

/** Every annotation row loaded when the question was asked; a reverse pathway scan needs them. */
export function loadedAnnotationRows({ annotations }: TurnPage): AnnotationRow[] {
  const rows = annotations?.rows()
  if (!rows?.length)
    throw new Error('Annotation data is unavailable; load annotations before scanning a pathway')
  return rows
}

/** 证据强度：id > name > formula。formula 命中只是同分异构体候选。 */
type MatchIdentity = 'id' | 'name' | 'formula'
const IDENTITY_RANK: Record<MatchIdentity, number> = { formula: 0, name: 1, id: 2 }

const normalizeName = (value: string) => value.trim().toLocaleLowerCase()
const normalizeFormula = (value: string) => value.replace(/\s+/g, '')

function addTo(map: Map<string, string[]>, key: string, id: string): void {
  if (!key) return
  const ids = map.get(key)
  if (!ids) map.set(key, [id])
  else if (!ids.includes(id)) ids.push(id)
}

/** Pathway members, looked up by every key an annotation row can carry. */
export class PathwayMemberIndex {
  readonly keggIds = new Set<string>()
  private readonly hmdbIds = new Map<string, string[]>()
  private readonly names = new Map<string, string[]>()
  private readonly formulas = new Map<string, string[]>()

  add(member: { id: string; names: string[]; formula?: string; hmdbIds?: string[] }): void {
    this.keggIds.add(member.id)
    for (const name of member.names) addTo(this.names, normalizeName(name), member.id)
    for (const id of member.hmdbIds ?? []) addTo(this.hmdbIds, normalizeCompoundId(id), member.id)
    addTo(this.formulas, normalizeFormula(member.formula ?? ''), member.id)
  }

  /** Matched rows in rank order, plus the member ids confirmed by id/name and those hit by formula. */
  matchRows(rows: AnnotationRow[]) {
    const matches = rows.flatMap((row) => this.matchRow(row) ?? []).sort((a, b) => a.rank - b.rank)
    const confirmed = new Set<string>()
    const formulaOnly = new Set<string>()
    for (const { idEvidence } of matches) {
      for (const [id, evidence] of Object.entries(idEvidence)) {
        if (evidence === 'formula') formulaOnly.add(id)
        else confirmed.add(id)
      }
    }
    return { matches, confirmed, formulaOnly }
  }

  private matchRow(row: AnnotationRow) {
    // 证据强度按 KEGG id 记录，而不是按行：一行「D-Glucose / C6H12O6」会同时
    // 名字命中 C00031 和分子式命中 C00095/C00124（果糖、半乳糖）。按行取最强证据
    // 会把这些同分异构体一起算成 confirmed，虚报通路覆盖数。
    const strength = new Map<string, MatchIdentity>()
    const matchTypes = new Set<string>()
    const matchedNames = new Set<string>()
    const add = (ids: string[] | undefined, type: string, identity: MatchIdentity) => {
      if (!ids) return false
      matchTypes.add(type)
      for (const id of ids) {
        const previous = strength.get(id)
        if (!previous || IDENTITY_RANK[identity] > IDENTITY_RANK[previous]) {
          strength.set(id, identity)
        }
      }
      return true
    }
    const addName = (name: string) => {
      if (add(this.names.get(normalizeName(name)), 'exact-name', 'name')) matchedNames.add(name)
    }
    for (const candidate of row.candidates) {
      const id = normalizeCompoundId(candidate.id)
      if (this.keggIds.has(id)) {
        add([id], 'kegg-id', 'id')
        matchedNames.add(candidate.name)
      }
      add(this.hmdbIds.get(id), 'hmdb-id', 'id')
      addName(candidate.name)
    }
    addName(row.name)
    add(this.formulas.get(normalizeFormula(row.formula)), 'formula', 'formula')
    if (!strength.size) return undefined
    const keggIds = [...strength.keys()].sort()
    return {
      rank: row.rank,
      primaryName: row.name,
      matchedNames: [...matchedNames],
      formula: row.formula,
      adduct: row.adduct,
      obsMz: row.obsMz,
      keggIds,
      // 每个 id 自己的证据等级：identity 是整行最强证据，不代表 keggIds 里每个 id
      // 都这么强。formula 级的 id 只是同分异构体候选。
      idEvidence: Object.fromEntries(keggIds.map((id) => [id, strength.get(id)!])),
      matchTypes: [...matchTypes],
      identity: [...strength.values()].reduce((best, identity) =>
        IDENTITY_RANK[identity] > IDENTITY_RANK[best] ? identity : best,
      ),
    }
  }
}
