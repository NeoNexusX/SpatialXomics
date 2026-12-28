<script setup lang="ts">
/** 搜索输入框：左侧放大镜，有内容时右侧出现清除按钮；回车触发 search */
defineProps<{
  placeholder?: string
  /** 面板内的小尺寸 */
  compact?: boolean
}>()
const emit = defineEmits<{ (e: 'search', value: string): void }>()
const model = defineModel<string>({ required: true })

/** 输入法里的回车是在确认候选词，不是搜索 */
function onEnter(event: KeyboardEvent) {
  if (!event.isComposing) emit('search', model.value)
}
</script>

<template>
  <!-- 外层也挂字号档位：放大镜是 SvgIcon 默认的 1.125em，读本层字号 -->
  <div class="relative w-full" :class="compact ? 'kawaru-text-68' : 'kawaru-text-95'">
    <!-- 图标必须有 z-10：.input 带不透明背景，在 DOM 里又排在图标之后，否则会盖住图标 -->
    <SvgIcon
      type="search"
      class="absolute z-10 left-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-base-content/40"
      aria-hidden="true"
    />
    <input
      v-model="model"
      type="text"
      :placeholder="placeholder ?? $t('common.action.search')"
      autocomplete="off"
      class="input input-bordered w-full"
      :class="[
        compact ? 'input-sm kawaru-text-68 pl-8' : 'input-md kawaru-text-100 pl-[calc(1.1em+1rem)]',
        model ? 'pr-8' : 'pr-3',
      ]"
      @keydown.enter.prevent="onEnter"
    />
    <button
      v-if="model"
      type="button"
      class="absolute z-10 right-1.5 top-1/2 -translate-y-1/2 btn btn-ghost btn-xs btn-circle text-base-content/40 hover:text-base-content"
      :title="$t('common.action.clear')"
      :aria-label="$t('common.action.clear')"
      @click="model = ''"
    >
      <SvgIcon type="close" class="size-4" />
    </button>
  </div>
</template>
