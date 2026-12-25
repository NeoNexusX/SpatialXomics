import { createIonRenderer, type IonScene } from '@/features/vizworkbench/utils/ionScene'
import { MAX_IMAGE_BYTES } from '../../utils/imageFile'
import { blobDataUrl } from '../../utils/readBlob'
import type { ToolImage } from '../llm'
import { framePoint, viewTransform, type Geometry } from './geometry'

interface Position {
  x: number
  y: number
}
interface Rect extends Position {
  w: number
  h: number
}

function overlap(a: Rect, b: Rect) {
  return (
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  )
}

// Prefer clear label space and keep arrow shafts away from earlier annotations.
function freePosition<T extends Rect>(options: T[], occupied: Rect[], frame: Rect) {
  const score = (r: Rect) =>
    Math.max(0, r.w * r.h - overlap(r, frame)) * 4 +
    occupied.reduce((sum, b) => sum + overlap(r, b), 0)
  return options.reduce((a, b) => (score(b) + 0.001 < score(a) ? b : a))
}

function automaticTail(tip: Position, unit: number, occupied: Rect[], frame: Rect) {
  const length = Math.min(72 * unit, frame.w * 0.28, frame.h * 0.38)
  const options = [1, 5, 7, 3, 0, 4, 2, 6].map((n) => {
    const dx = length * Math.cos((n * Math.PI) / 4),
      dy = length * Math.sin((n * Math.PI) / 4)
    return {
      x: tip.x + Math.min(dx, 0) - unit,
      y: tip.y + Math.min(dy, 0) - unit,
      w: Math.abs(dx) + 2 * unit,
      h: Math.abs(dy) + 2 * unit,
      tail: { x: tip.x + dx, y: tip.y + dy },
    }
  })
  return freePosition(options, occupied, frame).tail
}

function drawMarks(ctx: CanvasRenderingContext2D, view: Geometry) {
  const { width, height } = ctx.canvas
  const unit = Math.max(0.6, Math.max(width, height) / 640)
  const fit = viewTransform(view)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.font = `600 ${Math.round(unit * 13)}px sans-serif`
  ctx.textBaseline = 'middle'
  const occupied: Rect[] = []
  const frame = { x: 0, y: 0, w: width, h: height }
  let drawn = false
  for (const mark of view.marks) {
    if (view.window?.target && mark.label === view.window.target) continue
    const points = mark.points.map((p) => {
      const { x, y } = framePoint(view, p, fit)
      return { x: (x * width) / view.width, y: (y * height) / view.height }
    })
    if (mark.shape === 'arrow') {
      const tip = points[points.length - 1]!
      if (tip.x < 0 || tip.y < 0 || tip.x > width || tip.y > height) continue
      if (points.length === 1) points.unshift(automaticTail(tip, unit, occupied, frame))
    }
    const first = points[0]!
    const end = points[1]!
    const left = Math.min(...points.map((p) => p.x)),
      top = Math.min(...points.map((p) => p.y))
    if (
      left > width ||
      top > height ||
      points.every((p) => p.x < 0) ||
      points.every((p) => p.y < 0)
    )
      continue
    drawn = true
    ctx.beginPath()
    switch (mark.shape) {
      case 'rectangle':
        ctx.rect(first.x, first.y, end.x - first.x, end.y - first.y)
        break
      case 'ellipse':
        ctx.ellipse(
          (first.x + end.x) / 2,
          (first.y + end.y) / 2,
          (end.x - first.x) / 2,
          (end.y - first.y) / 2,
          0,
          0,
          Math.PI * 2,
        )
        break
      case 'polygon':
        ctx.moveTo(first.x, first.y)
        for (const p of points.slice(1)) ctx.lineTo(p.x, p.y)
        ctx.closePath()
        break
      case 'arrow': {
        ctx.moveTo(first.x, first.y)
        ctx.lineTo(end.x, end.y)
        occupied.push({
          x: left - unit,
          y: top - unit,
          w: Math.abs(end.x - first.x) + 2 * unit,
          h: Math.abs(end.y - first.y) + 2 * unit,
        })
        const angle = Math.atan2(end.y - first.y, end.x - first.x)
        for (const diff of [-0.45, 0.45]) {
          ctx.moveTo(end.x, end.y)
          ctx.lineTo(
            end.x - 11 * unit * Math.cos(angle + diff),
            end.y - 11 * unit * Math.sin(angle + diff),
          )
        }
        break
      }
    }
    const stroke = (mark.lineWidth ?? 2) * unit
    ctx.setLineDash(mark.dashed ? [7 * unit, 4 * unit] : [])
    ctx.lineWidth = stroke + 2 * unit
    ctx.strokeStyle = '#000a'
    ctx.stroke()
    ctx.lineWidth = stroke
    ctx.strokeStyle = mark.color
    ctx.stroke()
    if (!mark.label) continue
    const w = Math.min(width, ctx.measureText(mark.label).width + 10 * unit)
    const h = 20 * unit
    const anchor = mark.shape === 'arrow' ? first : { x: left, y: top }
    const right = Math.max(...points.map((p) => p.x)),
      bottom = Math.max(...points.map((p) => p.y))
    const gap = 3 * unit
    const proposed = freePosition(
      [
        { x: anchor.x, y: anchor.y - h - gap, w, h },
        { x: anchor.x - w - gap, y: anchor.y, w, h },
        { x: right + gap, y: anchor.y, w, h },
        { x: anchor.x, y: bottom + gap, w, h },
        { x: anchor.x + gap, y: anchor.y + gap, w, h },
      ],
      occupied,
      frame,
    )
    const x = Math.max(0, Math.min(width - w, proposed.x))
    const y = Math.max(0, Math.min(height - h, proposed.y))
    occupied.push({ x, y, w, h })
    ctx.fillStyle = '#09090b'
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = mark.color
    ctx.fillRect(x, y, 2 * unit, h)
    ctx.fillStyle = '#fff'
    ctx.fillText(mark.label, x + 6 * unit, y + h / 2, Math.max(1, w - 9 * unit))
  }
  return drawn
}

async function encode(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  signal.throwIfAborted()
  if (!blob) throw new Error('Cannot encode ion view PNG')
  if (blob.size > MAX_IMAGE_BYTES)
    throw new Error('PNG exceeds 2 MiB. Retry with a smaller width, e.g. 640.')
  const url = await blobDataUrl(blob)
  signal.throwIfAborted()
  return url
}

export function createViewRenderer() {
  const renderer = createIonRenderer()
  const canvas = document.createElement('canvas')
  function draw(scene: IonScene, view: Geometry, size: number) {
    const ratio = size / Math.max(view.width, view.height)
    canvas.width = Math.max(1, Math.round(view.width * ratio))
    canvas.height = Math.max(1, Math.round(view.height * ratio))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas is unavailable')
    ctx.save()
    ctx.scale(canvas.width / view.width, canvas.height / view.height)
    renderer.drawScene(ctx, scene, view.width, view.height, false, viewTransform(view))
    ctx.restore()
    return ctx
  }
  return {
    async export(
      scene: IonScene,
      view: Geometry,
      size: number,
      label: string,
      signal: AbortSignal,
      saveClean: boolean,
    ): Promise<ToolImage> {
      // planOutput has already checked size against 256–1536 px.
      const ctx = draw(scene, view, size)
      const { width, height } = canvas
      const clean = saveClean && view.marks.length ? await encode(canvas, signal) : undefined
      const marked = drawMarks(ctx, view)
      const dataUrl = !marked && clean ? clean : await encode(canvas, signal)
      const cleanDataUrl = marked ? clean : undefined
      return {
        mime: 'image/png',
        dataUrl,
        width,
        height,
        label,
        ...(cleanDataUrl ? { cleanDataUrl } : {}),
      }
    },
    dispose() {
      renderer.dispose()
      canvas.width = canvas.height = 0
    },
  }
}
