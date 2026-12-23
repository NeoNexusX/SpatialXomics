<script setup lang="ts">
import { computed } from 'vue'
import { formatBytes, formatDate } from '@/shared/utils/format'
import type { CollectionDetail } from '../types/collection'

/** 集合详情页的统计条：成员数、总大小、创建者、更新时间 */
const props = defineProps<{ detail: CollectionDetail }>()

const updatedDate = computed(() => formatDate(props.detail.updatedAt))
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-x-6 gap-y-2 bg-base-100 dark:bg-slate-800 rounded-xl shadow-sm border border-base-300 px-4 py-3 mb-6 kawaru-text-87 text-base-content/70"
  >
    <span class="inline-flex items-center gap-1.5">
      <SvgIcon type="queue_list" class="w-[1.1em] h-[1.1em]" />
      <span class="font-semibold text-base-content">{{ detail.memberCount }}</span>
      {{ $t('collections.unit.dataset', detail.memberCount) }}
    </span>
    <span class="inline-flex items-center gap-1.5">
      <SvgIcon type="folder" class="w-[1.1em] h-[1.1em]" />
      {{ formatBytes(detail.totalSize) }}
    </span>
    <span
      class="inline-flex items-center gap-1.5"
      :title="$t('collections.card.owner', { name: detail.ownerUsername })"
    >
      <SvgIcon type="user" class="w-[1.1em] h-[1.1em]" />
      {{ detail.ownerUsername }}
    </span>
    <span v-if="updatedDate" class="ml-auto whitespace-nowrap">
      {{ $t('collections.card.updated', { date: updatedDate }) }}
    </span>
  </div>
</template>
