<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import type { FilterField, FilterValues } from '@/shared/components/FilterMenu.vue'
import ListToolbar from '@/shared/components/ListToolbar.vue'
import SortSelect from '@/shared/components/SortSelect.vue'
import { collectionVocabLabel } from '../constants/collectionVocab'
import { METADATA_FIELDS } from '../constants/metadataFields'

/** 集合列表的工具栏：搜索、筛选、只看我的 */
const props = defineProps<{
  /** 已应用的搜索词。空态里点「清除搜索」会把它清空，输入框要跟着清空 */
  searchApplied: string
}>()

const emit = defineEmits<{
  (e: 'search', query: string): void
  (e: 'apply-filters', values: FilterValues): void
}>()

const mineOnly = defineModel<boolean>('mineOnly', { required: true })

const searchQuery = ref('')
watch(
  () => props.searchApplied,
  (applied) => {
    if (!applied) searchQuery.value = ''
  },
)

/** 能在服务端筛选的元数据字段（后端 CollectionFilter），名称和词表取自字段表 */
const FILTER_KEYS = [
  'name',
  'title',
  'member_type',
  'collection_type',
  'organism',
  'organism_part',
  'sample_stabilization',
  'sample_growth_conditions',
  'tissue_modification',
  'polarity',
  'instrument_model',
  'analyzer',
  'ionisation_source',
  'journal_name',
] as const

const filterFields = computed<FilterField[]>(() => {
  const fields: FilterField[] = FILTER_KEYS.map((key) => {
    const { label, options, groupOf } = METADATA_FIELDS.find((field) => field.key === key)!
    return { key, label: label(), options, groupOf }
  })
  // 只看我的时，创建者恒为自己
  if (!mineOnly.value) {
    fields.push({
      key: 'owner_username',
      label: t('common.field.username'),
      placeholder: t('collections.filter.ownerPlaceholder'),
    })
  }
  return fields
})
</script>

<template>
  <ListToolbar
    v-model:query="searchQuery"
    :search-placeholder="$t('collections.toolbar.searchPlaceholder')"
    search-key="name"
    :fields="filterFields"
    :label-of="collectionVocabLabel"
    grow
    @search="emit('search', $event)"
    @apply-filters="emit('apply-filters', $event)"
  >
    <template #end>
      <label
        class="flex items-center gap-2 cursor-pointer select-none whitespace-nowrap kawaru-text-95 text-base-content/80"
      >
        <input v-model="mineOnly" type="checkbox" class="toggle toggle-primary" />
        <span>{{ $t('collections.toolbar.mineOnly') }}</span>
      </label>

      <!-- 后端只支持按更新时间倒序，没有排序参数，这里只说明当前顺序 -->
      <SortSelect model-value="updated" class="md:w-auto">
        <option value="updated">{{ $t('collections.toolbar.sortUpdated') }}</option>
      </SortSelect>
    </template>
  </ListToolbar>
</template>
