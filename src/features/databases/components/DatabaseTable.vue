<script setup lang="ts">
/**
 * 通用数据库表格：列、搜索提示、筛选控件全部来自 DatabaseSource 描述符，
 * 不认识任何具体数据库。外链列与 PubChem 检索列复用注释面板的对话框和链接规则。
 */
import { ref } from 'vue'
import PubChemDialog from '@/features/vizworkbench/components/PubChemDialog.vue'
import type { PageMeta } from '@/shared/api/response'
import DataTable from '@/shared/components/DataTable.vue'
import SearchInput from '@/shared/components/SearchInput.vue'
import { useCopyToClipboard } from '@/shared/composables/useCopyToClipboard'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'
import type {
  DatabaseColumn,
  DatabaseFilterControl,
  DatabaseFilterValue,
  DatabaseFilterValues,
  DatabaseRow,
  DatabaseSource,
} from '../types/database'

const props = defineProps<{
  source: DatabaseSource
  rows: DatabaseRow[]
  loading: boolean
  keyword: string
  filterValues: DatabaseFilterValues
  filtersActive: boolean
  meta: PageMeta
  size: number
  pageSizeOptions: number[]
}>()

const emit = defineEmits<{
  (e: 'update:keyword', value: string): void
  (e: 'update:filter', key: string, value: DatabaseFilterValue): void
  (e: 'search'): void
  (e: 'reset'): void
  (e: 'go-to-page', page: number): void
  (e: 'change-size', size: number): void
}>()

const { showToast } = useToast()
const { copy } = useCopyToClipboard()

function cellText(row: DatabaseRow, col: DatabaseColumn): string {
  const value = row[col.key]
  if (value == null || value === '') return '—'
  return col.format?.(value) ?? String(value)
}

const pubchemQuery = ref('')

// select 选完就搜；number-range 随「搜索」或回车提交，避免每敲一个数字就查一次
function onSelect(key: string, event: Event) {
  emit('update:filter', key, (event.target as HTMLSelectElement).value)
  emit('search')
}

function rangeValue(ctl: DatabaseFilterControl): { min?: number; max?: number } {
  const value = props.filterValues[ctl.key]
  return typeof value === 'object' ? value : {}
}

function onRangeInput(ctl: DatabaseFilterControl, part: 'min' | 'max', event: Event) {
  const raw = (event.target as HTMLInputElement).value.trim()
  emit('update:filter', ctl.key, {
    ...rangeValue(ctl),
    [part]: raw === '' ? undefined : Number(raw),
  })
}

const downloading = ref(false)
async function handleDownload() {
  if (!props.source.download || downloading.value) return
  downloading.value = true
  try {
    await props.source.download.run()
  } catch (error) {
    showToast(errorText(error), 'error')
  } finally {
    downloading.value = false
  }
}
</script>

<template>
  <DataTable
    :columns="source.columns"
    :rows="rows"
    :row-key="(row) => String(row[source.rowKey])"
    :loading="loading"
    min-width="1300px"
    empty-icon="circle_stack"
    :empty-text="$t('databases.table.empty')"
    :meta="meta"
    :size="size"
    :page-size-options="pageSizeOptions"
    @go-to-page="emit('go-to-page', $event)"
    @change-size="emit('change-size', $event)"
  >
    <template #toolbar>
      <SearchInput
        :model-value="keyword"
        :placeholder="source.searchPlaceholder()"
        class="w-full sm:w-72"
        @update:model-value="(v) => emit('update:keyword', v)"
        @search="emit('search')"
      />

      <button
        class="btn btn-primary rounded-lg font-medium shadow-sm flex-1 sm:flex-none kawaru-text-87"
        @click="emit('search')"
      >
        {{ $t('common.action.search') }}
      </button>

      <button
        v-if="keyword || filtersActive"
        class="btn btn-outline border border-base-300 text-base-content/70 hover:bg-base-200 font-medium flex-1 sm:flex-none kawaru-text-87"
        @click="emit('reset')"
      >
        {{ $t('common.action.clear') }}
      </button>

      <!-- shrink-0 + 固定宽度：筛选控件不参与弹性压缩，否则输入框会被挤窄、占位符显示不全 -->
      <template v-for="ctl in source.filterControls ?? []" :key="ctl.key">
        <select
          v-if="ctl.kind === 'select'"
          class="select select-bordered select-sm w-auto shrink-0 kawaru-text-100"
          :value="filterValues[ctl.key] ?? ''"
          :aria-label="ctl.label()"
          @change="onSelect(ctl.key, $event)"
        >
          <option value="">{{ ctl.allLabel() }}</option>
          <option v-for="opt in ctl.options" :key="opt.value" :value="opt.value">
            {{ opt.label() }}
          </option>
        </select>
        <div v-else class="flex shrink-0 items-center gap-1.5">
          <span class="whitespace-nowrap text-base-content/60 kawaru-text-87">{{
            ctl.label()
          }}</span>
          <template v-for="part in ['min', 'max'] as const" :key="part">
            <span v-if="part === 'max'" class="text-base-content/40 kawaru-text-87">–</span>
            <input
              type="number"
              inputmode="decimal"
              min="0"
              step="any"
              class="input input-bordered input-sm w-32 kawaru-text-100"
              :placeholder="ctl.placeholder[part]()"
              :value="rangeValue(ctl)[part] ?? ''"
              :aria-label="ctl.placeholder[part]()"
              @input="onRangeInput(ctl, part, $event)"
              @keydown.enter.prevent="emit('search')"
            />
          </template>
        </div>
      </template>

      <div class="flex-1"></div>

      <button
        v-if="source.download"
        class="btn btn-primary rounded-lg font-medium shadow-sm kawaru-text-87"
        :disabled="downloading"
        @click="handleDownload"
      >
        <span v-if="downloading" class="loading loading-spinner loading-sm"></span>
        <SvgIcon v-else type="download" class="h-4 w-4" />
        {{ source.download.label() }}
      </button>
    </template>

    <template #row="{ row }">
      <td
        v-for="col in source.columns"
        :key="col.key"
        class="py-3 px-4 text-center"
        :class="{ 'font-mono': col.mono }"
      >
        <!-- 图标按钮：列宽有限，文字会和相邻的 HMDB 列挤在一起 -->
        <button
          v-if="col.pubchemField"
          type="button"
          class="btn btn-ghost btn-sm btn-circle text-primary"
          :title="$t('databases.hmdb.pubchemHint')"
          :aria-label="col.label()"
          @click="pubchemQuery = String(row[col.pubchemField] ?? '').trim()"
        >
          <SvgIcon type="search" class="h-5 w-5" />
        </button>

        <a
          v-else-if="col.link?.(row)"
          :href="col.link(row)!"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-ghost btn-sm btn-circle text-primary"
          :title="$t('databases.hmdb.openEntry')"
          :aria-label="col.label()"
        >
          <SvgIcon type="share" class="h-5 w-5" />
        </a>

        <div v-else class="flex min-w-0 items-center justify-center gap-1">
          <span class="truncate" :class="{ 'text-base-content/80': col.copyable }" :title="cellText(row, col)">
            {{ cellText(row, col) }}
          </span>
          <button
            v-if="col.copyable && row[col.key]"
            type="button"
            class="btn btn-ghost btn-xs btn-circle shrink-0 text-base-content/40 hover:text-base-content"
            :title="$t('common.action.copy')"
            :aria-label="$t('common.action.copy')"
            @click="copy(String(row[col.key]))"
          >
            <SvgIcon type="duplicate" class="h-4 w-4" />
          </button>
        </div>
      </td>
    </template>
  </DataTable>

  <PubChemDialog :query="pubchemQuery" @close="pubchemQuery = ''" />
</template>
