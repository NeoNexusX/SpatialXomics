import {
  cameraTransform,
  computeFitTransform,
  MAX_VIEW_ZOOM,
  zoomCamera,
  type ViewCamera,
} from '@/features/vizworkbench/utils/fitTransform'
import { roiBoxBounds, type ROIPoint as Point } from '@/features/vizworkbench/utils/roiMask'
import type { IonBounds } from '@/features/vizworkbench/utils/ionBounds'
import { IonViewArgumentError, type Action } from './actions'

export interface Mark {
  shape: 'rectangle' | 'ellipse' | 'polygon' | 'arrow' | 'label'
  points: Point[]
  color: string
  lineWidth?: number
  dashed?: boolean
  label?: string
}

export interface Geometry {
  width: number
  height: number
  cols: number
  rows: number
  camera: ViewCamera
  marks: Mark[]
  // Cropping replaces the viewport, never the matrix or its coordinate system.
  window?: IonBounds & { originalWidth: number; originalHeight: number; target?: string }
}

export const initialCamera = { zoom: 1, panX: 0, panY: 0 }

function baseTransform(view: Geometry) {
  if (view.window)
    return {
      ox: -view.window.left,
      oy: -view.window.top,
      drawW: view.cols,
      drawH: view.rows,
      scaleVal: 1,
    }
  return computeFitTransform(view.width, view.height, view.cols, view.rows)
}

export function viewTransform(view: Geometry) {
  return cameraTransform(baseTransform(view), view.camera)
}

/** Matrix-edge point → frame pixels under `fit` (default: the view's camera). */
export function framePoint(view: Geometry, p: Point, fit = viewTransform(view)) {
  return { x: fit.ox + (p.x * fit.drawW) / view.cols, y: fit.oy + (p.y * fit.drawH) / view.rows }
}

// In the normalized screen frame, only this rectangle maps to matrix cells.
export function gridExtent(view: Geometry) {
  const { ox, oy, drawW, drawH } = viewTransform(view)
  const edge = (pixel: number, size: number) =>
    Number(Math.max(0, Math.min(1000, (1000 * pixel) / size)).toFixed(3))
  return [
    edge(ox, view.width),
    edge(oy, view.height),
    edge(ox + drawW, view.width),
    edge(oy + drawH, view.height),
  ]
}

function checkedPoint(point: number[], field = 'point') {
  if (point.length !== 2 || point.some((n) => !Number.isFinite(n) || n < 0 || n > 1000))
    throw new IonViewArgumentError(`Use ${field} [x,y] in 0–1000 on this frame.`)
  return { x: point[0]!, y: point[1]! }
}

// Store continuous matrix-edge coordinates. Unlike pixel selection, rounding here
// would move annotations every time a figure was exported and re-opened.
function matrixPoint(view: Geometry, point: number[], clip = false): Point {
  const { x, y } = checkedPoint(point)
  const { ox, oy, drawW, drawH } = viewTransform(view)
  const col = (((x / 1000) * view.width - ox) * view.cols) / drawW
  const row = (((y / 1000) * view.height - oy) * view.rows) / drawH
  // gridExtent rounds to 0.001. An exact edge can round slightly into a margin.
  const epsilon = 0.0005
  const outside = (value: number, size: number, origin: number, span: number) =>
    value < (1000 * origin) / size - epsilon || value > (1000 * (origin + span)) / size + epsilon
  if (!clip && (outside(x, view.width, ox, drawW) || outside(y, view.height, oy, drawH)))
    throw new IonViewArgumentError(
      `[POINT_OUTSIDE] ${JSON.stringify(point)} is in the margin. Use a point inside grid ${JSON.stringify(gridExtent(view))}.`,
    )
  return { x: Math.max(0, Math.min(view.cols, col)), y: Math.max(0, Math.min(view.rows, row)) }
}

function boxPoints(view: Geometry, box: number[]) {
  if (box.length !== 4 || box.some((n) => !Number.isFinite(n) || n < 0 || n > 1000))
    throw new IonViewArgumentError('Use box [left,top,right,bottom] in 0–1000.')
  if (box[0] === box[2] || box[1] === box[3])
    throw new IonViewArgumentError(
      `[EMPTY_BOX] Box ${JSON.stringify(box)} has zero ${box[0] === box[2] ? 'width' : 'height'}. Use distinct edges or an arrow for one point.`,
    )
  const a = matrixPoint(view, box.slice(0, 2), true)
  const b = matrixPoint(view, box.slice(2), true)
  const { left, top, right, bottom } = roiBoxBounds({ x0: a.x, y0: a.y, x1: b.x, y1: b.y })
  if (left === right || top === bottom)
    throw new IonViewArgumentError(
      `[BOX_OUTSIDE] Box ${JSON.stringify(box)} is outside grid ${JSON.stringify(gridExtent(view))}. Use trim then capture to locate it again.`,
    )
  return [
    { x: left, y: top },
    { x: right, y: bottom },
  ]
}

export function caption(text: string, field: 'name' | 'label') {
  const limit = field === 'name' ? 80 : 40
  const value = text.trim()
  if (!value || value.length > limit || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))
    throw new IonViewArgumentError(`Use one line of 1–${limit} characters for ${field}.`)
  return value
}

function createMark(
  view: Geometry,
  action: Extract<Action, { type: 'mark' | 'label' | 'arrow' }>,
): Mark {
  if (view.marks.length >= 16)
    throw new IonViewArgumentError('Keep at most 16 marks or use clear_marks first.')
  const label = action.label === undefined ? undefined : caption(action.label, 'label')
  if (label && view.marks.some((mark) => mark.label === label))
    throw new IonViewArgumentError(`Duplicate label ${JSON.stringify(label)}. Use a new label.`)
  const color = action.color ?? '#00E5FF'
  if (!/^#[\da-f]{6}$/i.test(color))
    throw new IonViewArgumentError('Use a hex color like "#00E5FF".')
  const shape = action.type === 'mark' ? action.shape : action.type
  const { lineWidth, dashed } = action
  if (lineWidth !== undefined && (lineWidth < 1 || lineWidth > 8))
    throw new IonViewArgumentError('Expected lineWidth in 1–8')
  if (action.type === 'arrow' && 'pixel' in action) {
    const [x, y] = action.pixel
    if (
      x === undefined ||
      y === undefined ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= view.cols ||
      y >= view.rows
    )
      throw new IonViewArgumentError(
        `Use zero-based pixel [column,row] with integers in 0–${view.cols - 1}, 0–${view.rows - 1}.`,
      )
    const tip = { x: x + 0.5, y: y + 0.5 }
    const { x: px, y: py } = framePoint(view, tip)
    if (px < 0 || px >= view.width || py < 0 || py >= view.height)
      throw new IonViewArgumentError(
        'Pixel outside this frame. Use a visible pixel or reset first.',
      )
    return { shape, points: [tip], color, label, lineWidth, dashed }
  }
  const points =
    'point' in action
      ? [matrixPoint(view, action.point)]
      : 'box' in action
        ? boxPoints(view, action.box)
        : action.points.map((pt) => matrixPoint(view, pt))
  if (
    shape === 'arrow' &&
    'points' in action &&
    (points.length !== 2 || (points[0]!.x === points[1]!.x && points[0]!.y === points[1]!.y))
  )
    throw new IonViewArgumentError('Use distinct arrow endpoints or supply just point [x,y].')
  if (shape === 'polygon') {
    const area = points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length]!
      return sum + p.x * q.y - q.x * p.y
    }, 0)
    if (!area) throw new IonViewArgumentError('A polygon needs at least three non-collinear points')
  }
  return { shape, points, color, label, lineWidth, dashed }
}

type Region = { target?: string; box?: number[]; padding?: number }

export function isNamedRegion(mark: Mark) {
  return mark.shape !== 'arrow' && mark.shape !== 'label' && !!mark.label
}

function checkPadding(padding: number) {
  if (!Number.isFinite(padding) || padding < 0 || padding > 1)
    throw new IonViewArgumentError('Omit padding or use 0–1 (0.08 for 8%).')
}

function regionPoints(view: Geometry, { target, box }: Region) {
  if (box && target !== undefined)
    throw new IonViewArgumentError('Received both box and target. Keep exactly one.')
  if (box) return boxPoints(view, box)
  const regions = view.marks.filter(isNamedRegion)
  const mark = regions.find((m) => m.label === target?.trim())
  if (mark) return mark.points
  if (target !== undefined && !regions.length)
    throw new IonViewArgumentError(
      'No marked region on this source. Replace target with box [left,top,right,bottom].',
    )
  const reason = target?.trim() ? 'Unknown region.' : 'Missing region.'
  const choices = regions.length
    ? ` or choose target from ${JSON.stringify(regions.map((m) => m.label))}`
    : ' in 0–1000'
  throw new IonViewArgumentError(`${reason} Use box [left,top,right,bottom]${choices}.`)
}

function fitRegion(view: Geometry, action: Extract<Action, { type: 'fit_region' }>): ViewCamera {
  const points = regionPoints(view, action)
  const { padding = 0.15 } = action
  checkPadding(padding)
  const { width, height } = view
  const fit = baseTransform(view)
  const projected = points.map((p) => framePoint(view, p, fit))
  const xs = projected.map((p) => p.x)
  const ys = projected.map((p) => p.y)
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys)
  const zoom = Math.max(
    1,
    Math.min(
      MAX_VIEW_ZOOM,
      Math.min(width / (right - left), height / (bottom - top)) / (1 + 2 * padding),
    ),
  )
  return {
    zoom,
    panX: (width - (left + right) * zoom) / 2,
    panY: (height - (top + bottom) * zoom) / 2,
  }
}

export function frameBounds<T extends Geometry>(
  view: T,
  bounds: IonBounds,
  padding = 0,
  target?: string,
): T {
  checkPadding(padding)
  const dx = bounds.width * padding,
    dy = bounds.height * padding
  // Snap outwards to whole cells; suppress numerical noise at exact grid edges.
  const left = Math.max(0, Math.floor(bounds.left - dx + 1e-8))
  const top = Math.max(0, Math.floor(bounds.top - dy + 1e-8))
  const width = Math.min(view.cols, Math.ceil(bounds.left + bounds.width + dx - 1e-8)) - left
  const height = Math.min(view.rows, Math.ceil(bounds.top + bounds.height + dy - 1e-8)) - top
  if (width <= 0 || height <= 0) throw new IonViewArgumentError('Empty crop')
  return {
    ...view,
    width,
    height,
    camera: initialCamera,
    window: {
      left,
      top,
      width,
      height,
      target,
      originalWidth: view.window?.originalWidth ?? view.width,
      originalHeight: view.window?.originalHeight ?? view.height,
    },
  }
}

export function cropView<T extends Geometry>(view: T, region: Region): T {
  const points = regionPoints(view, region)
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  const left = Math.min(...xs),
    top = Math.min(...ys)
  return frameBounds(
    view,
    { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top },
    region.padding ?? 0.08,
    region.target?.trim(),
  )
}

// Export only the visible matrix intersection, stripping viewport letterboxing.
export function visibleFrame<T extends Geometry>(view: T): T {
  const fit = viewTransform(view)
  if (
    fit.ox <= 0 &&
    fit.oy <= 0 &&
    fit.ox + fit.drawW >= view.width &&
    fit.oy + fit.drawH >= view.height
  )
    return view
  const [a, b] = boxPoints(view, [0, 0, 1000, 1000])
  if (!a || !b) throw new IonViewArgumentError('Image outside the viewport')
  return frameBounds(
    view,
    { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y },
    0,
    view.window?.target,
  )
}

export function moveView<T extends Geometry>(
  view: T,
  action: Exclude<Action, { type: 'select_ion' | 'set_display' | 'export' | 'capture' | 'trim' }>,
): T {
  let camera = view.camera
  switch (action.type) {
    case 'mark':
    case 'label':
    case 'arrow':
      return { ...view, marks: [...view.marks, createMark(view, action)] }
    case 'clear_marks': {
      const next = { ...view, marks: [] }
      if (view.window?.target) next.window = { ...view.window, target: undefined }
      return next
    }
    case 'reset': {
      const next = { ...view, camera: initialCamera, marks: [] }
      if (next.window) {
        next.width = next.window.originalWidth
        next.height = next.window.originalHeight
        delete next.window
      }
      return next
    }
    case 'crop':
      return cropView(view, action)
    case 'fit_region':
      camera = fitRegion(view, action)
      break
    case 'zoom': {
      if (action.factor < 1 || action.factor > MAX_VIEW_ZOOM)
        throw new IonViewArgumentError('Use factor 1–40.')
      const { x, y } = checkedPoint(action.center ?? [500, 500], 'center')
      camera = zoomCamera(camera, (x * view.width) / 1000, (y * view.height) / 1000, action.factor)
      break
    }
    case 'pan':
      camera = {
        ...camera,
        panX: camera.panX + (action.dx * view.width) / 1000,
        panY: camera.panY + (action.dy * view.height) / 1000,
      }
      break
  }
  const next = { ...view, camera }
  const { ox, oy, drawW, drawH } = viewTransform(next)
  if (ox >= view.width || oy >= view.height || ox + drawW <= 0 || oy + drawH <= 0)
    throw new IonViewArgumentError(
      'The whole image would leave the frame. Reduce the movement or reset.',
    )
  return next
}
