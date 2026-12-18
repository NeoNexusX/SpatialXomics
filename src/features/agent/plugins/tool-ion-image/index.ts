import type { Context } from '@deepseek-ai/cordis'
import { datasetBinding } from '../../bridge/datasetBinding'
import { defineTool, TOOL_RESULT_CHARS_EVIDENCE, type ToolRunContext } from '../tools'
import {
  type TurnPage,
  getAcquiredMask,
  buildIonImageStats,
  getSelectedIon,
  getAnnotationRows,
} from '../../bridge/analysisContext'
import { mzAxisRef, dataModeRef, ionDims, ticMatrix } from '@/services/zarr/zarrSharedState'
import { findClosestMzIndex, readIonImage } from '@/services/zarr/ionRead'
import { ZARR_STORE, clampMzTolerance } from '@/shared/config/defaults'
import { acquiredBounds, type IonBounds } from '@/features/vizworkbench/utils/ionBounds'
import {
  displayRange,
  renderIonImages,
  renderOverlayImage,
  renderSpectrumPlot,
  type IonRaster,
  type RenderOptions,
} from './render'

export { displayRange, renderIonImages, renderOverlayImage, renderSpectrumPlot }
export type { RenderOptions }

export const name = 'tool-ion-image'
export const inject = ['tools']

export async function readIon(
  mz: number | undefined,
  tolerance: number | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (mz != null && (!Number.isFinite(mz) || mz <= 0)) throw new Error('m/z must be positive')
  if (tolerance != null && (!Number.isFinite(tolerance) || tolerance <= 0))
    throw new Error('tolerance must be positive')
  if (dataModeRef.value === 'processed') {
    if (mz !== undefined)
      throw new Error('Ion extraction is unavailable for processed data. Only TIC is available.')
    if (
      !ticMatrix.value ||
      !ionDims.value ||
      ticMatrix.value.length !== ionDims.value.width * ionDims.value.height
    )
      throw new Error('TIC image is unavailable or has invalid dimensions')
    return { ...ionDims.value, matrix: ticMatrix.value, mz: 0, tolerance: 0, label: 'TIC' }
  }
  const selected = mz == null || tolerance == null ? getSelectedIon() : null
  const tol = clampMzTolerance(tolerance ?? selected?.tolerance ?? ZARR_STORE.defaultMzTolerance)
  const target = mz ?? selected?.mz
  if (target === undefined) throw new Error('Select an ion or supply mz')
  const axis = mzAxisRef.value
  const dims = ionDims.value
  if (!axis || !dims) throw new Error('Ion-image dataset is unavailable')
  const index = findClosestMzIndex(target)
  if (index < 0 || Math.abs(axis[index]! - target) > tol)
    throw new Error(`No m/z axis value within ${tol} Da of ${target}`)
  const { matrix, mz: matched, tolerance: applied } = await readIonImage(index, tol, { signal })
  return {
    ...dims,
    matrix,
    mz: matched,
    tolerance: applied,
    label: `m/z ${target} (axis ${matched}, window ${matched - tol}–${matched + tol} Da)`,
  }
}

const toleranceParameter = {
  type: 'number',
  description:
    'Integration half-window in Da; defaults to the captured/current tolerance, clamped to configured bounds.',
} as const

/** 注释审查只保留判据相关输入；显示策略固定为 p99 + shared，避免观感参数改变跨图比较。 */
function renderOptions(targetCount: number): RenderOptions {
  return {
    colormap: 'viridis',
    scale: 'linear',
    gamma: 1,
    display: 'p99',
    normalize: 'shared',
    layout: targetCount > 4 ? 'montage' : 'separate',
    columns: 2,
    width: 640,
  }
}

/** Callers without a runtime snapshot can still have a persisted turn binding. */
export function questionIon({ turnPage, session }: ToolRunContext) {
  if (turnPage) return turnPage.target
  const events = session?.events ?? []
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!
    if (event.type === 'turn/start') return event.binding.page.selectedIon
  }
}

function capturedTolerance(tolerance: number | undefined, exec: ToolRunContext) {
  if (tolerance !== undefined) return tolerance
  const captured = questionIon(exec)?.tolerance
  if (exec.turnPage) return captured || ZARR_STORE.defaultMzTolerance
  return dataModeRef.value === 'continuous' ? captured : undefined
}

/**
 * summaries 里一个目标的文本。显式 m/z 目标的标签就是 ion.label，不打印第二遍；
 * 注释行目标的标签自带 rank（#1 Name [M+H]+ | #2 …），会和序号数字撞在一起（#1 #1 …），
 * 用 ranks 点明后面的 #N 是注释面板的 rank，不是拼图序号。
 */
export function targetSummary(
  panel: number,
  label: string | undefined,
  ion: { label: string; width: number; height: number },
  stats: unknown,
): string {
  const rest = `; grid ${ion.width}×${ion.height}; stats ${JSON.stringify(stats)}`
  return label && label !== ion.label
    ? `#${panel} ranks ${label}\n${ion.label}${rest}`
    : `#${panel} ${ion.label}${rest}`
}

// Saved with the image so operate_ion_view can redraw it on the same grid and
// display range, also after a reload. Never holds matrix data.
export interface RasterView {
  type: 'raster'
  datasetId: string
  cols: number
  rows: number
  bounds: IonBounds
  colormap: string
  scale: string
  gamma: number
  /** One entry, or every panel of a montage. m/z 0 is TIC. */
  panels: { panel: number; mz: number; tolerance: number; range: [number, number] }[]
}

export function rasterView(
  grid: { width: number; height: number },
  bounds: IonBounds,
  display: Pick<RenderOptions, 'colormap' | 'scale' | 'gamma'>,
  panels: RasterView['panels'],
): RasterView {
  return {
    type: 'raster',
    datasetId: datasetBinding().id,
    cols: grid.width,
    rows: grid.height,
    bounds,
    colormap: display.colormap,
    scale: display.scale,
    gamma: display.gamma,
    panels,
  }
}

// At most two requested ions can be in flight. Keep results in input order
// and reuse exact repeats only within this call and its integration window.
export async function mapIonBatch<T>(
  mzs: number[],
  signal: AbortSignal,
  read: (mz: number, signal: AbortSignal) => Promise<T>,
): Promise<T[]> {
  signal.throwIfAborted()
  const unique = [...new Set(mzs)]
  const results = new Map<number, T>()
  const stop = new AbortController()
  const combined = AbortSignal.any([signal, stop.signal])
  let next = 0
  async function worker() {
    while (next < unique.length) {
      combined.throwIfAborted()
      const mz = unique[next++]!
      results.set(mz, await read(mz, combined))
      combined.throwIfAborted()
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(2, unique.length) }, worker))
    signal.throwIfAborted()
    return mzs.map((mz) => results.get(mz)!)
  } finally {
    stop.abort()
  }
}

async function renderIonTargets(
  targets: { mz: number; label?: string }[],
  tolerance: number | undefined,
  signal: AbortSignal,
  turn?: TurnPage,
) {
  if (!targets.length || targets.length > 9) throw new Error('Provide 1–9 image targets')
  const images: (IonRaster & { mz: number; tolerance: number; panel: number })[] = []
  const summaries: string[] = []
  const failures: string[] = []
  const loaded = await mapIonBatch(
    targets.map((t) => t.mz),
    signal,
    async (mz, readSignal) => {
      try {
        const ion = await readIon(mz, tolerance, readSignal)
        readSignal.throwIfAborted()
        return { ion, stats: buildIonImageStats(ion) }
      } catch (error) {
        readSignal.throwIfAborted()
        return { error: String(error) }
      }
    },
  )
  for (const [index, target] of targets.entries()) {
    const { ion, stats, error } = loaded[index]!
    if (!ion) {
      failures.push(`Image #${index + 1} (${target.mz}) unavailable: ${error}`)
      continue
    }
    images.push({ ...ion, label: target.label ?? ion.label, panel: index + 1 })
    summaries.push(targetSummary(index + 1, target.label, ion, stats))
  }
  if (!images.length) throw new Error(failures.join('; '))
  // 排版按真正拿到的图数决定：5 个目标只成功 1 个时不该拼成一张「拼图」。
  const options = renderOptions(images.length)
  const first = images[0]!
  const bounds = acquiredBounds(first.width, first.height, getAcquiredMask(turn))
  const range = displayRange(images, options.display)
  const rendered = renderIonImages(images, { ...options, bounds, range })
  const panels = images.map(({ panel, mz, tolerance }) => ({ panel, mz, tolerance, range }))
  rendered.images.forEach((image, i) => {
    const shown = options.layout === 'separate' ? [panels[i]!] : panels
    image.view = rasterView(first, bounds, options, shown)
  })
  return { ...rendered, summaries, failures }
}

const ionImageOutput = {
  render: (_args: unknown, value: Awaited<ReturnType<typeof renderIonTargets>>) =>
    `${value.description}\n${value.summaries.join('\n')}${value.failures.length ? `\nUnavailable targets (not evidence of absence):\n${value.failures.join('\n')}` : ''}\n[${value.images.length} image attachments]`,
  images: (_args: unknown, value: Awaited<ReturnType<typeof renderIonTargets>>) => value.images,
}

export function apply(ctx: Context) {
  /**
   * get_ion_image_by_ranks —— 按面板 rank 取离子热图。
   * 同 obsMz 的行合并为一个带标签目标；固定 p99 显示范围与 shared 色阶。
   */
  ctx.tools.register(
    defineTool({
      name: 'get_ion_image_by_ranks',
      category: 'page',
      description:
        'View spatial ion heatmaps for annotation panel ranks. Rows sharing an observed m/z are grouped into one ' +
        'labeled target; 1–9 grouped targets are allowed. Display is fixed to p99 with a shared color range ' +
        'for comparison; up to 4 targets render as separate images, more as a 2-column montage. For a ' +
        "per-molecule review, pass one molecule's own ranks per call (its adduct rows together): each " +
        'returned image then shows that molecule alone and can be placed under its evidence. A montage ' +
        'mixing several molecules cannot be attributed to any one of them; use it only for cross-molecule ' +
        'comparison. Use fig-N images as operate_ion_view sources for regional claims (a montage needs panel). Each target returns ' +
        'grid dimensions and quantitative statistics alongside its image. Unavailable targets are reported ' +
        'separately while successful images are retained; an unavailable m/z is not evidence that an isotope ' +
        'or molecule is absent. Requires continuous ion data and loaded annotations.',
      timeoutMs: ZARR_STORE.ionToolTimeoutMs,
      maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
      parameters: {
        ranks: {
          type: 'array',
          items: { type: 'integer' },
          minItems: 1,
          required: true,
          description:
            "Annotation panel ranks; rows sharing an obsMz are grouped into one labeled target (1–9 grouped targets). For a per-molecule review pass one molecule's own ranks per call.",
        },
        tolerance: toleranceParameter,
      },
      async execute(args, exec) {
        const rows = getAnnotationRows(exec.turnPage)
        if (!rows?.length) throw new Error('Annotation data is unavailable')
        const selected = args.ranks.map((rank) => {
          const row = rows.find((row) => row.rank === rank)
          if (!row) throw new Error(`Unknown annotation rank ${rank}`)
          return row
        })
        const grouped = new Map<number, string[]>()
        for (const row of selected)
          grouped.set(row.obsMz, [
            ...(grouped.get(row.obsMz) ?? []),
            `#${row.rank} ${row.name} ${row.adduct}`,
          ])
        const targets = [...grouped].map(([mz, labels]) => ({ mz, label: labels.join(' | ') }))
        return renderIonTargets(
          targets,
          capturedTolerance(args.tolerance, exec),
          exec.signal,
          exec.turnPage,
        )
      },
      output: ionImageOutput,
    }),
  )

  /**
   * get_ion_image_by_mzs —— 按显式 m/z 取离子热图（含未注释峰）。
   * 固定 p99 显示范围与 shared 色阶；processed 数据拒绝显式 m/z，TIC 走 get_ion。
   */
  ctx.tools.register(
    defineTool({
      name: 'get_ion_image_by_mzs',
      category: 'page',
      description:
        'View spatial ion heatmaps for 1–9 explicit m/z values, including unannotated peaks. Display is fixed ' +
        'to p99 with a shared color range for comparison; up to 4 targets render as separate images, more as ' +
        'a 2-column montage. Use fig-N images as operate_ion_view sources for regional claims (a montage needs panel). ' +
        'Each target returns grid dimensions and quantitative statistics alongside its image. ' +
        'Unavailable targets are reported separately while successful images are retained; an unavailable m/z ' +
        'is not evidence that an isotope or molecule is absent. Requires continuous ion data; processed data ' +
        'rejects explicit m/z values (use get_ion for TIC).',
      timeoutMs: ZARR_STORE.ionToolTimeoutMs,
      maxResultChars: TOOL_RESULT_CHARS_EVIDENCE,
      parameters: {
        mzs: {
          type: 'array',
          items: { type: 'number' },
          minItems: 1,
          maxItems: 9,
          required: true,
          description:
            '1–9 explicit m/z values to view; up to 4 give one image each, more become a single montage.',
        },
        tolerance: toleranceParameter,
      },
      async execute(args, exec) {
        const targets = args.mzs.map((mz) => ({ mz }))
        return renderIonTargets(
          targets,
          capturedTolerance(args.tolerance, exec),
          exec.signal,
          exec.turnPage,
        )
      },
      output: ionImageOutput,
    }),
  )
}
