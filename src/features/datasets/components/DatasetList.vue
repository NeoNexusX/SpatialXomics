<script setup lang="ts">
import { defineAsyncComponent, shallowRef } from 'vue'
import type { PageMeta } from '@/shared/api/response'
import DatasetCard from '@/features/datasets/components/DatasetCard.vue'
import PaginationFooter from '@/shared/components/PaginationFooter.vue'
import type { File } from '@/features/datasets/types/dataset'

const FileMetadataDialog = defineAsyncComponent(() => import('./FileMetadataDialog.vue'))

defineProps<{
  datasets: File[]
  loading: boolean
  error: string
  meta: PageMeta
  size: number
  pagination: (number | string)[]
  isMyDataset: boolean
  canEdit: boolean
  deletingId?: string | null
  packingIds?: Set<string>
}>()

defineEmits<{
  (e: 'view-overview', publicId: string): void
  (e: 'download', publicId: string): void
  (e: 'delete', publicId: string): void
  (e: 'explore', publicId: string): void
  (e: 'metadata-saved', file: File): void
  (e: 'change-size', size: number): void
  (e: 'go-to-page', page: number): void
}>()

const editingDataset = shallowRef<File | null>(null)
</script>

<template>
  <div>
    <!-- Loading state -->
    <div v-if="loading" class="flex flex-col gap-4">
      <div class="skeleton h-40 rounded-xl"></div>
      <div class="skeleton h-40 rounded-xl"></div>
    </div>

    <!-- Error state -->
    <div
      v-else-if="error"
      class="p-4 bg-error/10 rounded mb-4 border border-error/20 text-error kawaru-text-100"
    >
      {{ error }}
    </div>

    <!-- Empty state -->
    <div
      v-else-if="!datasets.length"
      class="p-6 bg-base-100 dark:bg-slate-800 rounded-xl text-base-content mb-4 kawaru-text-100"
    >
      <slot name="empty">{{ $t('datasets.list.empty') }}</slot>
    </div>

    <!-- Data list -->
    <div v-else class="flex flex-wrap gap-6 justify-start">
      <div
        v-for="dataset in datasets"
        :key="dataset.publicId"
        class="w-full md:w-[calc(50%-12px)] flex-shrink-0"
        :class="{ 'opacity-50 pointer-events-none': deletingId === dataset.publicId }"
      >
        <DatasetCard
          :dataset="dataset"
          :is-my-dataset="isMyDataset"
          :can-edit="canEdit"
          :packing="packingIds?.has(dataset.publicId)"
          @view-overview="$emit('view-overview', $event)"
          @download="$emit('download', $event)"
          @delete="$emit('delete', $event)"
          @explore="$emit('explore', $event)"
          @edit="editingDataset = dataset"
        />
      </div>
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
      :current-page="meta.current_page"
      :total-pages="meta.total_pages"
      :total-items="meta.total_records"
      :size="size"
      :page-range="pagination"
      @go-to-page="$emit('go-to-page', $event)"
      @change-size="$emit('change-size', $event)"
    />
  </div>
</template>
