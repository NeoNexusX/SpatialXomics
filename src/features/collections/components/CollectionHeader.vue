<script setup lang="ts">
/** 集合详情页的页头：返回链接、名称和标题，右侧操作放默认插槽 */
defineProps<{ name: string; title?: string | null }>()
</script>

<template>
  <div class="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
    <div class="min-w-0">
      <router-link
        to="/collections"
        class="inline-flex items-center gap-1 kawaru-text-87 text-base-content/60 hover:text-primary transition-colors"
      >
        <SvgIcon type="back" class="w-[0.9em] h-[0.9em]" />
        {{ $t('common.page.collections') }}
      </router-link>
      <h1
        class="kawaru-text-page-title leading-[1.15] font-bold text-base-content mt-1 truncate"
        :title="name"
      >
        {{ name }}
      </h1>
      <p v-if="title" class="text-base-content/70 mt-0.5 truncate">{{ title }}</p>
    </div>
    <slot />
  </div>
</template>
