<script setup lang="ts">
/** 集合页里的一张分区卡片：标题行（计数徽标、右侧的 #aside）和正文 */
defineProps<{
  title: string
  /** 标题后的计数 */
  badge?: string
  /** 标题下的一行说明 */
  hint?: string
}>()
</script>

<template>
  <section
    class="bg-base-100 dark:bg-slate-800 rounded-xl shadow-sm border border-base-300 p-4 sm:p-6"
  >
    <div class="flex flex-wrap items-center justify-between gap-3" :class="hint ? 'mb-1' : 'mb-4'">
      <h2 class="kawaru-text-125 font-bold text-base-content flex items-center gap-2">
        {{ title }}
        <span
          v-if="badge"
          class="badge badge-sm font-medium border border-base-300 bg-base-200 text-base-content/70 kawaru-text-75"
        >
          {{ badge }}
        </span>
      </h2>
      <slot name="aside" />
    </div>
    <p v-if="hint" class="kawaru-text-87 text-base-content/60 mb-4">{{ hint }}</p>
    <slot />
  </section>
</template>
