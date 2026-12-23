<script setup lang="ts">
/** 原始分、总分权重与贡献；空间子项只在空间评分完成后显示实测值。 */
import { computed } from 'vue'
import { t } from '@/i18n'
import {
  fmtFixed,
  fmtIntensity,
  fmtMz,
  fmtWeightPct,
} from '@/features/vizworkbench/utils/annotation/format'
import { colocScore, DEFAULT_ENGINE_CONFIG } from '@/features/vizworkbench/utils/annotation/score'
import type { IonAnnotation, ScoreWeights } from '@/features/vizworkbench/types/annotation'

const props = defineProps<{
  ion: IonAnnotation
  /** 本次运行用的总分权重（已归一化） */
  weights: ScoreWeights
}>()

const SPATIAL_WEIGHTS = DEFAULT_ENGINE_CONFIG.spatialWeights

interface ScoreRow {
  label: string
  /** null = 没有计算 */
  value: number | null
  weight: number
  sub?: boolean
}

const rows = computed<ScoreRow[]>(() => {
  const { mass, adduct, chaos, coloc, spatial } = props.ion.scores
  const w = props.weights
  return [
    { label: t('vizworkbench.annotation.massScore'), value: mass, weight: w.mass },
    { label: t('vizworkbench.annotation.adductFit'), value: adduct, weight: w.adduct },
    { label: t('vizworkbench.annotation.spatialScore'), value: spatial ?? 0, weight: w.spatial },
    {
      label: t('vizworkbench.annotation.chaosScore'),
      value: chaos,
      weight: w.spatial * SPATIAL_WEIGHTS.chaos,
      sub: true,
    },
    {
      label: t('vizworkbench.annotation.colocScore'),
      value: spatial == null ? null : colocScore(coloc),
      weight: w.spatial * SPATIAL_WEIGHTS.coloc,
      sub: true,
    },
  ]
})
</script>

<template>
  <div class="mt-3">
    <table
      class="w-full border-collapse"
      :aria-label="$t('vizworkbench.annotation.scoreBreakdown')"
    >
      <thead class="kawaru-text-68 text-base-content/50">
        <tr class="border-b border-base-content/15">
          <th class="pb-2 text-left font-normal">{{ $t('vizworkbench.annotation.scoreItem') }}</th>
          <th class="pb-2 pl-2 text-right font-normal">
            {{ $t('vizworkbench.annotation.rawScore') }}
          </th>
          <th class="pb-2 pl-2 text-right font-normal">
            {{ $t('vizworkbench.annotation.totalWeight') }}
          </th>
          <th class="pb-2 pl-2 text-right font-normal">
            {{ $t('vizworkbench.annotation.scoreContribution') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.label"
          :class="row.sub ? 'kawaru-text-68 text-base-content/60' : ''"
        >
          <td class="py-1.5" :class="row.sub ? 'pl-3' : ''">{{ row.label }}</td>
          <td class="py-1.5 pl-2 text-right font-mono">
            {{ fmtFixed(row.value, 3) }}
          </td>
          <td class="py-1.5 pl-2 text-right font-mono">{{ fmtWeightPct(row.weight) }}</td>
          <td class="py-1.5 pl-2 text-right font-mono">
            {{ fmtFixed(row.value == null ? null : row.value * row.weight, 3) }}
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr class="border-t border-base-content/15 font-semibold">
          <td colspan="3" class="pt-2">{{ $t('vizworkbench.annotation.totalScore') }}</td>
          <td class="pt-2 pl-2 text-right font-mono">{{ fmtFixed(ion.scores.total, 3) }}</td>
        </tr>
        <tr>
          <td colspan="4" class="pt-2">
            <div
              class="flex flex-wrap gap-x-4 gap-y-1 font-mono kawaru-text-68 text-base-content/50"
            >
              <span>{{ $t('vizworkbench.annotation.measured', { mz: fmtMz(ion.obsMz) }) }}</span>
              <span>{{
                $t('vizworkbench.annotation.theoretical', { mz: fmtMz(ion.theoMz) })
              }}</span>
              <span v-if="Number.isFinite(ion.intensity)">
                {{ $t('vizworkbench.annotation.intensity') }} {{ fmtIntensity(ion.intensity) }}
              </span>
            </div>
          </td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>
