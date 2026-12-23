<script setup lang="ts">
/** 条件卡的一行：左列标签，右列控件；控件排不下时换到标签下面 */
defineProps<{ label: string; contentClass: string }>()
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-2">
    <span class="w-[28%] min-w-24 shrink-0 whitespace-nowrap text-base-content/50">{{
      label
    }}</span>
    <div class="flex min-w-0 flex-1 gap-2" :class="contentClass">
      <slot />
    </div>
  </div>
</template>
