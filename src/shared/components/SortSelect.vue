<script setup lang="ts">
/** 列表工具栏的排序下拉，选项放默认插槽 */
const model = defineModel<string>({ required: true })
</script>

<template>
  <div class="relative w-full min-w-0">
    <select
      v-model="model"
      :aria-label="$t('common.input.sortOrder')"
      class="appearance-none w-full min-w-0 bg-base-100 dark:bg-slate-800 border border-base-300 text-base-content h-10 pl-3 pr-8 rounded-lg cursor-pointer kawaru-text-100"
    >
      <slot />
    </select>
    <div
      class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-base-content/60"
    >
      <SvgIcon type="chevron_down" class="fill-current h-[1.1em] w-[1.1em]" />
    </div>
  </div>
</template>
