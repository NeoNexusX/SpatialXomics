<script setup lang="ts">
/**
 * Results of a region comparison, one row per ion: filter by category, sort by
 * any column, click a row to show that ion, export the annotated differences.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import ComparisonCard from '@/features/vizworkbench/components/ComparisonCard.vue'
import SectionHelp from '@/features/vizworkbench/components/SectionHelp.vue'
import {
  annotationIons,
  annotationMolecules,
} from '@/features/vizworkbench/utils/annotation/sharedResults'
import { centerInContainer } from '@/features/vizworkbench/utils/centerInContainer'
import { buildComparisonCsv } from '@/features/vizworkbench/utils/comparisonExport'
import {
  orientRatio,
  ratioStrength,
  type ComparisonCategory,
  type IonComparison,
} from '@/features/vizworkbench/utils/regionComparison'
import { COMPARISON_RGB, rgbCss } from '@/features/vizworkbench/utils/regionPalette'
import MzText from '@/shared/components/MzText.vue'
import { useToast } from '@/shared/composables/useToast'
import { downloadCsv } from '@/shared/utils/download'
import { t } from '@/i18n'

const props = defineProps<{
  results: IonComparison[]
  /** Number of m/z values scanned, including those left out of `results`. */
  scannedCount: number
  selectedMzIndex: number
}>()

const emit = defineEmits<{ (e: 'select-mz', ionIndex: number): void }>()

const expanded = defineModel<boolean>('expanded', { required: true })

const COLOR_A = rgbCss(COMPARISON_RGB.a)
const COLOR_B = rgbCss(COMPARISON_RGB.b)
const PAGE_SIZE = 30

// ---------- columns ----------

interface Cell {
  text: string
  /** Which side a ratio has on top. */
  direction?: string
  color?: string
}

type SortKey = 'mz' | 'detA' | 'detB' | 'detRatio' | 'meanA' | 'meanB' | 'ratio'

interface Column {
  key: SortKey
  label: () => string
  /** Colour of the group the column belongs to. */
  color?: string
  help?: () => string
  cell: (value: number) => Cell
}

const percentCell = (value: number): Cell => ({ text: `${(value * 100).toFixed(0)}%` })

function meanCell(value: number): Cell {
  if (value === 0) return { text: '0' }
  if (value >= 1e4 || value < 0.01) return { text: value.toExponential(2) }
  return { text: value.toFixed(value >= 1 ? 1 : 3) }
}

function ratioCell(ratio: number): Cell {
  const { value, direction } = orientRatio(ratio)
  const text = value === Infinity ? '∞' : value >= 100 ? '>100×' : `${value.toFixed(2)}×`
  return { text, direction, color: direction === 'A/B' ? COLOR_A : COLOR_B }
}

// Labels are getters, so they follow a language switch.
const COLUMNS: Column[] = [
  { key: 'mz', label: () => 'm/z', cell: (value) => ({ text: value.toFixed(6) }) },
  {
    key: 'detA',
    label: () => t('vizworkbench.compare.detA'),
    color: COLOR_A,
    cell: percentCell,
  },
  {
    key: 'detB',
    label: () => t('vizworkbench.compare.detB'),
    color: COLOR_B,
    cell: percentCell,
  },
  {
    key: 'detRatio',
    label: () => t('vizworkbench.compare.detRatio'),
    help: () => t('vizworkbench.compare.detRatioHint'),
    cell: ratioCell,
  },
  { key: 'meanA', label: () => t('vizworkbench.compare.meanA'), color: COLOR_A, cell: meanCell },
  { key: 'meanB', label: () => t('vizworkbench.compare.meanB'), color: COLOR_B, cell: meanCell },
  {
    key: 'ratio',
    label: () => t('vizworkbench.compare.meanRatio'),
    help: () => t('vizworkbench.compare.meanRatioHint'),
    cell: ratioCell,
  },
]

// ---------- categories ----------

const CATEGORY_LABELS: Record<ComparisonCategory, () => string> = {
  'a-only': () => t('vizworkbench.compare.aOnly'),
  'b-only': () => t('vizworkbench.compare.bOnly'),
  'a-enriched': () => t('vizworkbench.compare.aEnriched'),
  'b-enriched': () => t('vizworkbench.compare.bEnriched'),
  shared: () => t('vizworkbench.compare.shared'),
}

const categoryOptions = computed(() => {
  const counts = new Map<string, number>()
  for (const { category } of props.results) counts.set(category, (counts.get(category) ?? 0) + 1)
  return Object.entries(CATEGORY_LABELS).map(([value, label]) => ({
    value,
    text: t('vizworkbench.compare.optionCount', { label: label(), count: counts.get(value) ?? 0 }),
  }))
})

/** Badges carry the colour of their group: outlined for "only", filled for "enriched". */
function categoryBadge(category: ComparisonCategory) {
  if (category === 'shared') return { text: CATEGORY_LABELS.shared(), style: undefined }
  const color = category.startsWith('a-') ? COLOR_A : COLOR_B
  return category.endsWith('-only')
    ? {
        text: CATEGORY_LABELS[category](),
        style: { color, borderColor: color, backgroundColor: 'transparent' },
      }
    : {
        text: category === 'a-enriched' ? 'A ↑' : 'B ↑',
        style: { color: '#fff', borderColor: color, backgroundColor: color },
      }
}

const filteredText = computed(() =>
  t('vizworkbench.compare.filteredFrom', {
    total: props.scannedCount,
    filtered: props.scannedCount - props.results.length,
  }),
)

// ---------- filter, sort, page ----------

const categoryFilter = ref<ComparisonCategory | 'all'>('all')
const sortKey = ref<SortKey>('detRatio')
const descending = ref(true)
const page = ref(0)

function sortBy(key: SortKey) {
  // m/z starts from the lowest, everything else from the strongest.
  descending.value = sortKey.value === key ? !descending.value : key !== 'mz'
  sortKey.value = key
  page.value = 0
}

const sorted = computed(() => {
  const key = sortKey.value
  const sign = descending.value ? -1 : 1
  const sortValue = (ion: IonComparison) =>
    key === 'ratio' || key === 'detRatio' ? ratioStrength(ion[key]) : ion[key]
  return (
    props.results
      .filter((ion) => categoryFilter.value === 'all' || ion.category === categoryFilter.value)
      // Two infinite ratios subtract to NaN and count as equal.
      .sort((a, b) => sign * (sortValue(a) - sortValue(b)) || 0)
  )
})

const pageCount = computed(() => Math.max(1, Math.ceil(sorted.value.length / PAGE_SIZE)))

const rows = computed(() =>
  sorted.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE).map((ion) => ({
    ion,
    cells: COLUMNS.map(({ key, cell }) => ({ key, ...cell(ion[key]) })),
    badge: categoryBadge(ion.category),
  })),
)

// Changing the enrichment ratio moves ions out of the filtered category.
watch(pageCount, (count) => {
  page.value = Math.min(page.value, count - 1)
})

// A finished comparison opens the table on its first page.
watch(
  () => props.results.length,
  (length) => {
    page.value = 0
    if (length) expanded.value = true
  },
)

// ---------- follow the m/z selected elsewhere ----------

const scroller = useTemplateRef<HTMLElement>('scroller')

watch(
  () => props.selectedMzIndex,
  async (index) => {
    // Not found when the row is filtered out: the view stays as it is.
    const position = sorted.value.findIndex((ion) => ion.ionIndex === index)
    if (position < 0) return
    page.value = Math.floor(position / PAGE_SIZE)
    await nextTick()
    const row = scroller.value?.querySelector<HTMLElement>(`[data-ion-index="${index}"]`)
    if (row) centerInContainer(row, scroller.value!)
  },
)

// ---------- export ----------

const { showToast } = useToast()

function exportDifferences() {
  if (props.results.every((ion) => ion.category === 'shared')) {
    showToast(t('vizworkbench.compare.noEnriched'), 'info')
    return
  }
  if (!annotationIons.value.length) {
    showToast(t('vizworkbench.compare.noAnnotationRun'), 'info')
    return
  }
  const { csv, count } = buildComparisonCsv(
    props.results,
    annotationIons.value,
    annotationMolecules.value,
  )
  if (!count) {
    showToast(t('vizworkbench.compare.noAnnotatedEnriched'), 'info')
    return
  }
  downloadCsv(csv, 'region_comparison.csv')
  showToast(t('vizworkbench.compare.exported', { count }), 'success')
}
</script>

<template>
  <ComparisonCard v-model:expanded="expanded" :title="$t('vizworkbench.compare.results')">
    <template #summary>
      <span class="shrink-0 whitespace-nowrap font-normal kawaru-text-81">
        {{ $t('vizworkbench.compare.ionCount', { count: results.length }) }}
      </span>
      <span
        v-if="scannedCount > results.length"
        class="min-w-0 truncate font-normal kawaru-text-81"
        :title="filteredText"
      >
        {{ filteredText }}
      </span>
    </template>

    <div class="flex min-h-0 flex-1 flex-col border-t border-base-300 px-3 py-3">
      <template v-if="results.length">
        <div class="mb-3 flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-1.5 text-base-content whitespace-nowrap">
            {{ $t('vizworkbench.compare.filter') }}
            <select
              v-model="categoryFilter"
              class="select select-bordered select-sm kawaru-text-75"
              @change="page = 0"
            >
              <option value="all">{{ $t('common.input.all') }}</option>
              <option v-for="option in categoryOptions" :key="option.value" :value="option.value">
                {{ option.text }}
              </option>
            </select>
          </label>

          <span class="text-base-content">
            {{
              $t('vizworkbench.compare.showing', { shown: sorted.length, total: results.length })
            }}
          </span>

          <button
            type="button"
            class="btn btn-sm btn-ghost ml-auto gap-1.5 kawaru-text-75"
            :title="$t('vizworkbench.compare.exportEnrichedHint')"
            @click="exportDifferences"
          >
            <SvgIcon type="download" />
            {{ $t('vizworkbench.compare.exportEnriched') }}
          </button>

          <div v-if="pageCount > 1" class="ml-auto flex items-center gap-1">
            <button
              type="button"
              class="btn btn-sm btn-square btn-ghost kawaru-text-75"
              :aria-label="$t('common.action.prev')"
              :disabled="page === 0"
              @click="page--"
            >
              <SvgIcon type="chevron_left" />
            </button>
            <span class="font-mono text-base-content kawaru-text-81"
              >{{ page + 1 }}/{{ pageCount }}</span
            >
            <button
              type="button"
              class="btn btn-sm btn-square btn-ghost kawaru-text-75"
              :aria-label="$t('common.action.next')"
              :disabled="page === pageCount - 1"
              @click="page++"
            >
              <SvgIcon type="chevron_right" />
            </button>
          </div>
        </div>

        <div ref="scroller" class="min-h-0 flex-1 overflow-auto rounded-lg border border-base-300">
          <table class="table table-sm text-center whitespace-nowrap">
            <thead class="sticky top-0 z-10 bg-base-200 text-base-content/70">
              <tr class="kawaru-text-87">
                <th
                  v-for="column in COLUMNS"
                  :key="column.key"
                  class="cursor-pointer hover:text-base-content"
                  @click="sortBy(column.key)"
                >
                  <span class="inline-flex items-center gap-1">
                    <span
                      v-if="column.color"
                      class="h-2.5 w-2.5 shrink-0 rounded-sm"
                      :style="{ backgroundColor: column.color }"
                    ></span>
                    <MzText :text="column.label()" />
                    <SvgIcon
                      v-if="sortKey === column.key"
                      :type="descending ? 'chevron_down' : 'chevron_up'"
                      class="text-base-content/40"
                    />
                    <SectionHelp v-if="column.help" :label="column.label()" @click.stop>
                      {{ column.help() }}
                    </SectionHelp>
                  </span>
                </th>
                <th>{{ $t('vizworkbench.compare.category') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="{ ion, cells, badge } in rows"
                :key="ion.ionIndex"
                :data-ion-index="ion.ionIndex"
                class="cursor-pointer kawaru-text-87 hover:bg-base-200/70"
                :class="{ 'bg-primary/15': ion.ionIndex === selectedMzIndex }"
                @click="emit('select-mz', ion.ionIndex)"
              >
                <td
                  v-for="cell in cells"
                  :key="cell.key"
                  class="font-mono"
                  :style="{ color: cell.color }"
                >
                  <span
                    :class="{
                      'align-middle font-bold leading-none kawaru-text-112': cell.text === '∞',
                    }"
                    >{{ cell.text }}</span
                  >
                  <span v-if="cell.direction" class="ml-1 text-base-content/50 kawaru-text-68">{{
                    cell.direction
                  }}</span>
                </td>
                <td>
                  <span
                    class="badge badge-sm whitespace-nowrap kawaru-text-87"
                    :class="{ 'badge-ghost': !badge.style }"
                    :style="badge.style"
                  >
                    {{ badge.text }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </ComparisonCard>
</template>
