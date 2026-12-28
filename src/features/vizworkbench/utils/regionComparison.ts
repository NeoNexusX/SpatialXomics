/** Per-ion statistics of the two groups of a region comparison, and the labels drawn from them. */

import type { RegionComparisonData } from '@/services/zarr/zarrStore'

export type ComparisonCategory = 'a-only' | 'b-only' | 'a-enriched' | 'b-enriched' | 'shared'

export interface IonStats {
  /** Position on the shared m/z axis; the bin number for processed data. */
  ionIndex: number
  mz: number
  meanA: number
  meanB: number
  /** meanA / meanB: Infinity when only A has signal, 0 when only B has. */
  ratio: number
  /** Detection rates (0-1). */
  detA: number
  detB: number
  /** detA / detB, oriented like `ratio`. */
  detRatio: number
  /** Whether the detection rate reaches the minimum the scan was run with. */
  presentA: boolean
  presentB: boolean
}

export interface IonComparison extends IonStats {
  category: ComparisonCategory
}

/** Distance of a ratio from 1 in either direction; infinite when only one side has signal. */
export function ratioStrength(ratio: number): number {
  return Math.abs(Math.log2(ratio))
}

/** A ratio with its larger side on top: always >= 1, with the direction given separately. */
export function orientRatio(ratio: number): { value: number; direction: 'A/B' | 'B/A' } {
  return ratio >= 1 ? { value: ratio, direction: 'A/B' } : { value: 1 / ratio, direction: 'B/A' }
}

/** `enrichment` is the detection-rate ratio from which an ion counts as enriched. */
export function categorize(ion: IonStats, enrichment: number): ComparisonCategory {
  if (!ion.presentB) return 'a-only'
  if (!ion.presentA) return 'b-only'
  const { value, direction } = orientRatio(ion.detRatio)
  if (value < enrichment) return 'shared'
  return direction === 'A/B' ? 'a-enriched' : 'b-enriched'
}

/** The value below which `percent` % of the positive values lie. */
export function positivePercentile(values: ArrayLike<number>, percent: number): number {
  const positive = Float64Array.from(values)
    .filter((value) => value > 0 && Number.isFinite(value))
    .sort()
  return positive[Math.floor((positive.length * percent) / 100)] ?? 0
}

/** The higher of the two group means of every bin. */
export function strongerMeans({ mz, sum, pixelCount }: RegionComparisonData): Float64Array {
  return Float64Array.from(mz, (_, i) =>
    Math.max(sum[0]![i]! / pixelCount[0]!, sum[1]![i]! / pixelCount[1]!),
  )
}

/**
 * Statistics of the ions that reach the minimum detection rate (0-1) and the intensity floor in at
 * least one group, strongest difference in detection first.
 */
export function compareGroups(
  { mz, sum, count, pixelCount }: RegionComparisonData,
  minDetection: number,
  floor: number,
): IonStats[] {
  const ions: IonStats[] = []
  for (let i = 0; i < mz.length; i++) {
    const detA = count[0]![i]! / pixelCount[0]!
    const detB = count[1]![i]! / pixelCount[1]!
    const presentA = detA >= minDetection
    const presentB = detB >= minDetection
    if (!presentA && !presentB) continue
    const meanA = sum[0]![i]! / pixelCount[0]!
    const meanB = sum[1]![i]! / pixelCount[1]!
    if (meanA < floor && meanB < floor) continue
    ions.push({
      ionIndex: i,
      mz: mz[i]!,
      meanA,
      meanB,
      ratio: meanA / meanB,
      detA,
      detB,
      detRatio: detA / detB,
      presentA,
      presentB,
    })
  }
  return ions.sort((a, b) => ratioStrength(b.detRatio) - ratioStrength(a.detRatio) || 0)
}
