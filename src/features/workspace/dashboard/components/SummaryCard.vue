<script setup lang="ts">
const VARIANTS = {
  info: { card: 'bg-blue-50 dark:bg-blue-950', count: 'text-blue-600 dark:text-blue-400' },
  success: { card: 'bg-green-50 dark:bg-green-950', count: 'text-green-600 dark:text-green-400' },
  error: { card: 'bg-red-50 dark:bg-red-950', count: 'text-red-600 dark:text-red-400' },
}

defineProps<{
  title: string
  count: number
  subtitle: string
  variant: keyof typeof VARIANTS
}>()
</script>

<template>
  <div
    class="p-4 rounded-lg border border-base-300 shadow-sm text-center"
    :class="VARIANTS[variant].card"
  >
    <div class="kawaru-text-100 text-base-content/60">{{ title }}</div>
    <div class="mt-2 kawaru-text-187 font-bold" :class="VARIANTS[variant].count">{{ count }}</div>
    <div class="mt-1 kawaru-text-100 text-base-content/60">{{ subtitle }}</div>
  </div>
</template>
