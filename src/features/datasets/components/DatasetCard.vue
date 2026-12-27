<template>
  <!-- 排版跟随卡片自身的宽度，图片不缩小：窄卡片（手机、平板双列）从上到下是名称、图片、信息、操作；
       32rem 起图片和信息并排，41rem 起操作改为右侧一列。 -->
  <div class="@container h-full">
    <div
      class="flex h-full flex-col @[41rem]:flex-row gap-x-4 gap-y-3 p-4 bg-base-100 dark:bg-slate-800 rounded-xl shadow-sm hover:shadow-md transition-shadow duration-200 border border-base-300 cursor-pointer relative overflow-hidden"
      @click="$emit('view-overview', dataset.publicId)"
    >
      <!-- 名称、图片、信息 -->
      <div class="flex flex-1 min-w-0 flex-col gap-2">
        <!-- 名称 + 可见性标志。标志只在 My Datasets 显示，文字放在 title 里，不占横向空间 -->
        <h3
          class="flex items-center gap-2 min-w-0 font-bold text-base-content kawaru-text-112 leading-snug"
          :aria-label="$t('datasets.card.datasetName', { name: dataset.filename || dataset.name })"
        >
          <span
            class="line-clamp-2 @[41rem]:line-clamp-1 wrap-anywhere min-w-0 hover:text-primary dark:hover:text-indigo-400 transition-colors"
            :title="dataset.filename || dataset.name"
          >
            <FileName :name="dataset.name" />
          </span>
          <span
            v-if="isMyDataset"
            class="shrink-0 inline-flex items-center text-slate-400"
            :title="dataset.isPublic ? $t('datasets.card.public') : $t('datasets.card.private')"
            :aria-label="
              dataset.isPublic ? $t('datasets.card.public') : $t('datasets.card.private')
            "
          >
            <SvgIcon :type="dataset.isPublic ? 'region' : 'password'" />
          </span>
        </h3>

        <div class="flex grow flex-col gap-3 @lg:flex-row @lg:items-center @lg:gap-4">
          <!-- 图片 -->
          <div
            class="shrink-0 w-full aspect-[4/3] max-h-72 @lg:size-[250px] rounded-lg overflow-hidden border border-base-300"
          >
            <DatasetPreviewGallery
              :image-path="dataset.imagePath"
              :storage-mode="dataset.storageMode"
            />
          </div>

          <!-- 信息：窄卡片两列、标签在值上面；并排时一行一项。操作在右侧时行高固定，放不下就省略 -->
          <div
            class="grid grid-cols-2 gap-x-4 gap-y-2.5 @lg:flex @lg:flex-1 @lg:flex-col @lg:gap-2 min-w-0 text-base-content kawaru-text-81"
          >
            <p
              v-for="field in metaFields"
              :key="field.label"
              class="min-w-0 wrap-anywhere @[41rem]:truncate"
              :title="field.value ?? ''"
            >
              <span
                class="block text-base-content/60 @lg:mr-2 @lg:inline-block @lg:text-base-content"
                >{{ field.label
                }}<span class="hidden @lg:inline">{{
                  $t('common.format.labelColon', { label: '' })
                }}</span></span
              >
              <span class="font-semibold">{{ field.value || '—' }}</span>
            </p>
          </div>
        </div>
      </div>

      <!-- 上传状态 + 操作，整块点击不触发卡片跳转。在卡片底部时按列对齐，并排时最多两行。
           在右侧时宽 8em，去掉 pl-3 后装得下最宽的 Visualize；em 跟着本块字号走，换档时列宽同步。 -->
      <div
        class="cursor-default grid grid-cols-2 @xs:grid-cols-3 gap-x-2 pt-2 border-t border-base-300 kawaru-text-81 @lg:kawaru-text-87 @[41rem]:flex @[41rem]:w-[8em] @[41rem]:flex-col @[41rem]:items-start @[41rem]:justify-evenly @[41rem]:gap-y-2 @[41rem]:border-t-0 @[41rem]:border-l @[41rem]:pt-0 @[41rem]:pl-3 @[41rem]:kawaru-text-100"
        :class="{ '@lg:grid-cols-4': actionItems.length > 6 }"
        @click.stop
      >
        <component
          :is="item.onClick ? 'button' : 'div'"
          v-for="item in actionItems"
          :key="item.id"
          class="flex items-center gap-2 py-2 @[41rem]:p-1 font-medium"
          :class="
            item.colorClass ??
            'text-base-content/80 hover:text-base-content transition-colors'
          "
          @click="item.onClick?.()"
        >
          <span v-if="item.spinner" class="loading loading-spinner loading-xs"></span>
          <SvgIcon v-else-if="item.icon" :type="item.icon" />
          <span>{{ item.label }}</span>
        </component>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { File } from '@/features/datasets/types/dataset'
import type { IconType } from '@/shared/components/svgIcons'
import { formatBytes, formatDate } from '@/shared/utils/format'
import DatasetPreviewGallery from '@/features/datasets/components/DatasetPreviewGallery.vue'
import FileName from '@/shared/components/FileName.vue'
import { datasetShareUrl } from '@/features/datasets/utils/shareUrl'
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import { useCopyToClipboard } from '@/shared/composables/useCopyToClipboard'
import { t } from '@/i18n'

const props = defineProps<{
  dataset: File
  isMyDataset?: boolean
  canEdit?: boolean
  packing?: boolean
}>()

const { copyLink } = useCopyToClipboard()

const emit = defineEmits<{
  (e: 'view-overview', publicId: string): void
  (e: 'download', publicId: string): void
  (e: 'delete', publicId: string): void
  (e: 'explore'): void
  (e: 'edit'): void
}>()

const submitDate = computed(() => formatDate(props.dataset.submitTime))

const formattedSize = computed(() => formatBytes(props.dataset.sizeBytes))

const metaFields = computed(() => [
  { label: t('common.meta.organism'), value: vocabLabel(props.dataset.organism) },
  { label: t('common.meta.organismPart'), value: vocabLabel(props.dataset.organismPart) },
  { label: t('common.meta.instrumentModel'), value: props.dataset.instrumentModel },
  { label: t('common.meta.ionisationSource'), value: vocabLabel(props.dataset.ionSource) },
  { label: t('common.meta.analyzer'), value: vocabLabel(props.dataset.analyzer) },
  { label: t('datasets.field.fileSize'), value: formattedSize.value },
  { label: t('datasets.field.submittedBy'), value: props.dataset.submitter },
  { label: t('datasets.card.submitTime'), value: submitDate.value },
])

interface ActionItem {
  id: string
  icon?: IconType
  label: string
  /** 缺省是普通操作的灰字，悬停变深 */
  colorClass?: string
  spinner?: boolean
  onClick?: () => void
}

const actionItems = computed<ActionItem[]>(() => {
  const items: ActionItem[] = []

  // Upload status
  const status = props.dataset.status
  if (status === 'uploading')
    items.push({
      id: 'status',
      label: t('common.status.processing'),
      colorClass: 'text-info',
      spinner: true,
    })
  else if (status === 'completed')
    items.push({
      id: 'status',
      icon: 'success',
      label: t('datasets.card.uploaded'),
      colorClass: 'text-success',
    })
  else if (status === 'failed')
    items.push({
      id: 'status',
      icon: 'error',
      label: t('common.status.failed'),
      colorClass: 'text-error',
    })

  if (props.canEdit)
    items.push({
      id: 'edit',
      icon: 'pencil',
      label: t('common.action.edit'),
      onClick: () => emit('edit'),
    })

  items.push(
    {
      id: 'explore',
      icon: 'search',
      label:
        props.dataset.defaultRunPublicId != null
          ? t('datasets.card.visualize')
          : t('datasets.card.explore'),
      colorClass: 'text-primary',
      onClick: () => emit('explore'),
    },
    {
      id: 'overview',
      icon: 'document-text',
      label: t('datasets.card.overview'),
      onClick: () => emit('view-overview', props.dataset.publicId),
    },
    props.packing
      ? {
          id: 'download',
          label: t('datasets.card.packing'),
          colorClass: 'text-base-content/80',
          spinner: true,
        }
      : {
          id: 'download',
          icon: 'download',
          label: t('common.action.download'),
          onClick: () => emit('download', props.dataset.publicId),
        },
    {
      id: 'share',
      icon: 'share',
      label: t('common.action.share'),
      onClick: () => copyLink(datasetShareUrl(props.dataset.publicId)),
    },
  )

  if (props.isMyDataset)
    items.push({
      id: 'delete',
      icon: 'trash',
      label: t('common.action.delete'),
      colorClass: 'text-error',
      onClick: () => emit('delete', props.dataset.publicId),
    })

  return items
})
</script>
