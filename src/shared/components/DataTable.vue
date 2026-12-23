<script setup lang="ts" generic="Row">
import type { PageMeta } from '@/shared/api/response'
import PaginationFooter from './PaginationFooter.vue'
import type { IconType } from './svgIcons'

/** 管理列表的表格卡片：工具栏、表头、骨架行、空态和分页。每行的单元格由 row 插槽给出 */
withDefaults(
  defineProps<{
    /** 没写 width 的列平分剩余宽度 */
    columns: { key: string; label: () => string; width?: string }[]
    rows: Row[]
    rowKey: (row: Row) => string
    loading: boolean
    /** 比这窄就横向滚动，免得各列被压成竖条 */
    minWidth: string
    emptyIcon: IconType
    emptyText: string
    meta: PageMeta
    size: number
    pageSizeOptions?: number[]
    showPageText?: boolean
  }>(),
  { pageSizeOptions: undefined, showPageText: true },
)

const emit = defineEmits<{
  (e: 'go-to-page', page: number): void
  (e: 'change-size', size: number): void
}>()
</script>

<template>
  <div
    class="bg-base-100 rounded-2xl shadow-sm border border-base-200/60 flex flex-col overflow-hidden"
  >
    <div class="p-4 border-b border-base-200 flex flex-wrap items-center gap-3 bg-base-100">
      <slot name="toolbar" />
    </div>

    <div class="overflow-x-auto w-full">
      <table class="table table-fixed w-full" :style="{ minWidth }">
        <colgroup>
          <col v-for="col in columns" :key="col.key" :style="{ width: col.width }" />
        </colgroup>
        <thead>
          <tr class="bg-base-200 text-base-content/60 border-b border-base-200 kawaru-text-112">
            <th v-for="col in columns" :key="col.key" class="font-medium py-3 px-4 text-center">
              {{ col.label() }}
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loading">
            <tr v-for="n in 3" :key="`skeleton-${n}`" class="border-b border-base-200/50">
              <td v-for="col in columns" :key="col.key" class="py-4 px-4">
                <div class="skeleton h-5 w-4/5 rounded mx-auto"></div>
              </td>
            </tr>
          </template>
          <tr v-else-if="!rows.length">
            <td
              :colspan="columns.length"
              class="py-20 text-center text-base-content/40 kawaru-text-112"
            >
              <div class="flex flex-col items-center">
                <SvgIcon :type="emptyIcon" class="h-10 w-10 mb-3 opacity-30" />
                {{ emptyText }}
              </div>
            </td>
          </tr>
          <template v-else>
            <tr
              v-for="row in rows"
              :key="rowKey(row)"
              class="group hover:bg-base-200/40 transition-colors duration-150 border-b border-base-200/50 last:border-0 kawaru-text-112"
            >
              <slot name="row" :row="row" />
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <PaginationFooter
      variant="compact"
      :meta="meta"
      :size="size"
      :page-size-options="pageSizeOptions"
      :show-page-text="showPageText"
      @go-to-page="emit('go-to-page', $event)"
      @change-size="emit('change-size', $event)"
    />
  </div>
</template>
