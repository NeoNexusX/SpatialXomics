<template>
  <!-- 挑选数据集：搜索 + 多选行 + 分页。创建页第 1 步和「添加成员」弹窗共用 -->
  <SectionCard :title="title">
    <template #aside>
      <span class="badge badge-primary badge-sm gap-1 font-medium whitespace-nowrap kawaru-text-75">
        <SvgIcon type="check" class="w-[0.9em] h-[0.9em]" />
        {{ $t('collections.picker.selected', { count: selected.length }) }}
      </span>
    </template>

    <SearchInput
      v-model="query"
      :placeholder="$t('collections.picker.searchPlaceholder')"
      class="mb-3"
    />

    <div
      class="max-h-72 overflow-auto border border-base-200 dark:border-slate-700 bg-base-100 dark:bg-slate-800 rounded-md p-2"
    >
      <div v-if="loading" class="flex items-center justify-center p-6">
        <span class="loading loading-spinner loading-md"></span>
      </div>
      <template v-else>
        <div v-if="error" class="text-error p-3">{{ error }}</div>
        <ul v-else-if="datasets.length" class="flex flex-col gap-1">
          <li
            v-for="dataset in datasets"
            :key="dataset.publicId"
            :class="[
              'px-3 py-2 rounded-lg flex items-center gap-3 transition-colors',
              isExcluded(dataset.publicId)
                ? 'opacity-50 cursor-not-allowed'
                : isSelected(dataset.publicId)
                  ? 'bg-primary/10 dark:bg-primary/20 cursor-pointer'
                  : 'hover:bg-base-200 dark:hover:bg-slate-700 cursor-pointer',
            ]"
            @click="!isExcluded(dataset.publicId) && toggle(dataset)"
          >
            <input
              type="checkbox"
              class="checkbox checkbox-sm checkbox-primary shrink-0"
              :checked="isSelected(dataset.publicId)"
              :disabled="isExcluded(dataset.publicId)"
              :aria-label="$t('collections.picker.selectAria', { name: dataset.name })"
              tabindex="-1"
              @click.stop
              @change="toggle(dataset)"
            />
            <div class="w-10 h-10 shrink-0">
              <DatasetThumb
                :image-path="dataset.imagePath"
                :alt="$t('collections.picker.previewAlt', { name: dataset.name })"
              />
            </div>
            <div class="flex-1 min-w-0">
              <div class="font-medium truncate text-base-content" :title="dataset.name">
                {{ dataset.name }}
              </div>
              <div class="kawaru-text-87 text-base-content/60 truncate">
                {{ datasetDetail(dataset) || '–' }}
              </div>
            </div>
            <!-- 已是集合成员：禁选并标注 -->
            <span
              v-if="isExcluded(dataset.publicId)"
              class="badge badge-sm border border-base-300 bg-base-200 text-base-content/60 whitespace-nowrap shrink-0 kawaru-text-75"
            >
              {{ $t('collections.picker.alreadyIn') }}
            </span>
            <div v-else class="kawaru-text-87 text-base-content/60 whitespace-nowrap tabular-nums shrink-0">
              {{ formatBytes(dataset.sizeBytes) }}
            </div>
          </li>
        </ul>
        <div v-else class="text-base-content/60 p-6 text-center">
          {{ $t('collections.picker.empty') }}
        </div>
      </template>
    </div>

    <!-- 按总数判断：这一页可能全是未完成上传、被去掉的数据集，仍要能翻页 -->
    <PaginationFooter
      v-if="meta.total_records"
      class="mt-3"
      :meta="meta"
      :size="size"
      variant="compact"
      @go-to-page="goToPage"
      @change-size="changeSize"
    />
  </SectionCard>
</template>

<script setup lang="ts">
import DatasetThumb from '@/features/datasets/components/DatasetThumb.vue'
import SearchInput from '@/shared/components/SearchInput.vue'
import PaginationFooter from '@/shared/components/PaginationFooter.vue'
import { formatBytes } from '@/shared/utils/format'
import type { CollectionDatasetPicker } from '../composables/useCollectionDatasetPicker'
import { datasetDetail } from '../utils/datasetDetail'
import SectionCard from './SectionCard.vue'

const props = defineProps<{
  picker: CollectionDatasetPicker
  title: string
  /** 已在集合中的成员 public_id：这些行不能再选 */
  excludePublicIds?: string[]
}>()

const {
  datasets,
  loading,
  error,
  meta,
  size,
  query,
  selected,
  isSelected,
  toggle,
  goToPage,
  changeSize,
} = props.picker

const isExcluded = (publicId: string) => !!props.excludePublicIds?.includes(publicId)
</script>
