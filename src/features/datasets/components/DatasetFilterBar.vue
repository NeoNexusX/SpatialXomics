<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FileListSort } from '@/features/datasets/api/datasetApi'
import { EXPERIMENT_TYPES, SOLVENTS } from '@/features/datasets/constants/datasetMetadata'
import {
  INSTRUMENT_FIELDS,
  MATRIX_FIELDS,
  POLARITY_FIELD,
  SAMPLE_FIELDS,
  withLabels,
} from '@/features/datasets/constants/fileMetadataFields'
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import { t } from '@/i18n'
import type { FilterField, FilterValues } from '@/shared/components/FilterMenu.vue'
import ListToolbar from '@/shared/components/ListToolbar.vue'
import SortSelect from '@/shared/components/SortSelect.vue'

/** 数据集列表的工具栏：搜索、筛选、集合页入口、上传和排序 */
defineProps<{ searchPlaceholder: string }>()

const emit = defineEmits<{
  (e: 'search', query: string): void
  (e: 'apply-filters', values: FilterValues): void
  (e: 'sort', sort: FileListSort): void
  (e: 'upload'): void
}>()

const filterFields = computed<FilterField[]>(() => [
  { key: 'filename', label: t('datasets.field.filename') },
  {
    key: 'experiment_type',
    label: t('datasets.field.experimentType'),
    options: EXPERIMENT_TYPES,
  },
  ...withLabels([...SAMPLE_FIELDS, ...MATRIX_FIELDS]),
  { key: 'solvent', label: t('common.meta.solvent'), options: SOLVENTS },
  ...withLabels([POLARITY_FIELD, ...INSTRUMENT_FIELDS]),
  {
    key: 'first_uploaded_by',
    label: t('datasets.field.submittedBy'),
    placeholder: t('datasets.filter.submitterPlaceholder'),
  },
])

const SORTS = {
  newest: { sortBy: 'uploaded_at', order: 'desc' },
  oldest: { sortBy: 'uploaded_at', order: 'asc' },
  largest: { sortBy: 'size', order: 'desc' },
  smallest: { sortBy: 'size', order: 'asc' },
} satisfies Record<string, FileListSort>

const sort = ref<keyof typeof SORTS>('newest')
watch(sort, (key) => emit('sort', SORTS[key]))
</script>

<template>
  <ListToolbar
    :search-placeholder="searchPlaceholder"
    search-key="filename"
    :fields="filterFields"
    :label-of="vocabLabel"
    @search="emit('search', $event)"
    @apply-filters="emit('apply-filters', $event)"
  >
    <!-- 目标路由 requiresAuth，未登录时由全局守卫带 redirect 回登录页 -->
    <router-link
      to="/collections"
      class="flex w-full sm:w-auto items-center justify-center gap-2 bg-base-100 dark:bg-slate-800 border border-base-300 text-base-content h-10 px-4 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors kawaru-text-100 font-medium"
    >
      <SvgIcon type="circle_stack" class="w-[1.1em] h-[1.1em] shrink-0" />
      <span class="truncate">{{ $t('common.page.collections') }}</span>
    </router-link>

    <template #end>
      <div class="flex flex-col sm:flex-row sm:items-center gap-2 w-full md:w-auto min-w-0">
        <button
          class="flex w-full sm:w-auto items-center justify-center gap-2 bg-blue-600 text-white hover:bg-blue-700 border-none rounded-lg shadow-sm transition-all transform active:scale-95 kawaru-text-100 font-medium h-10 px-4 min-w-0 overflow-hidden"
          @click="emit('upload')"
        >
          <SvgIcon type="upload" class="w-[1.1em] h-[1.1em] shrink-0" />
          <span class="truncate">{{ $t('common.action.uploadDataset') }}</span>
        </button>

        <SortSelect v-model="sort" class="flex-1">
          <option value="newest">{{ $t('datasets.filter.sortNewest') }}</option>
          <option value="oldest">{{ $t('datasets.filter.sortOldest') }}</option>
          <option value="largest">{{ $t('datasets.filter.sortLargest') }}</option>
          <option value="smallest">{{ $t('datasets.filter.sortSmallest') }}</option>
        </SortSelect>
      </div>
    </template>
  </ListToolbar>
</template>
