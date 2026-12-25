<script setup lang="ts">
import type { File } from '@/features/datasets/types/dataset'
import FileName from '@/shared/components/FileName.vue'
import { formatBytes } from '@/shared/utils/format'

/** 新建分析右侧的摘要和提交按钮 */
defineProps<{
  complete: boolean
  /** 各组选中的方法名，没选为空串 */
  pipeline: { key: string; title: string; method: string }[]
  metadata: { label: string; value?: string }[]
  dataset: File | null
  canSubmit: boolean
  submitting: boolean
}>()

const emit = defineEmits<{
  (e: 'submit'): void
}>()
</script>

<template>
  <aside class="lg:col-span-1">
    <div
      class="sticky top-6 rounded-lg border border-base-200 bg-base-100 shadow-sm overflow-hidden divide-y divide-base-200/70"
    >
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pt-5 pb-3">
        <div class="flex-1 break-keep kawaru-text-150 font-semibold">
          {{ $t('workspace.summary.title') }}
        </div>
        <span
          class="badge shrink-0 whitespace-nowrap kawaru-text-100"
          :class="complete ? 'badge-success' : 'badge-warning'"
        >
          {{ complete ? $t('workspace.summary.ready') : $t('workspace.summary.incomplete') }}
        </span>
      </div>

      <div class="px-5 py-4">
        <div class="kawaru-text-112 font-medium text-base-content/60 mb-2">
          {{ $t('common.preprocessing.title') }}
        </div>
        <ul class="space-y-3">
          <li v-for="item in pipeline" :key="item.key">
            <div class="kawaru-text-112 font-medium text-base-content">{{ item.title }}</div>
            <div class="flex items-center justify-between mt-0.5 pl-3">
              <span class="kawaru-text-112 text-base-content/60">{{ item.method || '—' }}</span>
              <SvgIcon
                v-if="item.method"
                type="check"
                class="kawaru-text-100 shrink-0 text-blue-500 dark:text-blue-400"
              />
            </div>
          </li>
        </ul>
      </div>

      <div v-if="metadata.length" class="px-5 py-4">
        <div class="kawaru-text-112 font-medium text-base-content/60 mb-2">
          {{ $t('workspace.summary.metadata') }}
        </div>
        <dl class="space-y-1.5 kawaru-text-112">
          <div
            v-for="item in metadata"
            :key="item.label"
            class="flex items-baseline justify-between gap-3"
          >
            <dt class="font-medium text-base-content shrink-0">{{ item.label }}</dt>
            <dd class="text-base-content/60 text-right min-w-0 break-all">{{ item.value }}</dd>
          </div>
        </dl>
      </div>

      <div class="px-5 py-4">
        <div class="kawaru-text-112 font-medium text-base-content/60 mb-2">
          {{ $t('workspace.summary.selectedDataset') }}
        </div>
        <template v-if="dataset">
          <div class="kawaru-text-112 font-medium text-base-content wrap-anywhere leading-snug">
            <FileName :name="dataset.name" />
          </div>
          <div class="kawaru-text-100 text-base-content/50 mt-1">
            {{ formatBytes(dataset.sizeBytes) }}
          </div>
        </template>
        <div v-else class="kawaru-text-112 text-base-content/40">
          {{ $t('workspace.summary.noDataset') }}
        </div>
      </div>

      <div class="px-5 py-4">
        <button
          class="btn btn-primary w-full h-12 kawaru-text-125 font-semibold disabled:opacity-60"
          :disabled="!canSubmit || submitting"
          @click="emit('submit')"
        >
          <span v-if="submitting" class="loading loading-spinner loading-sm"></span>
          {{ submitting ? $t('workspace.summary.starting') : $t('workspace.summary.start') }}
        </button>
        <div v-if="!canSubmit" class="kawaru-text-100 text-base-content/50 mt-2 text-center">
          {{ $t('workspace.summary.notReady') }}
        </div>
      </div>
    </div>
  </aside>
</template>
