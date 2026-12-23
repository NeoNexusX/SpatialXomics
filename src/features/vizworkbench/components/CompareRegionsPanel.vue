<script setup lang="ts">
/** Picks the two groups of regions, sets the thresholds and runs the comparison. */
import { computed } from 'vue'
import ComparisonCard from '@/features/vizworkbench/components/ComparisonCard.vue'
import RegionPreviewThumbnail from '@/features/vizworkbench/components/RegionPreviewThumbnail.vue'
import SectionHelp from '@/features/vizworkbench/components/SectionHelp.vue'
import type {
  GroupSide,
  RegionComparison,
} from '@/features/vizworkbench/composables/useRegionComparison'
import type { Region, RegionGrid } from '@/features/vizworkbench/utils/region'
import { COMPARISON_RGB, rgbCss } from '@/features/vizworkbench/utils/regionPalette'
import { formatBytes } from '@/shared/utils/format'
import { t } from '@/i18n'

const props = defineProps<{
  comparison: RegionComparison
  /** Region comparison works on centroid spectra only. */
  available: boolean
  regions: Region[]
  grid: RegionGrid
  /** Dimmed backdrop of the preview. */
  backdrop: Float32Array | null
}>()

const expanded = defineModel<boolean>('expanded', { required: true })

const ready = computed(() => props.available && props.regions.length >= 2)

const GROUPS: { side: GroupSide; other: GroupSide; name: string }[] = [
  { side: 'a', other: 'b', name: 'A' },
  { side: 'b', other: 'a', name: 'B' },
]

/** A region can only be in one of the two groups. */
function isLocked(group: (typeof GROUPS)[number], id: string): boolean {
  return props.comparison.comparing || props.comparison.groups[group.other].includes(id)
}

const SLIDERS = [
  {
    name: 'minDetectionRate',
    label: () => t('vizworkbench.compare.minDetectionRate'),
    unit: '%',
    range: { min: 1, max: 50, step: 1 },
    rescans: true,
  },
  {
    name: 'noiseFloorPercentile',
    label: () => t('vizworkbench.compare.intensityThreshold'),
    unit: '%',
    range: { min: 0, max: 20, step: 1 },
    rescans: true,
  },
  {
    name: 'enrichmentRatio',
    label: () => t('vizworkbench.compare.enrichmentRatio'),
    unit: '×',
    range: { min: 1.1, max: 4, step: 0.1 },
    rescans: false,
  },
] as const
</script>

<template>
  <ComparisonCard v-model:expanded="expanded" :title="$t('vizworkbench.compare.title')">
    <template #summary>
      <span
        v-if="!expanded && comparison.comparing"
        class="ml-auto flex items-center gap-1 font-normal text-base-content/50"
      >
        <span class="loading loading-spinner loading-xs"></span>
        {{ comparison.progress }}%
      </span>
    </template>
    <template #help>
      <SectionHelp v-if="ready" class="mr-2" :label="$t('vizworkbench.compare.title')">
        {{ $t('vizworkbench.compare.unionHint') }}
      </SectionHelp>
    </template>

    <div class="space-y-2 px-3 pb-2.5">
      <p v-if="!available" class="text-base-content/60 leading-relaxed kawaru-text-87">
        {{ $t('vizworkbench.compare.centroidOnly') }}
      </p>
      <p v-else-if="!ready" class="text-base-content/50 leading-relaxed kawaru-text-87">
        {{ $t('vizworkbench.compare.noRegions') }}
      </p>

      <template v-else>
        <div class="space-y-1.5">
          <div v-for="group in GROUPS" :key="group.side" class="flex items-center gap-2">
            <span
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-bold text-white kawaru-text-81"
              :style="{ backgroundColor: rgbCss(COMPARISON_RGB[group.side]) }"
              >{{ group.name }}</span
            >
            <div
              class="max-h-28 min-w-0 flex-1 space-y-0.5 overflow-y-auto rounded-md border border-base-300 px-2 py-1"
            >
              <label
                v-for="region in regions"
                :key="region.id"
                class="flex items-center gap-1.5"
                :class="
                  isLocked(group, region.id)
                    ? 'cursor-not-allowed opacity-40'
                    : 'cursor-pointer hover:bg-base-200/60'
                "
              >
                <input
                  type="checkbox"
                  class="checkbox checkbox-xs"
                  :checked="comparison.groups[group.side].includes(region.id)"
                  :disabled="isLocked(group, region.id)"
                  @change="comparison.toggleRegion(group.side, region.id)"
                />
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-sm border border-base-content/30"
                  :style="{ backgroundColor: region.color }"
                ></span>
                <span class="truncate">{{ region.label }}</span>
              </label>
            </div>
          </div>
        </div>

        <div v-for="slider in SLIDERS" :key="slider.name" class="space-y-0.5">
          <div class="flex items-center justify-between text-base-content/60">
            <span>{{ slider.label() }}</span>
            <span class="font-mono text-base-content"
              >{{ comparison.thresholds[slider.name] }}{{ slider.unit }}</span
            >
          </div>
          <input
            type="range"
            class="range range-xs range-primary"
            v-bind="slider.range"
            :value="comparison.thresholds[slider.name]"
            :aria-label="slider.label()"
            :disabled="slider.rescans && comparison.comparing"
            @input="
              comparison.setThreshold(slider.name, +($event.target as HTMLInputElement).value)
            "
          />
        </div>

        <!-- Large download: scanning waits for the user (Cancel below declines) -->
        <div
          v-if="comparison.awaitingConfirm"
          class="flex items-center justify-between gap-2 text-base-content/70"
        >
          <span>
            {{
              $t('vizworkbench.compare.largeDownload', {
                size: formatBytes(comparison.downloadBytes ?? 0),
              })
            }}
          </span>
          <button
            type="button"
            class="btn btn-xs btn-primary shrink-0 kawaru-text-75"
            @click="comparison.confirmDownload()"
          >
            {{ $t('vizworkbench.compare.continueDownload') }}
          </button>
        </div>

        <div v-else-if="comparison.comparing" class="space-y-1">
          <div class="flex items-center justify-between text-base-content/60">
            <span class="flex items-center gap-1.5">
              <span class="loading loading-spinner loading-xs"></span>
              {{ $t('vizworkbench.compare.scanning') }}
            </span>
            <span class="font-mono">
              <template v-if="comparison.downloadBytes">
                {{
                  $t('vizworkbench.compare.downloadSize', {
                    size: formatBytes(comparison.downloadBytes),
                  })
                }}
                ·
              </template>
              {{ comparison.progress }}%
            </span>
          </div>
          <progress
            class="progress progress-primary w-full"
            :value="comparison.progress"
            max="100"
          ></progress>
        </div>

        <div v-if="comparison.error" class="flex items-start gap-1.5 text-error">
          <SvgIcon type="error" class="mt-0.5 shrink-0" />
          <span>{{ comparison.error }}</span>
        </div>

        <button
          v-if="comparison.comparing"
          type="button"
          class="btn btn-sm btn-outline w-full gap-1.5 kawaru-text-75"
          @click="comparison.cancel()"
        >
          <SvgIcon type="close" />
          {{ $t('common.action.cancel') }}
        </button>
        <button
          v-else
          type="button"
          class="btn btn-sm btn-primary w-full gap-1.5 kawaru-text-75"
          :disabled="!comparison.canCompare"
          @click="comparison.compare()"
        >
          <SvgIcon type="scale" />
          {{ $t('vizworkbench.compare.compare') }}
        </button>
      </template>
    </div>

    <RegionPreviewThumbnail
      v-if="grid.shape[0] && grid.shape[1]"
      class="mt-3 border-t border-base-300 pt-3"
      :members="comparison.members"
      :grid="grid"
      :matrix="backdrop"
    />
  </ComparisonCard>
</template>
