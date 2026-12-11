import { refdbJson, refdbPng, REFDB_SOURCE, RefdbHttpError, refdbUrl } from './refdb'

export type SxoCollection = 'compounds' | 'reactions' | 'pathways' | 'brite'
export type SxoMatch = 'formula' | 'exact_mass' | 'mol_weight' | 'nop'
export interface SxoFindItem {
  id: string
  name: string
  formula?: string | null
  exact_mass?: number | null
  mol_weight?: number | null
}
export interface SxoPage {
  entries: SxoFindItem[]
  offset: number
  limit: number
}
export interface SxoRef { id: string; name: string }
export interface SxoCompound {
  database: 'compound'
  id: string
  name: string
  names: string[]
  formula: string
  exact_mass: number | null
  mol_weight: number | null
  comment: string
  pathways: SxoRef[]
  reactions: string[]
  brite: { id: string; name: string; path: string[] }[]
}
export interface SxoPathway {
  database: 'pathway'
  id: string
  name: string
  class: string
  description: string
  image: { url: string; width: number; height: number; bytes: number } | null
  compounds: SxoRef[]
  reactions: string[]
}
export interface SxoReaction {
  database: 'reaction'
  id: string
  name: string
  names: string[]
  definition: string
  equation: string
  remark: string
  comment: string
  compounds: SxoRef[]
  pathways: SxoRef[]
}
export interface SxoBrite {
  database: 'brite'
  id: string
  name: string
  title: string
  category: string
  node_count: number
}
export interface BriteNode {
  name: string
  children?: BriteNode[]
  entry_id?: string
  entry_type?: string
}
export interface SxoInfo { database: 'kegg'; version: string; imported_at: string }
export type SxoEntry = SxoCompound | SxoPathway | SxoReaction | SxoBrite

const collectionIds: Record<SxoCollection, { pattern: RegExp; prefix: string; normalize: (id: string) => string }> = {
  compounds: { pattern: /^C\d{5}$/, prefix: 'cpd:', normalize: (id) => id.toUpperCase() },
  reactions: { pattern: /^R\d{5}$/, prefix: 'rn:', normalize: (id) => id.toUpperCase() },
  pathways: { pattern: /^map\d{5}$/, prefix: 'path:', normalize: (id) => id.toLowerCase() },
  brite: { pattern: /^br\d{5}$/, prefix: 'br:', normalize: (id) => id.toLowerCase() },
}

export function normalizeEntryId(value: string, collection: SxoCollection): string {
  const rule = collectionIds[collection]
  const id = rule.normalize(value.trim().replace(new RegExp(`^${rule.prefix}`, 'i'), ''))
  if (!rule.pattern.test(id)) throw new Error(`Invalid ${collection} id "${value}"; expected ${rule.pattern}`)
  return id
}

export class SxoKeggClient {
  private info?: Promise<SxoInfo>
  constructor(private readonly signal?: AbortSignal) {}

  snapshotInfo(): Promise<SxoInfo> {
    this.info ??= refdbJson<SxoInfo>('kegg', this.signal)
    return this.info
  }

  async source(): Promise<string> {
    const info = await this.snapshotInfo()
    return `source: ${REFDB_SOURCE}; version=${info.version}; imported_at=${info.imported_at}; retrieved=${new Date().toISOString()}`
  }

  async search(collection: SxoCollection, query?: string, match?: SxoMatch, offset = 0, limit = 50): Promise<SxoPage> {
    if (query !== undefined && !query.trim()) throw new Error('Provide a nonempty query')
    if (match && query === undefined) throw new Error('match requires q')
    if (match && match !== 'nop' && collection !== 'compounds') throw new Error('This match mode applies to compounds only')
    const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
    if (query !== undefined) params.set('q', match ? query.trim() : query.trim().split(/\s+/).join('+'))
    if (match) params.set('match', match)
    return refdbJson<SxoPage>(`kegg/${collection}?${params}`, this.signal)
  }

  async entry<T extends SxoEntry>(collection: SxoCollection, id: string, allowMissing = false): Promise<T | undefined> {
    const normalized = normalizeEntryId(id, collection)
    try {
      const entry = await refdbJson<T>(`kegg/${collection}/${normalized}`, this.signal)
      if (entry.id !== normalized) throw new Error('SXO RefDB response id does not match the requested entry')
      return entry
    } catch (error) {
      if (allowMissing && error instanceof RefdbHttpError && error.status === 404) return undefined
      throw error
    }
  }

  async links(collection: SxoCollection, id: string, target: SxoCollection): Promise<{ source: string; target: string }[]> {
    const normalized = normalizeEntryId(id, collection)
    const data = await refdbJson<{ links: { source: string; target: string }[] }>(
      `kegg/${collection}/${normalized}/links/${target}`, this.signal,
    )
    if (!Array.isArray(data.links)) throw new Error('Invalid SXO RefDB links response: expected a links array')
    return data.links
  }

  briteTree(id: string): Promise<BriteNode> {
    return refdbJson<BriteNode>(`kegg/brite/${normalizeEntryId(id, 'brite')}/tree`, this.signal)
  }

  pathwayImage(id: string): Promise<Uint8Array> {
    return refdbPng(`kegg/pathways/${normalizeEntryId(id, 'pathways')}/image`, this.signal)
  }
}

export async function mapBounded<T, R>(items: T[], render: (item: T) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const result = new Array<R>(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(3, items.length) }, async () => {
    while (cursor < items.length) {
      signal?.throwIfAborted()
      const index = cursor++
      result[index] = await render(items[index]!)
    }
  })
  await Promise.all(workers)
  return result
}

export function sourceLink(collection: SxoCollection, id: string): string {
  return refdbUrl(`kegg/${collection}/${id}`)
}
