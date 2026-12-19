import type { IonScene } from '@/features/vizworkbench/utils/ionScene'
import { getIonViewport, getSelectedIon, type TurnPage } from '../../bridge/analysisContext'
import { readIon, mapIonBatch, displayRange, type RasterView } from '../tool-ion-image'
import { IonViewArgumentError, type Action } from './actions'
import { frameBounds, initialCamera, viewTransform, type Geometry } from './geometry'

type Display = Pick<IonScene, 'colormap' | 'gamma' | 'intensityScale' | 'displayMin' | 'displayMax'>
// A page source needs the same live scene; ion and TIC sources are read again.
type Source =
  | { kind: 'page'; identity: string; label: string; mz?: number; tolerance?: number }
  | { kind: 'ion'; mz: number; tolerance: number; label: string }
  | { kind: 'tic'; label: string }

// Saved in the session log with each image. Only camera, vector geometry and
// display settings: never raster buffers, canvas references or closures.
export interface Recipe extends Geometry {
  source: Source
  display: Display
}
export interface Frame {
  view: Recipe
  scene: IonScene
}

/** m/z 0 is TIC. */
function ionSource(mz: number, tolerance: number, prefix = 'Raw'): Source {
  return mz === 0
    ? { kind: 'tic', label: 'TIC' }
    : { kind: 'ion', mz, tolerance, label: `${prefix} m/z ${mz} ± ${tolerance} Da` }
}

function composite(
  scene: IonScene,
): scene is IonScene & { channels: NonNullable<IonScene['channels']> } {
  return !!(scene.channelsMode && scene.channels?.length)
}

export async function turnFrame(turn: TurnPage | undefined, signal: AbortSignal): Promise<Frame> {
  if (!turn || turn.viewport) return currentFrame(turn)
  // Regeneration after a switch has only the saved target. Rebuild the full grid.
  const { target } = turn
  if (!target) throw new Error('No ion was loaded when the question was submitted.')
  const ion =
    turn.ion ??
    (await readIon(target.mz || undefined, target.mz ? target.tolerance : undefined, signal))
  if (!target.mz && ion.mz !== 0) throw new Error('TIC is unavailable.')
  const { width, height, matrix, mz, tolerance } = ion
  const display = turn.ion?.view?.display
  const settings: Display = {
    colormap: display?.colormap || 'viridis',
    gamma: display?.gamma ?? 1,
    intensityScale: display?.intensityScale || 'linear',
    displayMin: display?.displayMin,
    displayMax: display?.displayMax,
  }
  const view = frameBounds<Recipe>(
    {
      width,
      height,
      cols: width,
      rows: height,
      camera: initialCamera,
      marks: [],
      source: ionSource(mz, tolerance),
      display: settings,
    },
    { left: 0, top: 0, width, height },
  )
  return { view, scene: rasterScene(view, { matrix, width, height }) }
}

export function currentFrame(turn?: TurnPage): Frame {
  const viewport = turn ? turn.viewport : getIonViewport()
  if (!viewport) throw new Error('Open an ion image in the workbench first')
  const { scene, identity, width, height, zoom, panX, panY } = viewport
  const {
    matrixCols: cols,
    matrixRows: rows,
    colormap,
    gamma,
    intensityScale,
    displayMin,
    displayMax,
  } = scene
  let label: string
  let source: Source
  if (composite(scene)) {
    const channels = scene.channels.map((channel) => channel.mz)
    label =
      'Channel composite' +
      (channels.every((mz) => mz !== undefined) ? ' m/z ' + channels.join(', ') : '')
    source = { kind: 'page', identity, label }
  } else {
    const ion = turn ? turn.ion : getSelectedIon()
    if (
      !ion ||
      ion.matrix !== scene.matrix ||
      ion.matrix.length !== cols * rows ||
      ion.width !== cols ||
      ion.height !== rows
    )
      throw new Error('The displayed ion is loading or has changed. Capture again when ready.')
    const displayed = ionSource(ion.mz, ion.tolerance, 'Displayed')
    label = displayed.label
    // Without layers or TIC normalization the page shows the raw raster.
    source =
      scene.overlayData || scene.roiMask || scene.roiHighlightData || intensityScale === 'tic'
        ? { kind: 'page', identity, label, mz: ion.mz, tolerance: ion.tolerance }
        : displayed
  }
  if (scene.overlayData) label += ' + overlay'
  if (scene.roiMask) label += ' + ROI mask'
  if (scene.roiHighlightData) label += ' + ROI highlight'
  const view: Recipe = {
    source: { ...source, label },
    width,
    height,
    cols,
    rows,
    camera: { zoom, panX, panY },
    display: { colormap, gamma, intensityScale, displayMin, displayMax },
    marks: [],
  }
  const fit = viewTransform(view)
  if (fit.drawW <= 0 || fit.drawH <= 0) throw new Error('Image viewport is too small')
  return { view, scene }
}

/** One panel of a saved batch, montage or page image, framed as it was drawn. */
export function fromRaster(raster: RasterView, panel: RasterView['panels'][number]): Recipe {
  const { bounds, cols, rows, colormap, scale, gamma } = raster
  const { mz, tolerance, range } = panel
  return frameBounds<Recipe>(
    {
      cols,
      rows,
      width: cols,
      height: rows,
      camera: initialCamera,
      marks: [],
      display: {
        colormap,
        intensityScale: scale,
        gamma,
        displayMin: range[0],
        displayMax: range[1],
      },
      source: ionSource(mz, tolerance),
    },
    bounds,
  )
}

export async function selectIon(
  view: Recipe,
  mz: number,
  tolerance: number | undefined,
  signal: AbortSignal,
): Promise<Frame> {
  const halfWindow = tolerance ?? (view.source.kind === 'ion' ? view.source.tolerance : undefined)
  const ion = await readIon(mz, halfWindow, signal)
  signal.throwIfAborted()
  const next = {
    ...view,
    source: ionSource(ion.mz, ion.tolerance),
    display: { colormap: view.display.colormap, gamma: 1, intensityScale: 'linear' },
  }
  return { view: next, scene: rasterScene(next, ion) }
}

function rasterScene(
  view: Recipe,
  ion: { matrix: Float32Array; width: number; height: number },
): IonScene {
  if (
    ion.width !== view.cols ||
    ion.height !== view.rows ||
    ion.matrix.length !== view.cols * view.rows
  )
    throw new Error('The ion grid changed. Start from a new capture.')
  return {
    ...view.display,
    matrix: ion.matrix,
    matrixCols: ion.width,
    matrixRows: ion.height,
    overlayData: null,
    overlayWidth: 0,
    overlayHeight: 0,
  }
}

export async function compareIons(
  view: Recipe,
  mzs: number[],
  tolerance: number | undefined,
  signal: AbortSignal,
) {
  const frames = await mapIonBatch(mzs, signal, (mz, readSignal) =>
    selectIon(view, mz, tolerance, readSignal),
  )
  const [displayMin, displayMax] = displayRange(
    frames.map((f) => ({
      matrix: f.scene.matrix!,
      width: view.cols,
      height: view.rows,
      label: f.view.source.label,
    })),
    'p99',
  )
  for (const frame of frames) frame.view.display = { ...frame.view.display, displayMin, displayMax }
  return frames
}

export async function restoreFrame(
  view: Recipe,
  signal: AbortSignal,
  turn?: TurnPage,
): Promise<Frame> {
  const { source } = view
  if (source.kind === 'page') {
    const page = currentFrame(turn)
    if (
      page.view.source.kind !== 'page' ||
      page.view.source.identity !== source.identity ||
      page.view.source.label !== source.label
    )
      throw new Error('The source image or its layers changed. Capture the current view again.')
    return { view, scene: page.scene }
  }
  const ion =
    source.kind === 'ion'
      ? await readIon(source.mz, source.tolerance, signal)
      : await readIon(undefined, undefined, signal)
  signal.throwIfAborted()
  if (source.kind === 'tic' && ion.mz !== 0)
    throw new Error('TIC is unavailable. Capture the current view.')
  return { view, scene: rasterScene(view, ion) }
}

export function setDisplay(
  frame: Frame,
  action: Extract<Action, { type: 'set_display' }>,
): Display {
  if (composite(frame.scene))
    throw new Error('Display controls do not apply to multi-channel composites')
  const { range, gamma, scale, colormap } = action
  if (!range && gamma === undefined && !scale && !colormap)
    throw new IonViewArgumentError('Set colormap, gamma, scale or range.')
  if (range && (range.length !== 2 || range[0]! >= range[1]!))
    throw new IonViewArgumentError('Use range [min,max] with min < max.')
  if (gamma !== undefined && (gamma < 0.1 || gamma > 5))
    throw new IonViewArgumentError('Use gamma 0.1–5.')
  const previous = frame.view.display
  return {
    colormap: colormap ?? previous.colormap,
    gamma: gamma ?? previous.gamma,
    intensityScale: scale ?? previous.intensityScale,
    displayMin: range?.[0] ?? previous.displayMin,
    displayMax: range?.[1] ?? previous.displayMax,
  }
}
