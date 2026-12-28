<template>
  <!-- 集合成员列表。manageMode（owner/admin）下可添加、多选移除；
       调序只在 editMode（页头 Edit）时出现，浏览时不打扰 -->
  <SectionCard
    :title="$t('collections.members.title')"
    :badge="
      members.length
        ? $t('collections.members.countBadge', {
            count: members.length,
            limit: COLLECTION_MEMBER_LIMIT,
          })
        : undefined
    "
  >
    <template v-if="manageMode" #aside>
      <div class="flex flex-wrap items-center gap-2">
        <button
          class="btn btn-sm btn-primary kawaru-text-95"
          :disabled="adding"
          @click="emit('add')"
        >
          <SvgIcon v-if="!adding" type="plus" />
          <span v-else class="loading loading-spinner loading-xs"></span>
          {{ $t('collections.members.add') }}
        </button>
        <button
          class="btn btn-sm btn-outline border-base-300 text-error kawaru-text-95 max-sm:hidden"
          :disabled="!selectedIds.size || removing"
          @click="emit('remove', [...selectedIds])"
        >
          <SvgIcon type="trash" />
          {{ removeLabel }}
        </button>
      </div>
    </template>

    <DatasetRows
      :items="members"
      :name-of="(member) => member.filename"
      :detail-of="memberDetail"
      :reorderable="editMode"
      :reordering="reordering"
      large
      :empty-text="
        manageMode ? $t('collections.members.emptyManage') : $t('collections.members.empty')
      "
      @reorder="(from, to) => emit('reorder', from, to)"
    >
      <template #leading="{ item }">
        <input
          v-if="manageMode"
          type="checkbox"
          class="checkbox checkbox-sm checkbox-primary shrink-0"
          :checked="selectedIds.has(item.publicId)"
          :aria-label="$t('collections.picker.selectAria', { name: item.filename })"
          @change="toggleSelect(item.publicId)"
        />
      </template>
      <template #meta="{ item }">
        <div class="kawaru-text-95 text-base-content/60 whitespace-nowrap tabular-nums shrink-0">
          {{ formatBytes(item.sizeBytes) }}
        </div>
      </template>
      <template #actions="{ item }">
        <button
          class="btn btn-ghost btn-sm max-sm:btn-square max-sm:-mr-1.5 text-primary"
          :title="$t('collections.members.downloadAria', { name: item.filename })"
          :aria-label="$t('collections.members.downloadAria', { name: item.filename })"
          @click="emit('download', item.publicId)"
        >
          <SvgIcon type="download" class="size-5" />
        </button>
      </template>
    </DatasetRows>

    <!-- 手机上列表很长，勾选后移除按钮贴在屏幕底部，不用滚回标题处 -->
    <div
      v-if="manageMode && selectedIds.size"
      class="sm:hidden sticky bottom-0 z-10 mt-4 -mx-4 -mb-4 p-4 rounded-b-xl border-t border-base-300 bg-base-100/95 dark:bg-slate-800/95 backdrop-blur"
    >
      <button
        class="btn btn-error text-white w-full kawaru-text-95"
        :disabled="removing"
        @click="emit('remove', [...selectedIds])"
      >
        <SvgIcon type="trash" />
        {{ removeLabel }}
      </button>
    </div>
  </SectionCard>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import type { File } from '@/features/datasets/types/dataset'
import { formatBytes } from '@/shared/utils/format'
import { t } from '@/i18n'
import { COLLECTION_MEMBER_LIMIT } from '../constants/collectionLimits'
import DatasetRows from './DatasetRows.vue'
import SectionCard from './SectionCard.vue'

const props = defineProps<{
  members: File[]
  /** owner/admin 视图：显示 Add/Remove 与多选控件 */
  manageMode?: boolean
  /** 编辑态（页头 Edit 进入）：显示调序控件（手柄拖拽 + 上移/下移） */
  editMode?: boolean
  adding?: boolean
  removing?: boolean
  reordering?: boolean
}>()

const emit = defineEmits<{
  (e: 'add'): void
  (e: 'remove', publicIds: string[]): void
  (e: 'reorder', from: number, to: number): void
  (e: 'download', publicId: string): void
}>()

/** 成员文件的上传状态（后端取值）→ 显示文字；未知取值原样显示 */
function statusLabel(status: string | null | undefined): string {
  if (status === 'completed') return t('common.status.completed')
  if (status === 'uploading') return t('common.status.processing')
  if (status === 'failed') return t('common.status.failed')
  return status ?? ''
}

const memberDetail = (member: File) =>
  [member.experimentType, statusLabel(member.status)].filter(Boolean).join(' · ')

// ---- 多选（仅管理模式）----
const selectedIds = reactive(new Set<string>())

const removeLabel = computed(() =>
  selectedIds.size
    ? t('collections.members.removeSelectedCount', { count: selectedIds.size })
    : t('collections.members.removeSelected'),
)

function toggleSelect(publicId: string) {
  if (selectedIds.has(publicId)) selectedIds.delete(publicId)
  else selectedIds.add(publicId)
}

// 成员列表变化后清掉失效的选择（移除成功/重拉都会走这里）
watch(
  () => props.members,
  (members) => {
    const valid = new Set(members.map((m) => m.publicId))
    for (const id of [...selectedIds]) {
      if (!valid.has(id)) selectedIds.delete(id)
    }
  },
)
</script>
