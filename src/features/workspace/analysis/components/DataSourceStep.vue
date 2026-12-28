<script setup lang="ts">
import { ref, watch } from 'vue'
import { listPublicFiles, listUserFiles } from '@/features/datasets/api/datasetApi'
import DatasetRow from '@/features/datasets/components/DatasetRow.vue'
import { useDatasetList } from '@/features/datasets/composables/useDatasetList'
import type { File } from '@/features/datasets/types/dataset'
import PaginationBar from '@/shared/components/PaginationBar.vue'
import SearchInput from '@/shared/components/SearchInput.vue'
import { formatBytes, formatDate } from '@/shared/utils/format'

/** 新建分析第 1 步：从「我的」或「公开」数据集里选一个 */
const selected = defineModel<File | null>({ required: true })

const activeTab = ref<'my' | 'public'>('my')
const query = ref('')
const { datasets, loading, error, meta, goToPage, applyFilters } = useDatasetList((...args) =>
  activeTab.value === 'my' ? listUserFiles(...args) : listPublicFiles(...args),
)

// 切换标签立即取数，输入则等停下 300ms
watch(
  [activeTab, query],
  ([tab, filename], [previousTab], onCleanup) => {
    const search = () => applyFilters({ filename: filename.trim() })
    const timer = setTimeout(search, tab === previousTab ? 300 : 0)
    onCleanup(() => clearTimeout(timer))
  },
  { immediate: true },
)

/** 第二行信息：提交者 · 提交时间 */
const detailOf = (dataset: File) =>
  [dataset.submitter, formatDate(dataset.submitTime)].filter(Boolean).join(' · ')
</script>

<template>
  <section class="bg-base-100 rounded-lg border border-base-200 p-4 sm:p-6 shadow-sm">
    <h2 class="kawaru-text-150 font-medium mb-4">{{ $t('workspace.source.title') }}</h2>
    <div role="tablist" class="tabs mb-4">
      <button
        v-for="tab in [
          { id: 'my', label: $t('common.page.myDatasets') },
          { id: 'public', label: $t('common.page.publicDatasets') },
        ] as const"
        :key="tab.id"
        role="tab"
        class="tab kawaru-text-95"
        :class="{ 'tab-active': activeTab === tab.id }"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 一行放不下时先收窄搜索框，还不够才把翻页换到下一行 -->
    <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 mb-2">
      <SearchInput
        v-model="query"
        :placeholder="$t('common.input.searchDatasets')"
        class="w-full sm:w-auto sm:flex-1 sm:min-w-[10em] sm:max-w-[12em]"
      />
      <div
        class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-end gap-2 sm:gap-3 w-full sm:w-auto sm:ml-auto"
      >
        <span class="kawaru-text-100 text-base-content/60 whitespace-nowrap tabular-nums">{{
          $t('common.pagination.summary', {
            page: meta.current_page,
            total: meta.total_pages,
            count: meta.total_records,
          })
        }}</span>
        <PaginationBar
          :current-page="meta.current_page"
          :total-pages="meta.total_pages"
          class="w-full sm:w-auto"
          @go-to-page="goToPage"
        />
      </div>
    </div>

    <div class="max-h-72 overflow-auto border border-base-200 bg-base-100 rounded-md p-2">
      <div v-if="loading" class="flex items-center justify-center p-4">
        <span class="loading loading-spinner loading-md"></span>
      </div>
      <div v-else-if="error" class="kawaru-text-112 text-error p-3">{{ error }}</div>
      <div v-else-if="!datasets.length" class="kawaru-text-112 text-base-content/60 p-3">
        {{ $t('workspace.source.empty') }}
      </div>
      <ul v-else>
        <li
          v-for="dataset in datasets"
          :key="dataset.publicId"
          class="px-2 sm:px-4 py-2 cursor-pointer"
          :class="{ 'bg-base-200': selected?.publicId === dataset.publicId }"
          @click="selected = dataset"
        >
          <DatasetRow
            :name="dataset.filename || dataset.name"
            :detail="detailOf(dataset)"
            :image-path="dataset.imagePath"
            large
          >
            <span class="kawaru-text-95 text-base-content/60 whitespace-nowrap tabular-nums">
              {{ formatBytes(dataset.sizeBytes) }}
            </span>
            <input
              type="radio"
              class="radio radio-sm radio-primary"
              name="selectedDataset"
              :aria-label="dataset.filename || dataset.name"
              :checked="selected?.publicId === dataset.publicId"
            />
          </DatasetRow>
        </li>
      </ul>
    </div>
  </section>
</template>
