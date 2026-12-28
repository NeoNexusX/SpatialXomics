/** 区域比较的 CSV 导出：两组有差异（非 shared）且注释到的离子，一个峰有多个注释时各占一行。 */

import type { IonAnnotation, Molecule } from '@/features/vizworkbench/types/annotation'
import { toCsv } from '@/features/vizworkbench/utils/annotation/csv'
import {
  adductLabel,
  candidateCells,
  csvNumber,
  moleculeName,
} from '@/features/vizworkbench/utils/annotation/format'
import {
  orientRatio,
  type ComparisonCategory,
  type IonComparison,
} from '@/features/vizworkbench/utils/regionComparison'

const CSV_HEADER = [
  'Category',
  'Name',
  'Candidates',
  'Candidate IDs',
  'Formula',
  'Adduct',
  'm/z',
  'Error (ppm)',
  'Det ratio',
  'Det direction',
  'Int ratio',
  'Int direction',
  'Total score',
  'q',
]

const CATEGORY_LABEL: Record<ComparisonCategory, string> = {
  'a-only': 'A only',
  'b-only': 'B only',
  'a-enriched': 'A enriched',
  'b-enriched': 'B enriched',
  shared: 'Shared',
}

/** 比值和方向两列，与表格同口径：较大的一方做分子 */
function ratioCells(ratio: number): [string, string] {
  const { value, direction } = orientRatio(ratio)
  return [Number.isFinite(value) ? value.toFixed(2) : 'inf', direction]
}

/** 离子与注释都用平均谱的轴下标，按下标对应 */
export function buildComparisonCsv(
  results: IonComparison[],
  annotations: IonAnnotation[],
  molecules: Map<number, Molecule>,
): { csv: string; count: number } {
  const byAxis = new Map<number, IonAnnotation[]>()
  for (const annotation of annotations) {
    const samePeak = byAxis.get(annotation.axisIndex)
    if (samePeak) samePeak.push(annotation)
    else byAxis.set(annotation.axisIndex, [annotation])
  }

  const rows = results
    .filter((ion) => ion.category !== 'shared')
    .flatMap((ion) =>
      (byAxis.get(ion.ionIndex) ?? []).map((annotation) => {
        const molecule = molecules.get(annotation.moleculeId)
        return [
          CATEGORY_LABEL[ion.category],
          moleculeName(molecule),
          ...candidateCells(molecule),
          molecule?.formula ?? '',
          adductLabel(annotation.adduct),
          csvNumber(ion.mz, 6),
          csvNumber(annotation.errPpm, 3),
          ...ratioCells(ion.detRatio),
          ...ratioCells(ion.ratio),
          csvNumber(annotation.scores.total, 4),
          csvNumber(annotation.q, 4),
        ]
      }),
    )
  return { csv: toCsv([CSV_HEADER, ...rows]), count: rows.length }
}
