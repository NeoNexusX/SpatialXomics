<script setup lang="ts">
import FileName from '@/shared/components/FileName.vue'
import DatasetThumb from './DatasetThumb.vue'

/** 列表里的一行数据集：缩略图、名称和一行说明。内边距、底色和点击由父级决定 */
defineProps<{
  name: string
  /** 名称下面的一行说明 */
  detail: string
  imagePath: string | null
  /** 缩略图放大到 64px，看得清组织结构 */
  large?: boolean
  /** 手机上改成上下排：名称、整行宽的大图、说明 */
  stack?: boolean
}>()

defineSlots<{
  /** 缩略图前面，比如多选框、序号 */
  leading?: () => unknown
  /** 行尾，比如大小、按钮 */
  default?: () => unknown
}>()
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-x-2"
    :class="[large ? 'sm:gap-x-4' : 'sm:gap-x-3', stack ? 'gap-y-2' : 'gap-y-1']"
  >
    <!-- basis 是名称一侧至少要的宽度：不够时行尾整组换到下一行，名称不会被挤没。
         上下排时外两层改为 contents，图片和说明才能各占一行 -->
    <div
      class="flex min-w-0 grow items-center gap-[inherit]"
      :class="[large ? 'basis-[20em]' : 'basis-[14em]', { 'max-sm:contents': stack }]"
    >
      <slot name="leading" />
      <div
        class="shrink-0"
        :class="[
          large ? 'size-16' : 'size-10',
          {
            'max-sm:order-1 max-sm:h-auto max-sm:max-h-72 max-sm:w-full max-sm:aspect-[4/3]': stack,
          },
        ]"
      >
        <DatasetThumb :image-path="imagePath" alt="" />
      </div>
      <div class="min-w-0 flex-1" :class="{ 'max-sm:contents': stack }">
        <!-- 触屏上看不到悬停提示，名称最多显示两行 -->
        <div
          class="min-w-0 flex-1 font-medium text-base-content line-clamp-2 wrap-anywhere"
          :title="name"
        >
          <FileName :name="name" />
        </div>
        <div
          class="truncate text-base-content/60"
          :class="[
            large ? 'kawaru-text-95' : 'kawaru-text-87',
            { 'max-sm:order-1 max-sm:flex-1 max-sm:basis-[8.5em]': stack },
          ]"
        >
          {{ detail || '–' }}
        </div>
      </div>
    </div>
    <div
      class="ml-auto flex shrink-0 items-center gap-[inherit]"
      :class="{ 'max-sm:order-1': stack }"
    >
      <slot />
    </div>
  </div>
</template>
