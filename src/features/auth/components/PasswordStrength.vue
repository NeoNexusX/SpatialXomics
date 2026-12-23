<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'

/** 密码框下方的强度条，注册、重置和修改密码共用 */
const props = defineProps<{ password: string }>()

const LEVELS = [
  { label: () => t('auth.strength.empty'), bar: 'progress-error' },
  { label: () => t('auth.strength.veryWeak'), bar: 'progress-error' },
  { label: () => t('auth.strength.weak'), bar: 'progress-warning' },
  { label: () => t('auth.strength.fair'), bar: 'progress-warning' },
  { label: () => t('auth.strength.good'), bar: 'progress-success' },
  { label: () => t('auth.strength.strong'), bar: 'progress-success' },
]

/** 每满足一条加 1 分，输入了内容至少 1 分 */
const score = computed(() => {
  const { password } = props
  if (!password) return 0
  const checks = [
    password.length >= 8,
    password.length >= 12,
    /[A-Z]/.test(password),
    /[0-9]/.test(password),
    /[^a-zA-Z0-9]/.test(password),
  ]
  return Math.max(1, checks.filter(Boolean).length)
})
const level = computed(() => LEVELS[score.value]!)
</script>

<template>
  <div class="w-full">
    <progress class="progress w-full h-2" :class="level.bar" :value="score" max="5"></progress>
    <div class="flex justify-between kawaru-text-75 opacity-70">
      <span>{{ $t('auth.strength.label') }}</span>
      <span>{{ level.label() }}</span>
    </div>
  </div>
</template>
