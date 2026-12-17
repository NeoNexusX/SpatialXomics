<script setup lang="ts">
/**
 * Compare regions control panel.
 *
 * Lets the user pick two region GROUPS (each a set of KMeans clusters and/or
 * ROIs combined by mask union), set filtering thresholds, and kick off the
 * comparison scan. Collapsible like the results table so the user can
 * reclaim vertical space once configured.
 */
import { computed } from 'vue'
import SvgIcon from '@/shared/components/SvgIcon.vue'
import SectionHelp from '@/features/vizworkbench/components/SectionHelp.vue'
import type { Region } from '@/features/vizworkbench/utils/region'
import { rgbCss, type RGB } from '@/features/vizworkbench/utils/regionPalette'
import { formatBytes } from '@/shared/utils/format'

const props = defineProps<{
  regions: Region[]
  spectrumMode?: string
  regionAIds: string[]
  regionBIds: string[]
  minDetectionRate: number
  noiseFloorPercentile: number
  /** Detection-rate ratio that counts as "enriched". Display-time only —
   *  adjusting it re-labels existing results without re-scanning. */
  enrichmentRatio: number
  comparing: boolean
  progress: number
  /** Estimated download of the running comparison (bytes), once known. */
  downloadBytes?: number | null
  /** Set while a large download waits for the user to confirm it. */
  pendingDownload?: { bytes: number } | null
  error: string | null
  canCompare: boolean
  /** Identity colors of groups A/B (first member's color; gray when empty). */
  colorA: RGB
  colorB: RGB
  /** Shared expand state - opening either panel opens both. */
  expanded: boolean
}>()

const emit = defineEmits<{
  (e: 'update:regionAIds', v: string[]): void
  (e: 'update:regionBIds', v: string[]): void
  (e: 'update:minDetectionRate', v: number): void
  (e: 'update:noiseFloorPercentile', v: number): void
  (e: 'update:enrichmentRatio', v: number): void
  (e: 'update:expanded', v: boolean): void
  (e: 'compare'): void
  (e: 'cancel'): void
  (e: 'confirmDownload'): void
}>()

function toggle() {
  emit('update:expanded', !props.expanded)
}

const noRegions = computed(() => props.regions.length < 2)
const isCentroid = computed(() => props.spectrumMode === 'centroid')
const isComparisonAvailable = computed(() => isCentroid.value)
const colorACss = computed(() => rgbCss(props.colorA))
const colorBCss = computed(() => rgbCss(props.colorB))

function toggleRegion(side: 'a' | 'b', value: string, checked: boolean) {
  const current = [...(side === 'a' ? props.regionAIds : props.regionBIds)]
  const idx = current.indexOf(value)
  if (checked && idx === -1) current.push(value)
  if (!checked && idx !== -1) current.splice(idx, 1)
  if (side === 'a') emit('update:regionAIds', current)
  else emit('update:regionBIds', current)
}

/** A region already checked on the other side is disabled here (a region
 *  may not participate in both groups). */
function isDisabled(side: 'a' | 'b', value: string): boolean {
  if (props.comparing) return true
  return (side === 'a' ? props.regionBIds : props.regionAIds).includes(value)
}

function onDetectionRate(e: Event) {
  emit('update:minDetectionRate', Number((e.target as HTMLInputElement).value))
}
function onNoiseFloor(e: Event) {
  emit('update:noiseFloorPercentile', Number((e.target as HTMLInputElement).value))
}
function onEnrichmentRatio(e: Event) {
  emit('update:enrichmentRatio', Number((e.target as HTMLInputElement).value))
}
</script>

<template>
  <div class="rounded-xl border-2 border-base-content/30 bg-base-100 overflow-hidden flex flex-col">
    <!-- Collapsible header bar: the whole strip is the toggle (side panel, collapsed state) -->
    <div class="flex items-center">
      <h2 class="min-w-0 flex-1 kawaru-text-87 font-semibold text-base-content">
        <button
          type="button"
          class="flex w-full items-center gap-2 px-3 py-2 text-left cursor-pointer hover:bg-base-200/60 select-none"
          :aria-expanded="expanded"
          @click.stop="toggle"
        >
          <SvgIcon
            :type="expanded ? 'chevron_down' : 'chevron_right'"
            class="text-base-content/60"
          />
          {{ $t('vizworkbench.compare.title') }}
          <span
            v-if="!expanded && comparing"
            class="ml-auto flex items-center gap-1 font-normal text-base-content/50"
          >
            <span class="loading loading-spinner loading-xs"></span>
            {{ progress }}%
          </span>
        </button>
      </h2>
      <SectionHelp
        v-if="isComparisonAvailable && !noRegions"
        class="mr-2"
        :label="$t('vizworkbench.compare.title')"
      >
        {{ $t('vizworkbench.compare.unionHint') }}
      </SectionHelp>
    </div>

    <!-- Expanded content (side panel, expanded state) -->
    <div v-if="expanded" class="px-3 pb-2.5 space-y-2">
      <div
        v-if="!isComparisonAvailable"
        class="text-base-content/60 leading-relaxed kawaru-text-87"
      >
        {{ $t('vizworkbench.compare.centroidOnly') }}
      </div>
      <!-- No regions hint -->
      <div v-else-if="noRegions" class="text-base-content/50 leading-relaxed kawaru-text-87">
        {{ $t('vizworkbench.compare.noRegions') }}
      </div>

      <!-- Region group selectors (multi-select checkboxes) -->
      <template v-else-if="isComparisonAvailable">
        <div class="space-y-1.5">
          <div v-for="side in ['a', 'b'] as const" :key="side" class="flex items-center gap-2">
            <span
              class="w-7 h-7 rounded-full shrink-0 flex items-center justify-center kawaru-text-81 text-white font-bold"
              :style="{ backgroundColor: side === 'a' ? colorACss : colorBCss }"
              >{{ side.toUpperCase() }}</span
            >
            <div
              class="flex-1 min-w-0 max-h-28 overflow-y-auto rounded-md border border-base-300 px-2 py-1 space-y-0.5"
            >
              <label
                v-for="r in regions"
                :key="r.id"
                class="flex items-center gap-1.5 cursor-pointer"
                :class="
                  isDisabled(side, r.id) ? 'opacity-40 cursor-not-allowed' : 'hover:bg-base-200/60'
                "
              >
                <input
                  type="checkbox"
                  class="checkbox checkbox-xs"
                  :checked="(side === 'a' ? regionAIds : regionBIds).includes(r.id)"
                  :disabled="isDisabled(side, r.id)"
                  @change="toggleRegion(side, r.id, ($event.target as HTMLInputElement).checked)"
                />
                <span
                  class="w-2.5 h-2.5 rounded-sm shrink-0 border border-base-content/30"
                  :style="{ backgroundColor: r.color }"
                ></span>
                <span class="truncate">{{ r.label }}</span>
              </label>
            </div>
          </div>
        </div>

        <!-- Detection rate slider -->
        <div class="space-y-0.5">
          <div class="flex items-center justify-between text-base-content/60">
            <span>{{ $t('vizworkbench.compare.minDetectionRate') }}</span>
            <span class="font-mono text-base-content">{{ minDetectionRate }}%</span>
          </div>
          <input
            type="range"
            min="1"
            max="50"
            :value="minDetectionRate"
            class="range range-xs range-primary"
            :disabled="comparing"
            @input="onDetectionRate"
          />
        </div>

        <!-- Noise floor (intensity percentile) slider -->
        <div class="space-y-0.5">
          <div class="flex items-center justify-between text-base-content/60">
            <span>{{ $t('vizworkbench.compare.intensityThreshold') }}</span>
            <span class="font-mono text-base-content">{{ noiseFloorPercentile }}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="20"
            :value="noiseFloorPercentile"
            class="range range-xs range-primary"
            :disabled="comparing"
            @input="onNoiseFloor"
          />
        </div>

        <!-- Enrichment ratio (detection-rate ratio). Display-time only:
             re-labels existing results, never re-scans. -->
        <div class="space-y-0.5">
          <div class="flex items-center justify-between text-base-content/60">
            <span>{{ $t('vizworkbench.compare.enrichmentRatio') }}</span>
            <span class="font-mono text-base-content">{{ enrichmentRatio }}×</span>
          </div>
          <input
            type="range"
            min="1.1"
            max="4"
            step="0.1"
            :value="enrichmentRatio"
            class="range range-xs range-primary"
            @input="onEnrichmentRatio"
          />
        </div>

        <!-- Large download: wait for the user before scanning (Cancel below declines) -->
        <div
          v-if="comparing && pendingDownload"
          class="flex items-center justify-between gap-2 text-base-content/70"
        >
          <span>
            {{ $t('vizworkbench.compare.largeDownload', { size: formatBytes(pendingDownload.bytes) }) }}
          </span>
          <button
            class="btn btn-xs btn-primary shrink-0 kawaru-text-75"
            @click="emit('confirmDownload')"
          >
            {{ $t('vizworkbench.compare.continueDownload') }}
          </button>
        </div>

        <!-- Progress bar -->
        <div v-else-if="comparing" class="space-y-1">
          <div class="flex items-center justify-between text-base-content/60">
            <span class="flex items-center gap-1.5">
              <span class="loading loading-spinner loading-xs"></span>
              {{ $t('vizworkbench.compare.scanning') }}
            </span>
            <span class="font-mono">
              <template v-if="downloadBytes">
                {{ $t('vizworkbench.compare.downloadSize', { size: formatBytes(downloadBytes) }) }} ·
              </template>
              {{ progress }}%
            </span>
          </div>
          <progress class="progress progress-primary w-full" :value="progress" max="100"></progress>
        </div>

        <!-- Error -->
        <div v-if="error" class="text-error flex items-start gap-1.5">
          <SvgIcon type="error" class="shrink-0 mt-0.5" />
          <span>{{ error }}</span>
        </div>

        <!-- Actions -->
        <div class="flex gap-2">
          <button
            v-if="!comparing"
            class="btn btn-sm btn-primary flex-1 gap-1.5 kawaru-text-75"
            :disabled="!canCompare"
            @click="emit('compare')"
          >
            <SvgIcon type="scale" />
            {{ $t('vizworkbench.compare.compare') }}
          </button>
          <button
            v-else
            class="btn btn-sm btn-outline flex-1 gap-1.5 kawaru-text-75"
            @click="emit('cancel')"
          >
            <SvgIcon type="close" />
            {{ $t('common.action.cancel') }}
          </button>
        </div>
      </template>
    </div>

    <div v-if="expanded" class="mt-3 border-t border-base-300 pt-3">
      <slot name="preview" />
    </div>
  </div>
</template>
