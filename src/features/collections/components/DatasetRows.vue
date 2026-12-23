<script setup lang="ts" generic="T extends { publicId: string; imagePath: string | null }">
import DatasetThumb from '@/features/datasets/components/DatasetThumb.vue'
import { useDragReorder } from '../composables/useDragReorder'

/** 集合里的数据集行：序号、缩略图、名称和说明，可拖拽或用按钮调序。成员列表和创建页的已选列表共用 */
defineProps<{
  items: T[]
  nameOf: (item: T) => string
  /** 名称下面的一行说明 */
  detailOf: (item: T) => string
  reorderable?: boolean
  /** 正在保存顺序，暂不能再移动 */
  reordering?: boolean
  /** 缩略图放大到 64px，看得清组织结构 */
  large?: boolean
  emptyText: string
}>()

const emit = defineEmits<{ (e: 'reorder', from: number, to: number): void }>()

defineSlots<{
  /** 行首，比如多选框 */
  leading?: (props: { item: T }) => unknown
  /** 名称和按钮之间，比如文件大小 */
  meta?: (props: { item: T }) => unknown
  /** 行尾，在上移/下移旁边 */
  actions?: (props: { item: T }) => unknown
}>()

// 只有按住手柄时行才可拖拽，行内的按钮和文字不受影响
const { armed, arm, dragFrom, dragOver, onDragStart, onDrop, resetDrag } = useDragReorder(
  (from, to) => emit('reorder', from, to),
)
</script>

<template>
  <div
    v-if="items.length"
    class="flex flex-col gap-1 border border-base-200 dark:border-slate-700 rounded-md p-2"
  >
    <div
      v-for="(item, i) in items"
      :key="item.publicId"
      :draggable="armed"
      :class="[
        'relative px-3 rounded-lg flex items-center select-none transition-opacity',
        large ? 'py-3 gap-4 kawaru-text-100' : 'py-2 gap-3 kawaru-text-87',
        dragFrom === i ? 'opacity-40' : '',
        dragFrom >= 0 && dragOver === i && dragFrom !== i ? 'border-t-2 border-t-primary' : '',
      ]"
      @dragstart="onDragStart($event, i)"
      @dragover.prevent="dragOver = i"
      @drop.prevent="onDrop"
      @dragend="resetDrag"
    >
      <slot name="leading" :item="item" />

      <span class="w-6 text-center tabular-nums text-base-content/50 kawaru-text-95 shrink-0">
        {{ i + 1 }}
      </span>
      <div
        v-if="reorderable"
        class="shrink-0 cursor-grab active:cursor-grabbing text-base-content/40 hover:text-base-content/70 p-1"
        :title="$t('collections.selected.dragHint')"
        aria-hidden="true"
        @pointerdown="arm"
      >
        <SvgIcon type="bars3" class="w-[1em] h-[1em]" />
      </div>

      <div class="shrink-0" :class="large ? 'w-16 h-16' : 'w-10 h-10'">
        <DatasetThumb
          :image-path="item.imagePath"
          :alt="$t('collections.picker.previewAlt', { name: nameOf(item) })"
        />
      </div>

      <div class="flex-1 min-w-0">
        <div class="font-medium truncate text-base-content" :title="nameOf(item)">
          {{ nameOf(item) }}
        </div>
        <div
          class="text-base-content/60 truncate"
          :class="large ? 'kawaru-text-95' : 'kawaru-text-87'"
        >
          {{ detailOf(item) || '–' }}
        </div>
      </div>

      <slot name="meta" :item="item" />

      <div class="flex items-center gap-1 shrink-0">
        <!-- 触屏和键盘用不了拖拽，靠上移/下移调序 -->
        <template v-if="reorderable">
          <button
            class="btn btn-ghost btn-sm btn-square kawaru-text-100"
            :title="$t('collections.selected.moveUp')"
            :disabled="i === 0 || reordering"
            :aria-label="$t('collections.selected.moveUpAria', { name: nameOf(item) })"
            @click="emit('reorder', i, i - 1)"
          >
            <SvgIcon type="chevron_up" class="w-[1em] h-[1em]" />
          </button>
          <button
            class="btn btn-ghost btn-sm btn-square kawaru-text-100"
            :title="$t('collections.selected.moveDown')"
            :disabled="i === items.length - 1 || reordering"
            :aria-label="$t('collections.selected.moveDownAria', { name: nameOf(item) })"
            @click="emit('reorder', i, i + 1)"
          >
            <SvgIcon type="chevron_down" class="w-[1em] h-[1em]" />
          </button>
        </template>
        <slot name="actions" :item="item" />
      </div>
    </div>
  </div>

  <div
    v-else
    class="border-2 border-dashed border-base-300 dark:border-slate-600 rounded-lg p-8 text-center text-base-content/50"
  >
    <SvgIcon type="queue_list" class="h-10 w-10 mx-auto mb-3 text-base-content/30" />
    <p>{{ emptyText }}</p>
  </div>
</template>
