import { expect, it } from 'vitest'
import { buildIonImageStats, buildPixelSpectrumPeakWindow } from '../../../bridge/analysisContext'
import { paintIonPixels } from '@/features/vizworkbench/utils/ionScene'
import { buildLUT } from '@/shared/viz/colormapLut'

it('uses only positive finite measurements as arrow targets and keeps stable ties', () => {
  const ion = { width: 3, height: 2, mz: 123, tolerance: 0.01, matrix: new Float32Array(6) }
  expect(buildIonImageStats(ion)?.hotspots).toEqual([])
  ion.matrix.set([0, NaN, 8, 8, 0, Infinity])
  expect(buildIonImageStats(ion)?.hotspots).toEqual([
    { x: 2, y: 0, intensity: 8 },
    { x: 0, y: 1, intensity: 8 },
  ])
  ion.matrix.set([2, 5, 1, 7, 3, 9])
  expect(buildIonImageStats(ion)?.hotspots.map((h) => h.intensity)).toEqual([9, 7, 5])
})

it('matches full ranking on shallow and deep windows, including ties and missing data', () => {
  const mz = Float64Array.from({ length: 500 }, (_, i) => 300 - (i % 200))
  const intensity = Float32Array.from(mz, (_, i) => ((i * 19) % 47) - 3)
  intensity[3] = NaN
  mz[7] = Infinity
  const ps = { mz, intensity, x: 3, y: 4, pixelIndex: 50 }
  const expected = Array.from(mz, (m, i) => ({ mz: m, intensity: intensity[i]! }))
    .filter((p) => Number.isFinite(p.mz) && p.intensity > 0)
    .sort((a, b) => b.intensity - a.intensity || a.mz - b.mz)
  for (const offset of [0, 23, 103, 104, 130, 400, 600]) {
    const result = buildPixelSpectrumPeakWindow(offset, 25, ps, false)!
    expect(result.peaks).toEqual(expected.slice(offset, offset + 25))
    expect(result.window.total).toBe(expected.length)
    expect(result.all).toBeUndefined()
    const plot = buildPixelSpectrumPeakWindow(offset, 25, ps, true)!
    expect(plot.peaks).toEqual(result.peaks)
    expect(plot.all).toEqual(expected)
  }
})

it('clears the previous frame when a shorter matrix is being loaded', () => {
  const pixels = new Uint8ClampedArray(8).fill(255)
  paintIonPixels(
    pixels,
    Float32Array.of(2),
    { colormap: 'hot', gamma: 1, intensityScale: 'linear' },
    0,
    3,
    null,
    true,
  )
  expect(pixels[7]).toBe(0)
})

it('uses the workbench gamma and log transfer for the same intensity and masks empty cells', () => {
  const pixels = new Uint8ClampedArray(20)
  const lut = buildLUT('viridis')
  paintIonPixels(
    pixels,
    new Float32Array([0, 5, 15, 20, 20]),
    { colormap: 'viridis', gamma: 2, intensityScale: 'log' },
    10,
    20,
    new Uint8Array([1, 1, 1, 1, 0]),
    true,
  )
  const mid = Math.round((255 * Math.log1p(0.25 * 9)) / Math.log(10))
  expect(Array.from(pixels)).toEqual([
    10,
    10,
    15,
    0,
    ...lut[0]!,
    255,
    ...lut[mid]!,
    255,
    ...lut[255]!,
    255,
    10,
    10,
    15,
    0,
  ])
})
