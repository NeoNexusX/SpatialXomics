<script setup lang="ts">
/** 只有图标的按钮；title 是悬停提示，也是无障碍名称 */
import type { IconType } from '@/shared/components/svgIcons'

defineProps<{ icon: IconType; title: string; small?: boolean }>()
</script>

<template>
  <button
    type="button"
    class="btn btn-ghost btn-square shrink-0"
    :class="small ? 'btn-sm' : 'size-9'"
    :title="title"
  >
    <SvgIcon :type="icon" :class="small ? 'size-4' : 'size-5'" />
  </button>
</template>
