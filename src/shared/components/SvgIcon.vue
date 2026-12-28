<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { ICON_MAP, type IconType } from './svgIcons'

const props = defineProps<{ type: IconType }>()

// 未命中（理论上被类型拦住，仅运行时兜底）回退为问号图标
const iconName = computed(() => ICON_MAP[props.type] ?? 'heroicons:question-mark-circle')
</script>

<template>
  <!-- 默认尺寸见 style.css 的 [data-svg-icon]，调用方可用 size-* 覆盖 -->
  <Icon :icon="iconName" data-svg-icon class="inline-block" aria-hidden="true" />
</template>
