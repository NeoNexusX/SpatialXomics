<script setup lang="ts">
/** 集合页里的一张分区卡片：标题行（计数徽标、右侧的 #aside）和正文 */
defineProps<{
  title: string
  /** 标题后的计数 */
  badge?: string
  /** 标题下的一行说明 */
  hint?: string
  /** 不要卡片外框，放在弹窗里时用 */
  plain?: boolean
}>()
</script>

<template>
  <section
    :class="{
      'bg-base-100 dark:bg-slate-800 rounded-xl shadow-sm border border-base-300 p-4 sm:p-6':
        !plain,
    }"
  >
    <!-- mr-auto 放在标题或计数上：同一行时 #aside 靠右，换行后靠左 -->
    <div class="flex flex-wrap items-center gap-x-2 gap-y-3" :class="hint ? 'mb-1' : 'mb-4'">
      <h2 class="kawaru-text-125 font-bold text-base-content" :class="{ 'mr-auto': !badge }">
        {{ title }}
      </h2>
      <span
        v-if="badge"
        class="badge badge-sm mr-auto whitespace-nowrap font-medium border border-base-300 bg-base-200 text-base-content/70 kawaru-text-75"
      >
        {{ badge }}
      </span>
      <slot name="aside" />
    </div>
    <p v-if="hint" class="kawaru-text-87 text-base-content/60 mb-4">{{ hint }}</p>
    <slot />
  </section>
</template>
