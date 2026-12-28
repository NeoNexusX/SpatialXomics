import { describe, expect, it } from 'vitest'
import {
  buildSpectrumChartData,
  centerZoomWindow,
  clampZoomWindow,
  thinToWidth,
  type ChartPoint,
} from '../spectrumChartData'

describe('buildSpectrumChartData', () => {
  const mz = new Float64Array([100, 200, 300, 400, 500])
  const intensity = new Float32Array([5, 0, Number.NaN, 7, Number.POSITIVE_INFINITY])

  it('drops zeros and non-finite values for bar (centroid) spectra', () => {
    expect(buildSpectrumChartData(mz, intensity, false)).toEqual([
      [100, 5],
      [400, 7],
    ])
  })

  it('keeps zeros for line (profile) spectra but still drops non-finite values', () => {
    expect(buildSpectrumChartData(mz, intensity, true)).toEqual([
      [100, 5],
      [200, 0],
      [400, 7],
    ])
  })

  it('stops at the shorter array when lengths differ', () => {
    expect(buildSpectrumChartData(mz, new Float32Array([1, 2]), false)).toEqual([
      [100, 1],
      [200, 2],
    ])
  })
})

describe('thinToWidth', () => {
  it('keeps the highest point of every equal m/z slice and fills empty slices with zero', () => {
    const data: ChartPoint[] = [
      [100, 1],
      [101, 9],
      [102, 2],
      [180, 5],
      [200, 3],
    ]
    expect(thinToWidth(data, 4)).toEqual([
      [101, 9],
      [125, 0],
      [150, 0],
      [180, 5],
    ])
  })

  it('returns a spectrum without any m/z span as it is', () => {
    const single: ChartPoint[] = [[100, 1]]
    expect(thinToWidth(single, 50)).toBe(single)
  })
})

describe('zoom window', () => {
  const data: ChartPoint[] = [
    [100, 1],
    [200, 1],
  ]

  it('is clamped to the new spectrum and dropped when they do not overlap', () => {
    expect(clampZoomWindow([90, 150], data)).toEqual([100, 150])
    expect(clampZoomWindow([20, 80], data)).toBeNull()
    expect(clampZoomWindow(null, data)).toBeNull()
  })

  it('moves to an m/z without changing its width or leaving the spectrum', () => {
    expect(centerZoomWindow([110, 130], 160, data)).toEqual([150, 170])
    expect(centerZoomWindow([110, 130], 101, data)).toEqual([100, 120])
    expect(centerZoomWindow([110, 130], 199, data)).toEqual([180, 200])
  })
})
