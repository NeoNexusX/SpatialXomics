import { ZARR_STORE } from '@/shared/config/defaults'
import { isAbortError } from '@/shared/utils/abortError'
import { acquiredBounds } from '@/features/vizworkbench/utils/ionBounds'
import { getAcquiredMask } from '../../bridge/analysisContext'
import type { ToolImage } from '../llm'
import { IonViewArgumentError, type Action } from './actions'
import {
  gridExtent,
  caption,
  moveView,
  isNamedRegion,
  cropView,
  visibleFrame,
  frameBounds,
} from './geometry'
import { createViewRenderer } from './render'
import { savedRecipe } from './stored'
import {
  turnFrame,
  restoreFrame,
  selectIon,
  setDisplay,
  compareIons,
  type Frame,
  type Recipe,
} from './view'

type Output = Extract<Action, { type: 'capture' | 'export' }>

// Validate all dependent regions before generating a single PNG. A bad late
// action must not spend time encoding preceding exports that would be discarded.
interface PlannedOutput {
  frame: Frame
  action: Output
  index: number
  title: string
}

function planOutput(frame: Frame, action: Output, index: number): PlannedOutput {
  if (action.width !== undefined && (action.width < 256 || action.width > 1536))
    throw new IonViewArgumentError('Use width 256–1536 or omit it.')
  const title = action.name === undefined ? '' : caption(action.name, 'name')
  const { target, box, padding } = action
  const cropped = target !== undefined || box !== undefined
  if (padding !== undefined && !cropped)
    throw new IonViewArgumentError('Omit padding unless you supply box or target.')
  if (action.type === 'export') {
    const { mzs, tolerance } = action
    if (tolerance !== undefined && !mzs)
      throw new IonViewArgumentError('Omit tolerance unless you supply mzs.')
    const bad = mzs?.findIndex((mz) => mz <= 0) ?? -1
    if (bad >= 0) throw new IonViewArgumentError(`Use a positive number for mzs[${bad}].`)
  }
  const view = cropped
    ? cropView(frame.view, action)
    : action.type === 'capture'
      ? frame.view
      : visibleFrame(frame.view)
  return { frame: { view, scene: frame.scene }, action, index, title }
}

function describeOutput(
  snapshot: Recipe,
  image: ToolImage,
  n: number,
  title: string,
  draft: boolean,
  shared: boolean,
) {
  const targets = snapshot.marks.filter(isNamedRegion).map((m) => m.label)
  const annotations = snapshot.marks.filter((m) => !isNamedRegion(m)).map((m) => m.label ?? m.shape)
  const mode = draft ? 'draft' : 'export'
  const range = shared ? `, shared p99 0–${snapshot.display.displayMax}` : ''
  const { zoom, panX, panY } = snapshot.camera
  const win = snapshot.window
  const crop =
    win && zoom === 1 && !panX && !panY
      ? `, matrix cells x [${win.left},${win.left + win.width}) y [${win.top},${win.top + win.height})`
      : ''
  const grid = `, valid box edges (0–1000) ${JSON.stringify(gridExtent(snapshot))}`
  const name = title ? `${JSON.stringify(title)} · ` : ''
  const marks = annotations.length ? `, other marks ${JSON.stringify(annotations)}` : ''
  return `#${n} ${mode} ${name}${snapshot.source.label}, ${image.width}×${image.height} px${grid}${crop}${range}, available targets ${JSON.stringify(targets)}${marks}`
}

interface ViewRequest {
  steps: Action[]
  source: string
  turnPage?: import('../../bridge/analysisContext').TurnPage
  previous?: Recipe
  signal: AbortSignal
  check: () => void
}

export async function runIonView({
  steps,
  source,
  previous,
  turnPage,
  signal,
  check,
}: ViewRequest) {
  check()
  const toleranceFor = (view: Recipe, requested?: number) =>
    requested ??
    (view.source.kind === 'ion'
      ? view.source.tolerance
      : turnPage
        ? turnPage.target?.tolerance || ZARR_STORE.defaultMzTolerance
        : undefined)
  const plan: PlannedOutput[] = []
  let renderer: ReturnType<typeof createViewRenderer> | undefined
  let index = -1
  const images: ToolImage[] = []
  const summaries: string[] = []
  try {
    let frame = previous
      ? await restoreFrame(previous, signal, turnPage)
      : await turnFrame(turnPage, signal)
    if (source === 'current' && steps[0]?.type !== 'trim' && steps[0]?.type !== 'reset')
      frame = { ...frame, view: visibleFrame(frame.view) }
    for (const [i, action] of steps.entries()) {
      index = i
      check()
      const { view, scene } = frame
      switch (action.type) {
        case 'select_ion':
          frame = await selectIon(view, action.mz, toleranceFor(view, action.tolerance), signal)
          break
        case 'set_display':
          frame = { scene, view: { ...view, display: setDisplay(frame, action) } }
          break
        case 'trim': {
          const bounds = acquiredBounds(
            view.cols,
            view.rows,
            getAcquiredMask(turnPage),
            scene.roiMask,
          )
          frame = { scene, view: frameBounds(view, bounds, action.padding) }
          break
        }
        case 'capture':
        case 'export':
          plan.push(planOutput(frame, action, index))
          break
        case 'reset': {
          const reset = moveView(view, action)
          frame = {
            scene,
            view:
              source === 'viewport'
                ? reset
                : frameBounds(reset, {
                    left: 0,
                    top: 0,
                    width: reset.cols,
                    height: reset.rows,
                  }),
          }
          break
        }
        default:
          frame = { scene, view: moveView(view, action) }
      }
    }
    renderer = createViewRenderer()
    for (const item of plan) {
      check()
      index = item.index
      const { action, title, frame } = item
      const draft = action.type === 'capture'
      const mzs = action.type === 'export' ? action.mzs : undefined
      const outputs =
        action.type === 'export' && mzs
          ? await compareIons(frame.view, mzs, toleranceFor(frame.view, action.tolerance), signal)
          : [frame]
      for (const output of outputs) {
        check()
        const snapshot = action.includeMarks === false ? { ...output.view, marks: [] } : output.view
        const label =
          title && outputs.length === 1
            ? title
            : [title, snapshot.source.label].filter(Boolean).join(' · ')
        const image = await renderer.export(
          { ...output.scene, ...snapshot.display },
          snapshot,
          action.width ?? (draft ? 512 : 1024),
          label,
          signal,
          !draft,
        )
        check()
        const n = images.length + 1
        if (
          !draft &&
          outputs.length === 1 &&
          !snapshot.window?.target &&
          snapshot.marks.some((m) => m.shape !== 'label' && m.shape !== 'arrow')
        )
          image.overview = true
        image.view = savedRecipe(snapshot)
        images.push(image)
        summaries.push(describeOutput(snapshot, image, n, title, draft, !!mzs))
      }
    }
    check()
    return { images, summaries }
  } catch (error) {
    check()
    const action = steps[index]
    if (!action || !(error instanceof Error) || isAbortError(error)) throw error
    const reason = `actions[${index}] (${action.type}): ${error.message}`
    if (error instanceof IonViewArgumentError) throw new IonViewArgumentError(reason)
    throw new Error(reason)
  } finally {
    renderer?.dispose()
  }
}
