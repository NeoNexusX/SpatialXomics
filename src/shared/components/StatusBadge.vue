<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'

/** 任务或账号的状态徽标。字号由调用方传 kawaru-text-*，没传就落回 daisyUI 的默认字号 */
const props = defineProps<{ status: string }>()

const SUCCESS = 'badge-success badge-soft bg-success/10 text-success border-success/30'

// key 是后端状态值；label 在 computed 里取，切换语言时会更新
const STATUS: Record<string, { label: () => string; class: string }> = {
  processing: {
    label: () => t('common.status.running'),
    class: 'badge-info badge-soft bg-info/10 text-info border-info/30',
  },
  completed: { label: () => t('common.status.completed'), class: SUCCESS },
  failed: {
    label: () => t('common.status.failed'),
    class: 'badge-error badge-soft bg-error/10 text-error border-error/30',
  },
  active: { label: () => t('common.status.active'), class: SUCCESS },
  inactive: {
    label: () => t('common.status.inactive'),
    class: 'badge-neutral badge-soft bg-base-200 text-base-content/60 border-base-300',
  },
}

const entry = computed(() => STATUS[props.status.toLowerCase()])
</script>

<template>
  <span
    class="badge font-medium rounded-md border-2 px-2 py-0.5 align-middle"
    :class="entry?.class ?? 'badge-ghost'"
  >
    {{ entry?.label() ?? status }}
  </span>
</template>
