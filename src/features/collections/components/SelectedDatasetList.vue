<template>
  <!-- 创建页第 2 步：已选数据集，按选择顺序排列 -->
  <SectionCard
    :title="$t('collections.selected.step2')"
    :badge="
      selected.length
        ? `${selected.length}/${COLLECTION_MEMBER_LIMIT} ${$t('collections.unit.dataset', selected.length)}`
        : undefined
    "
  >
    <template v-if="selected.length" #aside>
      <button class="btn btn-ghost btn-sm kawaru-text-95 text-error" @click="emit('clear-all')">
        <SvgIcon type="trash" class="w-[1em] h-[1em]" />
        {{ $t('common.action.clearAll') }}
      </button>
    </template>

    <DatasetRows
      :items="selected"
      :name-of="(dataset) => dataset.name"
      :detail-of="datasetDetail"
      reorderable
      :empty-text="$t('collections.selected.empty')"
      @reorder="(from, to) => emit('reorder', from, to)"
    >
      <template #actions="{ item }">
        <button
          class="btn btn-ghost btn-sm btn-square kawaru-text-100 text-error"
          :title="$t('collections.selected.removeTitle')"
          :aria-label="$t('collections.selected.removeAria', { name: item.name })"
          @click="emit('remove', item.publicId)"
        >
          <SvgIcon type="close" class="w-[1em] h-[1em]" />
        </button>
      </template>
    </DatasetRows>
  </SectionCard>
</template>

<script setup lang="ts">
import type { File } from '@/features/datasets/types/dataset'
import { COLLECTION_MEMBER_LIMIT } from '../constants/collectionLimits'
import { datasetDetail } from '../utils/datasetDetail'
import DatasetRows from './DatasetRows.vue'
import SectionCard from './SectionCard.vue'

defineProps<{ selected: File[] }>()

const emit = defineEmits<{
  (e: 'reorder', from: number, to: number): void
  (e: 'remove', publicId: string): void
  (e: 'clear-all'): void
}>()
</script>
