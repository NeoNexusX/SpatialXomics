import { describe, it, expect } from 'vitest'
import { initialCamera } from '@/features/vizworkbench/utils/fitTransform'
import { acquiredBounds } from '@/features/vizworkbench/utils/ionBounds'
import {
  frameBounds,
  gridExtent,
  cropView,
  visibleFrame,
  moveView,
  viewTransform,
  type Geometry,
} from '../geometry'

const view: Geometry = {
  width: 1000,
  height: 500,
  cols: 100,
  rows: 50,
  camera: initialCamera,
  marks: [],
}
const box = [270, 270, 730, 730]

describe('ion view geometry', () => {
  it('accepts the rounded grid edge reported to the model', () => {
    const odd = { ...view, width: 301, height: 301 }
    const [left] = gridExtent(odd)
    const arrow = moveView(odd, { type: 'arrow', point: [left!, 500] })
    expect(arrow.marks[0]?.points[0]?.x).toBeCloseTo(0)
  })

  it('inverts image padding and camera in the current frame without rounding to cells', () => {
    const mark = moveView(view, { type: 'mark', shape: 'rectangle', box, label: 'A' })
    // The workbench floors the drawn dimensions to 919×459 in this case.
    // Test the projected positions, including the fractional cell offsets.
    const [start, end] = mark.marks[0]!.points
    expect(start!.x).toBeCloseTo((230 * 100) / 919)
    expect(start!.y).toBeCloseTo((115 * 50) / 459)
    expect(end!.x).toBeCloseTo((690 * 100) / 919)
    expect(end!.y).toBeCloseTo((345 * 50) / 459)
    const zoom = moveView(mark, { type: 'zoom', factor: 2 })
    const pan = moveView(zoom, { type: 'pan', dx: 23, dy: 46 })
    const labelled = moveView(pan, { type: 'label', point: [523, 546], label: 'center' })
    const point = labelled.marks[1]!.points[0]!
    expect(point.x).toBeCloseTo((start!.x + end!.x) / 2)
    expect(point.y).toBeCloseTo((start!.y + end!.y) / 2)
    expect(labelled.marks[0]).toEqual(mark.marks[0])
    expect(mark.marks).toHaveLength(1)
    expect(view.marks).toEqual([])
    expect(moveView(labelled, { type: 'reset' })).toEqual(view)
    expect(moveView(labelled, { type: 'clear_marks' }).camera).toEqual(pan.camera)
  })

  it('fits by label even after moving away, with the requested per-side padding', () => {
    const marked = moveView(view, { type: 'mark', shape: 'ellipse', label: 'A', box })
    const shifted = moveView(marked, { type: 'pan', dx: 500, dy: 0 })
    const fitted = moveView(shifted, { type: 'fit_region', target: 'A', padding: 0.25 })
    const direct = moveView(view, { type: 'fit_region', box, padding: 0.25 })
    expect(fitted.camera).toEqual(direct.camera)
    const fit = viewTransform(fitted)
    const [a, b] = fitted.marks[0]!.points
    expect(fit.ox + (fit.drawW * (a!.x + b!.x)) / 2 / view.cols).toBeCloseTo(500)
    expect(fit.oy + (fit.drawH * (a!.y + b!.y)) / 2 / view.rows).toBeCloseTo(250)
    expect((fit.drawW * (b!.x - a!.x)) / view.cols).toBeCloseTo(1000 / 1.5)
    expect(moveView(view, { type: 'fit_region', box: [500, 500, 501, 501] }).camera.zoom).toBe(40)
  })

  it('fits polygon bounds, and does not treat arrows or the margins as regions', () => {
    const marked = moveView(view, {
      type: 'mark',
      shape: 'polygon',
      points: [
        [270, 270],
        [730, 270],
        [500, 730],
      ],
      label: 'P',
    })
    const arrow = moveView(marked, {
      type: 'arrow',
      points: [
        [200, 200],
        [500, 500],
      ],
      label: 'arrow',
    })
    expect(moveView(arrow, { type: 'fit_region', target: 'P' }).camera).toEqual(
      moveView(view, { type: 'fit_region', box }).camera,
    )
    expect(() => moveView(arrow, { type: 'fit_region', target: 'arrow' })).toThrow(/region/)
    expect(() => moveView(arrow, { type: 'mark', shape: 'ellipse', label: 'P', box })).toThrow(
      /Duplicate/,
    )
    expect(() =>
      moveView(view, {
        type: 'mark',
        shape: 'polygon',
        points: [
          [300, 300],
          [500, 500],
        ],
      }),
    ).toThrow(/polygon/)
    expect(() => moveView(view, { type: 'fit_region', box: [0, 0, 20, 20] })).toThrow(/outside/)
    expect(() => moveView(view, { type: 'pan', dx: 1000, dy: 0 })).toThrow(/whole image/)
    expect(() => moveView(view, { type: 'label', point: [-1, 0], label: 'X' })).toThrow(/0–1000/)
    expect(() => moveView(view, { type: 'label', point: [20, 20], label: 'X' })).toThrow(/margin/)
    expect(() =>
      moveView(view, { type: 'label', point: [300, 300], label: 'X', color: 'red' }),
    ).toThrow(/color/)
  })
})

describe('matrix crops', () => {
  const full = frameBounds(
    { ...view, cols: 200, rows: 120 },
    { left: 0, top: 0, width: 200, height: 120 },
  )
  it.each([
    { box: [260, 350, 740, 650], left: 52, top: 42, width: 96, height: 36 },
    { box: [450, 200, 550, 800], left: 90, top: 24, width: 20, height: 72 },
  ])('uses the selected $width × $height cells regardless of panel shape', ({ box, ...bounds }) => {
    const marked = moveView(full, { type: 'mark', shape: 'rectangle', label: 'A', box })
    const detail = cropView(marked, { target: 'A', padding: 0 })
    expect(detail.window).toMatchObject({ ...bounds, target: 'A' })
    expect(detail).toMatchObject({ width: bounds.width, height: bounds.height })
    expect(
      moveView(detail, { type: 'arrow', point: [500, 500], dashed: true, lineWidth: 4 }).marks[1],
    ).toMatchObject({
      points: [{ x: 100, y: 60 }],
      dashed: true,
      lineWidth: 4,
    })
    expect(moveView(detail, { type: 'arrow', pixel: [100, 60] }).marks[1]?.points).toEqual([
      { x: 100.5, y: 60.5 },
    ])
    expect(() => moveView(detail, { type: 'arrow', pixel: [0, 0] })).toThrow(/outside/)
    expect(moveView(detail, { type: 'reset' })).toEqual({ ...view, cols: 200, rows: 120 })
    expect(marked.window).toEqual(full.window)
  })

  it('snaps padded edges outwards, clips to the matrix and strips viewport margins', () => {
    expect(cropView(full, { box: [0, 0, 100, 100] }).window).toMatchObject({
      left: 0,
      top: 0,
      width: 22,
      height: 13,
    })
    expect(visibleFrame({ ...view, width: 1200, height: 100 })).toMatchObject({
      width: 100,
      height: 50,
    })
    expect(() => cropView(full, { box, target: 'A' })).toThrow(/exactly one/)
    expect(() => moveView(full, { type: 'arrow', pixel: [1.5, 2] })).toThrow(/zero-based/)
    expect(() => moveView(full, { type: 'arrow', point: [200, 200], lineWidth: 0 })).toThrow(
      /lineWidth/,
    )
  })

  it('trims only empty mask margins and intersects acquisition with the ROI', () => {
    const mask = new Uint8Array([0, 1, 1, 0, 0, 0, 1, 0])
    expect(acquiredBounds(4, 2)).toEqual({ left: 0, top: 0, width: 4, height: 2 })
    expect(acquiredBounds(4, 2, mask)).toEqual({ left: 1, top: 0, width: 2, height: 2 })
    expect(acquiredBounds(4, 2, mask, new Uint8Array([1, 0, 0, 0, 0, 0, 1, 0]))).toEqual({
      left: 2,
      top: 1,
      width: 1,
      height: 1,
    })
    expect(() => acquiredBounds(4, 2, mask, new Uint8Array(8))).toThrow(/No acquired/)
    expect(() => acquiredBounds(4, 3, mask)).toThrow(/dimensions/)
  })
})
