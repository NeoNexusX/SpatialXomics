import { describe, expect, it } from 'vitest'
import type { IonAnnotation, Molecule } from '../../types/annotation'
import { buildComparisonCsv } from '../comparisonExport'
import {
  categorize,
  compareGroups,
  orientRatio,
  positivePercentile,
  strongerMeans,
  type IonComparison,
} from '../regionComparison'

/** Group A has 10 pixels, group B 20; one entry per ion: [mz, sumA, pixelsA, sumB, pixelsB]. */
function data(...ions: [number, number, number, number, number][]) {
  return {
    mz: Float64Array.from(ions, (ion) => ion[0]),
    sum: [Float64Array.from(ions, (ion) => ion[1]), Float64Array.from(ions, (ion) => ion[3])],
    count: [Int32Array.from(ions, (ion) => ion[2]), Int32Array.from(ions, (ion) => ion[4])],
    pixelCount: [10, 20],
  }
}

describe('compareGroups', () => {
  it('reports means and detection rates per group, strongest detection difference first', () => {
    const ions = compareGroups(data([100, 50, 10, 100, 20], [200, 0, 0, 80, 10]), 0.05, 0)
    expect(ions).toEqual([
      {
        ionIndex: 1,
        mz: 200,
        meanA: 0,
        meanB: 4,
        ratio: 0,
        detA: 0,
        detB: 0.5,
        detRatio: 0,
        presentA: false,
        presentB: true,
      },
      {
        ionIndex: 0,
        mz: 100,
        meanA: 5,
        meanB: 5,
        ratio: 1,
        detA: 1,
        detB: 1,
        detRatio: 1,
        presentA: true,
        presentB: true,
      },
    ])
  })

  it('leaves out ions below the detection rate or the intensity floor in both groups', () => {
    const scan = data([100, 50, 1, 100, 1], [200, 5, 10, 10, 20], [300, 50, 10, 1, 1])
    expect(compareGroups(scan, 0.2, 1).map((ion) => ion.mz)).toEqual([300])
  })
})

describe('categorize', () => {
  const category = (detA: number, detB: number) =>
    categorize(
      {
        ...compareGroups(data([100, 10, 10, 10, 10]), 0, 0)[0]!,
        detRatio: detA / detB,
        presentA: detA >= 0.05,
        presentB: detB >= 0.05,
      },
      1.5,
    )

  it('labels both directions the same way', () => {
    expect(category(0.5, 0.01)).toBe('a-only')
    expect(category(0.01, 0.5)).toBe('b-only')
    expect(category(0.75, 0.5)).toBe('a-enriched')
    expect(category(0.5, 0.75)).toBe('b-enriched')
    expect(category(0.7, 0.5)).toBe('shared')
    expect(category(0.5, 0.7)).toBe('shared')
  })
})

it('puts the larger side of a ratio on top', () => {
  expect(orientRatio(4)).toEqual({ value: 4, direction: 'A/B' })
  expect(orientRatio(0.25)).toEqual({ value: 4, direction: 'B/A' })
  expect(orientRatio(Infinity)).toEqual({ value: Infinity, direction: 'A/B' })
  expect(orientRatio(0)).toEqual({ value: Infinity, direction: 'B/A' })
})

it('takes the intensity floor from the positive values only', () => {
  const values = [0, 0, -1, Number.NaN, ...Array.from({ length: 20 }, (_, i) => 20 - i)]
  expect(positivePercentile(values, 0)).toBe(1)
  expect(positivePercentile(values, 10)).toBe(3)
  expect(positivePercentile([0, 0], 10)).toBe(0)
  expect(Array.from(strongerMeans(data([100, 50, 10, 200, 20])))).toEqual([10])
})

describe('buildComparisonCsv', () => {
  const ion = (ionIndex: number, mz: number, category: IonComparison['category']) =>
    ({ ionIndex, mz, category, detRatio: Infinity, ratio: 0.5 }) as IonComparison
  const annotation = (id: number, axisIndex: number) =>
    ({
      id,
      axisIndex,
      moleculeId: id,
      adduct: 'M+H',
      errPpm: 1.5,
      scores: { total: 0.9 },
      q: 0.01,
    }) as IonAnnotation
  const molecules = new Map(
    [1, 2].map((id) => [
      id,
      { id, formula: 'C6H12O6', candidates: [{ id: `HMDB${id}`, name: `Sugar, ${id}` }] },
    ]),
  ) as unknown as Map<number, Molecule>

  it('writes one row per annotation of a differing ion and never borrows a neighbour', () => {
    const { csv, count } = buildComparisonCsv(
      // Index 6 is 5 ppm away from the annotated index 5 and has no annotation of its own.
      [ion(5, 200, 'a-only'), ion(6, 200.001, 'a-enriched'), ion(7, 300, 'shared')],
      [annotation(1, 5), annotation(2, 5), annotation(1, 7)],
      molecules,
    )
    expect(count).toBe(2)
    expect(csv.split('\r\n').slice(1)).toEqual([
      'A only,"Sugar, 1","Sugar, 1",HMDB1,C6H12O6,[M+H]+,200.000000,1.500,inf,A/B,2.00,B/A,0.9000,0.0100',
      'A only,"Sugar, 2","Sugar, 2",HMDB2,C6H12O6,[M+H]+,200.000000,1.500,inf,A/B,2.00,B/A,0.9000,0.0100',
    ])
  })
})
