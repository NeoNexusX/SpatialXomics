<script setup lang="ts">
import { computed, defineAsyncComponent, shallowRef, useTemplateRef } from 'vue'
import { Icon } from '@iconify/vue'
import { useI18n } from 'vue-i18n'
import { useChartVisibility } from '../composables/useChartVisibility'
import { useTheme } from '@/shared/composables/useTheme'
import { formatNumber } from '@/shared/utils/format'
import { categoryAccent, categoryColors } from '../utils/categoryPalette'
import { getCategoryIcon, type DistributionCategory } from '../utils/categoryIcons'
import { foldTail } from '../utils/foldTail'
import StatCard from './StatCard.vue'
import {
  useAnalyzerStats,
  useInstrumentStats,
  useDatasetCategoryStats,
  useDatasetIonSourceStats,
  useOrganismStats,
} from '../composables/useHomeStats'

const CategoryDonutChart = defineAsyncComponent(() => import('./CategoryDonutChart.vue'))
const props = defineProps<{ category: DistributionCategory }>()
const { t, locale } = useI18n()
const { isDark } = useTheme()
// Category identity is stable for this keyed card's lifetime.
const categories = {
  organism: {
    title: () => t('common.meta.organism'),
    icon: 'lucide:dna',
    load: useOrganismStats,
    palette: 'green',
  },
  tissue: {
    title: () => t('home.stats.organismParts'),
    icon: 'lucide:layers-3',
    load: useDatasetCategoryStats,
    palette: 'berry',
  },
  'ion-source': {
    title: () => t('home.stats.ionSourceTypes'),
    icon: 'lucide:zap',
    load: useDatasetIonSourceStats,
    palette: 'amber',
  },
  instrument: {
    title: () => t('common.meta.instrumentModel'),
    icon: 'lucide:microscope',
    load: useInstrumentStats,
    palette: 'green',
  },
  analyzer: {
    title: () => t('common.meta.analyzer'),
    icon: 'lucide:activity',
    load: useAnalyzerStats,
    palette: 'blue',
  },
} as const
const definition = categories[props.category]
const { items, total, loading, error, isEmpty, reload } = definition.load()
const title = computed(definition.title)
const titleAccent = computed(() => categoryAccent(definition.palette, isDark.value))

/** "Mouse (Mus musculus)" → "Mouse" plus a quieter qualifier. */
const QUALIFIED = /^(.+?)\s*\(([^()]+)\)$/
const rows = computed(() => foldTail(items.value, 6, t('home.stats.other')))
const colors = computed(() => categoryColors(rows.value, definition.palette, isDark.value))
const legend = computed(() => {
  const percent = new Intl.NumberFormat(locale.value, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
  return rows.value.map((row, index) => {
    const [, name = row.category, qualifier] = QUALIFIED.exec(row.category) ?? []
    return {
      key: `${row.category}-${index}`,
      label: row.category,
      name,
      qualifier,
      icon: getCategoryIcon(props.category, name, qualifier, row.other),
      count: formatNumber(row.count),
      share: percent.format(total.value > 0 ? row.count / total.value : 0),
      color: colors.value[index],
    }
  })
})
// Hovering an arc or a row focuses the same category in both.
const active = shallowRef<number | null>(null)
const focused = computed(() => (active.value === null ? undefined : legend.value[active.value]))
const content = useTemplateRef<HTMLElement>('content')
const visible = useChartVisibility(content)
</script>

<template>
  <StatCard class="dist-card" :aria-label="title" :aria-busy="loading">
    <h3 class="dist-card__heading kawaru-text-125 font-semibold">
      <Icon
        :icon="definition.icon"
        :style="{ color: titleAccent }"
        class="dist-card__heading-icon"
        aria-hidden="true"
      />
      <span>{{ title }}</span>
    </h3>
    <div ref="content" class="dist-card__body">
      <div v-if="loading" class="dist-card__state kawaru-text-81" role="status">
        <span class="loading loading-spinner loading-sm" />{{ $t('common.state.loading') }}
      </div>
      <div v-else-if="error" class="dist-card__state kawaru-text-81" role="alert">
        <span>{{ error }}</span>
        <button type="button" class="btn btn-ghost btn-sm kawaru-text-75" @click="reload">
          {{ $t('common.action.retry') }}
        </button>
      </div>
      <p v-else-if="isEmpty" class="dist-card__state kawaru-text-81">
        {{ $t('common.state.empty') }}
      </p>
      <template v-else>
        <div class="dist-card__ring" aria-hidden="true">
          <CategoryDonutChart
            v-if="visible"
            v-model:active="active"
            :items="rows"
            :colors="colors"
          />
          <p class="dist-card__center">
            <strong>{{ focused ? focused.share : formatNumber(total) }}</strong>
            <span>{{ focused ? focused.name : $t('home.stats.datasetUnit') }}</span>
          </p>
        </div>
        <ol
          class="dist-card__legend"
          :aria-label="$t('home.stats.datasetsTotal', { count: formatNumber(total) })"
          @pointerleave="active = null"
        >
          <li
            v-for="(row, index) in legend"
            :key="row.key"
            class="dist-card__row kawaru-text-87"
            :class="{ 'is-muted': active !== null && active !== index }"
            @pointerenter="active = index"
          >
            <Icon
              :icon="row.icon"
              :style="{ '--dist-segment': row.color }"
              class="dist-card__icon"
              aria-hidden="true"
            />
            <span class="dist-card__name" :title="row.label">
              <span class="dist-card__primary">{{ row.name }}</span>
              <wbr v-if="row.qualifier" />
              <span
                v-if="row.qualifier"
                class="dist-card__qualifier kawaru-text-81"
                :class="{ italic: props.category === 'organism' }"
                >{{ row.qualifier }}</span
              >
            </span>
            <span class="dist-card__count">{{ row.count }}</span>
            <span class="dist-card__share kawaru-text-81">{{ row.share }}</span>
          </li>
        </ol>
      </template>
    </div>
  </StatCard>
</template>

<style scoped>
.dist-card {
  height: 100%;
  min-height: var(--distribution-min-height, 24rem);
  /* Below the 28px strip that each earlier card leaves visible in the desktop stack. */
  padding-top: max(1.875rem, clamp(1.25rem, 2vw, 2rem));
  container: distribution-card / inline-size;
}
.dist-card__heading {
  display: flex;
  align-items: center;
  gap: 0.45em;
}
.dist-card__heading-icon {
  flex: none;
  width: 1em;
  height: 1em;
}
.dist-card__body {
  --dist-muted: color-mix(in oklab, var(--color-base-content) 58%, transparent);
  --dist-rule: color-mix(in oklab, var(--color-base-content) 9%, transparent);
  flex: 1;
  min-height: 0;
  /* Full-width cards (reduced motion, tablets) keep figures near their names. */
  max-width: 56rem;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  align-content: start;
  align-items: center;
  gap: clamp(1rem, 4cqi, 2.5rem);
  padding-top: clamp(0.25rem, 2cqi, 1rem);
}
.dist-card__ring {
  position: relative;
  justify-self: center;
  width: min(100%, var(--distribution-ring-max, 16rem));
  aspect-ratio: 1;
  container-type: inline-size;
}
.dist-card__center {
  position: absolute;
  inset: 18%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  text-align: center;
  pointer-events: none;
}
.dist-card__center strong {
  font-size: 18cqi;
  font-weight: 500;
  line-height: 1;
  letter-spacing: -0.04em;
}
.dist-card__center span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: max(0.75rem, 6.5cqi);
  line-height: 1.25;
  color: var(--dist-muted);
}
.dist-card__legend {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  column-gap: clamp(0.4375rem, 1.6cqi, 0.875rem);
  min-width: 0;
}
.dist-card__row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  line-height: 1.25;
  padding-block: var(--distribution-row-padding, clamp(0.375rem, 1.2cqi, 0.625rem));
  border-top: 1px solid var(--dist-rule);
  transition: opacity 0.2s ease;
}
.dist-card__row:first-child {
  border-top: 0;
}
.dist-card__row.is-muted {
  opacity: 0.38;
}
.dist-card__icon {
  --dist-icon-size: clamp(1.375rem, 5.5cqi, var(--distribution-icon-max, 1.875rem));
  width: var(--dist-icon-size);
  height: var(--dist-icon-size);
  color: color-mix(in oklab, var(--dist-segment) 70%, var(--color-base-content));
}
.dist-card__name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--distribution-label-lines, 2);
  min-width: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.dist-card__primary {
  font-weight: 500;
}
.dist-card__qualifier {
  margin-inline-start: 0.35em;
  line-height: inherit;
  color: var(--dist-muted);
}
.dist-card__count,
.dist-card__share {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.dist-card__count {
  font-weight: 500;
}
.dist-card__share {
  color: var(--dist-muted);
  line-height: inherit;
}
.dist-card__body:has(> .dist-card__state) {
  align-content: stretch;
}
.dist-card__state {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  text-align: center;
  color: var(--dist-muted);
}
@container distribution-card (min-width: 44rem) {
  .dist-card__body {
    width: 100%;
    max-width: 78rem;
    margin-inline: auto;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-content: center;
    padding-top: 0;
    --distribution-ring-max: 20rem;
  }
  .dist-card__row {
    padding-block: var(--distribution-row-padding, 0.375rem);
  }
  .dist-card__icon {
    --dist-icon-size: var(--distribution-icon-max, clamp(1.875rem, 4.5cqi, 2rem));
  }
}
@container distribution-stack (min-width: 48rem) {
  .dist-card__body {
    --distribution-label-lines: 1;
  }
}
@container distribution-stack (max-height: 27.5rem) {
  .dist-card__body {
    /* Reserve space for the title and padding in a short, wide window. */
    --distribution-ring-max: min(16rem, calc(100cqh - 8.25rem));
    --distribution-icon-max: 1.5rem;
    --distribution-label-lines: 1;
    --distribution-row-padding: 0.25rem;
  }
  .dist-card__heading {
    font-size: min(1.625rem, calc(var(--kawaru-fs) * 1.25));
  }
  .dist-card__row {
    font-size: min(1.125rem, calc(var(--kawaru-fs) * 0.875));
  }
  .dist-card__qualifier,
  .dist-card__share {
    font-size: min(1.0625rem, calc(var(--kawaru-fs) * 0.8125));
  }
}
/* Standalone cards can place the ring above the legend on narrow screens. */
@container distribution-card (max-width: 27rem) {
  @media (max-width: 1023px), (max-height: 679px), (prefers-reduced-motion: reduce) {
    .dist-card__body {
      grid-template-columns: minmax(0, 1fr);
    }
    .dist-card__ring {
      width: min(100%, 12rem);
    }
  }
}
@media (prefers-reduced-motion: reduce) {
  .dist-card__row {
    transition: none;
  }
}
</style>
