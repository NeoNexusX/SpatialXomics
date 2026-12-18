import {
  computed,
  onScopeDispose,
  provide,
  shallowReactive,
  type ComputedRef,
  type InjectionKey,
} from 'vue'
import { figureHandle, resolveFigureIndex, type SessionFigure } from '../../plugins/session/figures'

export interface ResolvedFigure {
  src: string
  aspect?: number
  overview?: boolean
  loadClean?: () => Promise<string>
}
export type FigureResolver = (handle: string) => Promise<ResolvedFigure | undefined>

export const FIGURE_RESOLVER: InjectionKey<FigureResolver> = Symbol('agent-figure-resolver')

export interface FigureReference {
  src: string
  alt: string
  title?: string
}
export function artifactHandle(src?: string) {
  return /^session-artifact:(fig-\d{1,4}|[0-9a-f-]{8,36})$/i.exec(src ?? '')?.[1]
}

type FigureGroup = ComputedRef<FigureReference[]>
export const TURN_FIGURES: InjectionKey<(group: FigureGroup) => FigureGroup> =
  Symbol('turn-figures')

// Only repair an explicit KMeans/UMAP swap. Never use the latest page state
// or guess between multiple runs, and leave composite captions alone.
export function turnFigureHandle(
  handle: string,
  alt: string,
  figures: SessionFigure[],
  turnId: string,
) {
  const index = resolveFigureIndex(handle, figures)
  if (index === undefined) return undefined
  const source = figures[index]?.sourceTool
  if (source !== 'get_kmeans' && source !== 'get_umap') return figureHandle(index)
  const kmeans = /\bk[\s‐‑–-]?means\b/i.test(alt)
  const umap = /\bumap\b/i.test(alt)
  const expected = kmeans ? 'get_kmeans' : 'get_umap'
  if (kmeans === umap || source === expected) return figureHandle(index)

  const matches = figures.flatMap((f, i) =>
    f.turnId === turnId && f.sourceTool === expected ? [i] : [],
  )
  if (matches.length !== 1) return undefined
  const match = matches[0]!
  const k = /\bk\s*=\s*(\d+)/i.exec(alt)?.[1]
  if (kmeans && k && !figures[match]!.label?.includes(`(k=${k})`)) return undefined
  return figureHandle(match)
}

// One assistant turn can contain multiple Markdown blocks. Deduplicate real
// image nodes only, without rewriting prose, code samples or stored messages.
export function provideTurnFigures(resolve: (handle: string, alt: string) => string | undefined) {
  const groups = shallowReactive(new Set<FigureGroup>())
  const visible = computed(() => {
    const seen = new Set<string>()
    const result = new Map<FigureGroup, FigureReference[]>()
    for (const group of groups) {
      result.set(
        group,
        group.value.flatMap((ref) => {
          const handle = artifactHandle(ref.src)
          if (!handle) return []
          const resolved = resolve(handle, ref.alt)
          const key = resolved ?? `missing:${handle.toLowerCase()}`
          if (seen.has(key)) return []
          seen.add(key)
          return [{ ...ref, src: resolved ? `session-artifact:${resolved}` : '' }]
        }),
      )
    }
    return result
  })
  provide(TURN_FIGURES, (group) => {
    groups.add(group)
    onScopeDispose(() => groups.delete(group))
    return computed(() => visible.value.get(group) ?? [])
  })
}
