<script setup lang="ts">
import { defineAsyncComponent, shallowRef } from 'vue'
import type { PageMeta } from '@/shared/api/response'
import DatasetCard from '@/features/datasets/components/DatasetCard.vue'
import LoadErrorAlert from '@/shared/components/LoadErrorAlert.vue'
import PaginationFooter from '@/shared/components/PaginationFooter.vue'
import type { File } from '@/features/datasets/types/dataset'

const FileMetadataDialog = defineAsyncComponent(() => import('./FileMetadataDialog.vue'))

defineProps<{
  datasets: File[]
  loading: boolean
  error: string
  meta: PageMeta
  size: number
  isMyDataset: boolean
  canEdit: boolean
  /** 正在删除的数据集，卡片变灰且不能点 */
  deletingIds?: Set<string>
  packingId?: string | null
}>()

defineEmits<{
  (e: 'view-overview', publicId: string): void
  (e: 'download', publicId: string): void
  (e: 'delete', publicId: string): void
  (e: 'explore', dataset: File): void
  (e: 'metadata-saved', file: File): void
  (e: 'retry'): void
  (e: 'change-size', size: number): void
  (e: 'go-to-page', page: number): void
}>()

const editingDataset = shallowRef<File | null>(null)
</script>

<template>
  <div>
    <!-- Loading state -->
    <div v-if="loading" class="grid gap-6 md:grid-cols-2">
      <div v-for="i in 2" :key="i" class="skeleton h-80 rounded-xl"></div>
    </div>

    <LoadErrorAlert
      v-else-if="error"
      :target="$t('datasets.list.target')"
      @retry="$emit('retry')"
    />

    <!-- Empty state -->
    <div
      v-else-if="!datasets.length"
      class="p-6 bg-base-100 dark:bg-slate-800 rounded-xl text-base-content mb-4 kawaru-text-100"
    >
      <slot name="empty" />
    </div>

    <!-- Data list -->
    <div v-else class="grid gap-6 md:grid-cols-2">
      <DatasetCard
        v-for="dataset in datasets"
        :key="dataset.publicId"
        :class="{ 'opacity-50 pointer-events-none': deletingIds?.has(dataset.publicId) }"
        :dataset="dataset"
        :is-my-dataset="isMyDataset"
        :can-edit="canEdit"
        :packing="packingId === dataset.publicId"
        @view-overview="$emit('view-overview', $event)"
        @download="$emit('download', $event)"
        @delete="$emit('delete', $event)"
        @explore="$emit('explore', dataset)"
        @edit="editingDataset = dataset"
      />
    </div>

    <FileMetadataDialog
      v-if="canEdit && editingDataset"
      open
      :dataset="editingDataset"
      :as-admin="!isMyDataset"
      @close="editingDataset = null"
      @saved="$emit('metadata-saved', $event)"
    />

    <!-- Pagination -->
    <PaginationFooter
      v-if="datasets.length"
      :meta="meta"
      :size="size"
      @go-to-page="$emit('go-to-page', $event)"
      @change-size="$emit('change-size', $event)"
    />
  </div>
</template>
