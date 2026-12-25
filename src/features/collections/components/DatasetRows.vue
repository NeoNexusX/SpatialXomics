<script setup lang="ts" generic="T extends { publicId: string; imagePath: string | null }">
import DatasetRow from '@/features/datasets/components/DatasetRow.vue'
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
  /** 大缩略图；手机上改成上下排，图片占整行 */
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
    class="flex flex-col border-base-200 dark:border-slate-700"
    :class="
      large
        ? 'max-sm:divide-y divide-base-300 sm:gap-1 sm:rounded-md sm:border sm:p-2'
        : 'gap-1 rounded-md border p-2'
    "
  >
    <DatasetRow
      v-for="(item, i) in items"
      :key="item.publicId"
      :name="nameOf(item)"
      :detail="detailOf(item)"
      :image-path="item.imagePath"
      :large="large"
      :stack="large"
      :draggable="armed"
      :class="[
        'relative select-none transition-opacity sm:rounded-lg sm:px-3',
        large
          ? 'py-4 max-sm:first:pt-0 max-sm:last:pb-0 sm:py-3 kawaru-text-100'
          : 'px-2 py-2 kawaru-text-87',
        dragFrom === i ? 'opacity-40' : '',
        dragFrom >= 0 && dragOver === i && dragFrom !== i ? 'border-t-2 border-t-primary' : '',
      ]"
      @dragstart="onDragStart($event, i)"
      @dragover.prevent="dragOver = i"
      @drop.prevent="onDrop"
      @dragend="resetDrag"
    >
      <template #leading>
        <slot name="leading" :item="item" />

        <span
          class="w-6 text-center tabular-nums text-base-content/50 kawaru-text-95 shrink-0"
          :class="{ 'max-sm:w-auto': large }"
        >
          {{ i + 1 }}
        </span>
        <!-- 触屏拖不动，手机和平板上不显示手柄 -->
        <div
          v-if="reorderable"
          class="flex pointer-coarse:hidden shrink-0 cursor-grab active:cursor-grabbing text-base-content/40 hover:text-base-content/70 p-1"
          :title="$t('collections.selected.dragHint')"
          aria-hidden="true"
          @pointerdown="arm"
        >
          <SvgIcon type="bars3" />
        </div>
      </template>

      <slot name="meta" :item="item" />

      <div class="flex items-center gap-1">
        <!-- 触屏和键盘用不了拖拽，靠上移/下移调序 -->
        <template v-if="reorderable">
          <button
            class="btn btn-ghost btn-sm btn-square"
            :title="$t('collections.selected.moveUp')"
            :disabled="i === 0 || reordering"
            :aria-label="$t('collections.selected.moveUpAria', { name: nameOf(item) })"
            @click="emit('reorder', i, i - 1)"
          >
            <SvgIcon type="chevron_up" class="size-5" />
          </button>
          <button
            class="btn btn-ghost btn-sm btn-square"
            :title="$t('collections.selected.moveDown')"
            :disabled="i === items.length - 1 || reordering"
            :aria-label="$t('collections.selected.moveDownAria', { name: nameOf(item) })"
            @click="emit('reorder', i, i + 1)"
          >
            <SvgIcon type="chevron_down" class="size-5" />
          </button>
        </template>
        <slot name="actions" :item="item" />
      </div>
    </DatasetRow>
  </div>

  <div
    v-else
    class="border-2 border-dashed border-base-300 dark:border-slate-600 rounded-lg p-8 text-center text-base-content/50"
  >
    <SvgIcon type="queue_list" class="size-[2em] mx-auto mb-3 text-base-content/30" />
    <p>{{ emptyText }}</p>
  </div>
</template>
