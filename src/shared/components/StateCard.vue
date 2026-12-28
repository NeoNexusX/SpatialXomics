<script setup lang="ts">
import type { IconType } from './svgIcons'

/** 占满内容区的状态卡片：空列表、找不到内容、需要登录。操作按钮放默认插槽 */
defineProps<{ icon: IconType; title: string; description: string }>()
</script>

<template>
  <div
    class="p-12 bg-base-100 dark:bg-slate-800 rounded-xl border border-base-300 text-center kawaru-text-100"
  >
    <SvgIcon :type="icon" class="size-[2.4em] mx-auto text-base-content/30 mb-4" />
    <h3 class="kawaru-text-112 font-bold text-base-content">{{ title }}</h3>
    <p class="mt-2 text-base-content/60">{{ description }}</p>
    <div v-if="$slots.default" class="mt-6 flex justify-center gap-2"><slot /></div>
  </div>
</template>
