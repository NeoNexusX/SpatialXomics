<script setup lang="ts">
import FilterMenu, { type FilterField, type FilterValues } from './FilterMenu.vue'
import SearchInput from './SearchInput.vue'

/** 列表页的工具栏：左侧是搜索和筛选，默认插槽跟在它们后面，#end 靠右 */
const props = defineProps<{
  searchPlaceholder: string
  /** 搜索框对应的筛选参数，面板里也有这个字段 */
  searchKey: string
  fields: FilterField[]
  labelOf: (value: string) => string
  /** 搜索框占满剩余宽度 */
  grow?: boolean
}>()

const emit = defineEmits<{
  (e: 'search', query: string): void
  (e: 'apply-filters', values: FilterValues): void
}>()

const query = defineModel<string>('query', { default: '' })

// 面板没填时沿用搜索词，否则应用筛选会悄悄取消搜索
function applyFilters(values: FilterValues) {
  emit('apply-filters', { ...values, [props.searchKey]: values[props.searchKey] || query.value })
}
</script>

<template>
  <!-- 各控件必须等高：SearchInput 和 .btn 的高度是 daisyUI 写死的 40px，不随字号变，
       所以自绘控件统一钉 h-10 -->
  <div
    class="flex flex-col md:flex-row md:flex-wrap gap-4 justify-between items-center kawaru-text-100 bg-base-100 dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-base-300 mb-6"
  >
    <!-- 一行放不下时先收窄搜索框，还不够才把 #end 换到下一行；
         按钮文字不换行，否则最小宽度会被算小，按钮互相压住 -->
    <div
      class="flex flex-col sm:flex-row sm:items-center gap-2 w-full md:w-auto md:flex-1 whitespace-nowrap"
      :class="{ 'md:max-w-max': !grow }"
    >
      <div class="flex flex-1 items-center gap-2 min-w-0">
        <SearchInput
          v-model="query"
          :placeholder="searchPlaceholder"
          class="flex-1 min-w-[7rem] md:min-w-[10em]"
          @search="emit('search', query)"
        />
        <button class="btn btn-primary shrink-0 kawaru-text-100" @click="emit('search', query)">
          {{ $t('common.action.search') }}
        </button>
      </div>
      <FilterMenu :fields="fields" :label-of="labelOf" @apply="applyFilters" />
      <slot />
    </div>
    <slot name="end" />
  </div>
</template>
