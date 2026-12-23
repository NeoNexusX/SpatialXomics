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
    <!-- ! 用来盖过 style.css 里的图标默认尺寸 -->
    <SvgIcon :type="icon" :class="{ 'size-5!': !small }" />
  </button>
</template>
