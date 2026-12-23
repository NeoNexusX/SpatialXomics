<script setup lang="ts">
import { methodLabel } from '@/shared/utils/methodsNormalize'

/** 一个任务用到的预处理方法 */
defineProps<{ methods: string[] }>()

const COLORS: Record<string, string> = {
  'Noise Reduction': 'bg-sky-100 text-sky-700 dark:bg-sky-400/20 dark:text-sky-300',
  'Baseline Correction': 'bg-amber-100 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300',
  Normalization: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-300',
  'Peak Picking': 'bg-violet-100 text-violet-700 dark:bg-violet-400/20 dark:text-violet-300',
  'Peak Alignment': 'bg-rose-100 text-rose-700 dark:bg-rose-400/20 dark:text-rose-300',
}
</script>

<template>
  <div class="flex flex-wrap gap-1">
    <span
      v-for="method in methods"
      :key="method"
      class="inline-flex items-center rounded-full px-2.5 py-0.5 kawaru-text-75 font-medium"
      :class="COLORS[method] ?? 'bg-base-200 text-base-content/60'"
    >
      {{ methodLabel(method) }}
    </span>
  </div>
</template>
