<script setup lang="ts">
import { localized, type LocalizedText } from '@/shared/config/localizedText'

/** 导航配置里的链接：external 在新标签页打开，其余走站内路由。默认显示 label，可用插槽替换 */
defineProps<{
  item: { to: string; label: LocalizedText; external?: boolean }
  activeClass?: string
}>()
</script>

<template>
  <a v-if="item.external" :href="item.to" target="_blank" rel="noopener noreferrer">
    <slot>{{ localized(item.label) }}</slot>
  </a>
  <RouterLink v-else :to="item.to" :active-class="activeClass">
    <slot>{{ localized(item.label) }}</slot>
  </RouterLink>
</template>
