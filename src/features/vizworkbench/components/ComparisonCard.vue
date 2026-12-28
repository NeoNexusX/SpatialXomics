<script setup lang="ts">
/** Bordered card of the region comparison; its title bar folds the content. */
defineProps<{ title: string }>()

const expanded = defineModel<boolean>('expanded', { required: true })
</script>

<template>
  <div class="flex flex-col overflow-hidden rounded-xl border-2 border-base-content/30 bg-base-100">
    <div class="flex shrink-0 items-center">
      <h2 class="min-w-0 flex-1 kawaru-text-87 font-semibold text-base-content">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left select-none hover:bg-base-200/60"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          <SvgIcon
            :type="expanded ? 'chevron_down' : 'chevron_right'"
            class="shrink-0 text-base-content/60"
          />
          <span class="shrink-0 whitespace-nowrap">{{ title }}</span>
          <slot name="summary" />
        </button>
      </h2>
      <slot name="help" />
    </div>
    <slot v-if="expanded" />
  </div>
</template>
