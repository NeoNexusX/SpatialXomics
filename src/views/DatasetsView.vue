<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DatasetFilterBar from '@/features/datasets/components/DatasetFilterBar.vue'
import DatasetList from '@/features/datasets/components/DatasetList.vue'
import ExploreConfirmDialog from '@/features/datasets/components/ExploreConfirmDialog.vue'
import {
  useDatasetListPage,
  type DatasetSource,
} from '@/features/datasets/composables/useDatasetListPage'
import { useDownloadProgress } from '@/features/datasets/composables/useDownloadProgress'
import { useExploreDataset } from '@/features/datasets/composables/useExploreDataset'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import { useRequireAuth } from '@/shared/composables/useRequireAuth'

const props = defineProps<{ source: DatasetSource }>()
const route = useRoute()
const router = useRouter()
const { requireAuth } = useRequireAuth()
const { handleDownloadRaw, packingId } = useDownloadProgress()
const { pendingDataset, isConverting, handleExplore, confirmExplore, cancelExplore } =
  useExploreDataset()
const {
  isMine,
  canEdit,
  quotaItems,
  deleteConfirm,
  datasets,
  loading,
  error,
  meta,
  size,
  applyFilters,
  applySort,
  goToPage,
  changeSize,
  refreshCurrentPage,
  handleMetadataSaved,
  viewOverview,
} = useDatasetListPage(props.source)

// 首次打开才加载，关闭后保留上传组件的续传状态。
const UploadModal = defineAsyncComponent(
  () => import('@/features/upload/components/UploadModal.vue'),
)
const uploadState = ref<'unmounted' | 'open' | 'closed'>('unmounted')

function openUpload() {
  if (requireAuth()) uploadState.value = 'open'
}

onMounted(() => {
  if (isMine && route.query.upload === '1') {
    openUpload()
    router.replace({ name: 'MyDatasets' })
  }
})
</script>

<template>
  <div class="min-h-screen bg-base-200">
    <div class="max-w-[1680px] mx-auto p-4 md:p-8 kawaru-text-100">
      <h1 class="kawaru-text-page-title leading-[1.15] font-bold text-base-content mb-6">
        {{ isMine ? $t('common.page.myDatasets') : $t('common.page.publicDatasets') }}
      </h1>

      <div
        v-if="isMine"
        class="flex flex-col md:flex-row md:flex-wrap items-start md:items-center gap-3 md:gap-6 mb-4 kawaru-text-100 text-base-content/80"
      >
        <span v-for="item in quotaItems" :key="item.label" class="px-3 whitespace-nowrap">
          {{ item.label }}
          <strong class="text-base-content">{{ item.used }} / {{ item.limit }}</strong>
        </span>
        <button
          class="btn btn-ghost kawaru-text-100 md:ml-auto"
          :disabled="loading"
          :title="$t('datasets.my.refreshStatusHint')"
          @click="refreshCurrentPage()"
        >
          <SvgIcon
            type="refresh"
            class="w-[1.2em] h-[1.2em]"
            :class="{ 'animate-spin': loading }"
          />
          {{ $t('datasets.my.refreshStatus') }}
        </button>
      </div>

      <DatasetFilterBar
        :search-placeholder="
          isMine ? $t('datasets.my.searchPlaceholder') : $t('common.input.searchDatasets')
        "
        @upload="openUpload"
        @search="applyFilters({ filename: $event })"
        @apply-filters="applyFilters"
        @sort="applySort"
      />

      <DatasetList
        :datasets="datasets"
        :loading="loading"
        :error="error"
        :meta="meta"
        :size="size"
        :is-my-dataset="isMine"
        :can-edit="canEdit"
        :deleting-ids="deleteConfirm?.deletingIds"
        :packing-id="packingId"
        @view-overview="viewOverview"
        @download="requireAuth() && handleDownloadRaw($event)"
        @explore="requireAuth() && handleExplore($event)"
        @delete="deleteConfirm?.open($event)"
        @metadata-saved="handleMetadataSaved"
        @retry="refreshCurrentPage"
        @change-size="changeSize"
        @go-to-page="goToPage"
      >
        <template #empty>
          {{ isMine ? $t('datasets.list.myEmpty') : $t('datasets.list.publicEmpty') }}
        </template>
      </DatasetList>

      <UploadModal
        v-if="uploadState !== 'unmounted'"
        :is-open="uploadState === 'open'"
        @close="uploadState = 'closed'"
        @upload-success="refreshCurrentPage"
      />

      <ConfirmDialog
        v-if="deleteConfirm"
        :open="deleteConfirm.isOpen"
        :title="$t('datasets.my.deleteTitle')"
        :message="$t('datasets.my.deleteMessage')"
        :confirm-label="$t('common.action.delete')"
        danger
        @confirm="deleteConfirm.confirm"
        @cancel="deleteConfirm.cancel"
      />

      <ExploreConfirmDialog
        :open="!!pendingDataset"
        :loading="isConverting"
        @confirm="confirmExplore"
        @cancel="cancelExplore"
      />
    </div>
  </div>
</template>
