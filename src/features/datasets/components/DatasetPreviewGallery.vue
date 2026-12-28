<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { buildPreviewImageUrls } from '@/features/datasets/utils/imageUtils'
// 用导入的 t 而不是 $t：单测不安装 i18n 插件
import { t } from '@/i18n'
import PreviewImage from './PreviewImage.vue'

/** 数据集卡片的预览图：平时显示主图，悬停在左右两侧时显示两张离子图 */
const props = defineProps<{ imagePath: string | null; storageMode?: string }>()

// processed 数据没有离子图，只显示主图
const hasIonImages = computed(() => props.storageMode !== 'processed')
const urls = computed(() =>
  buildPreviewImageUrls(props.imagePath).slice(0, hasIonImages.value ? 3 : 1),
)

// 离子图平时看不见，首次悬停再加载，列表页能省下三分之二的图片请求
const revealed = ref(false)
watch(
  () => props.imagePath,
  () => (revealed.value = false),
)
</script>

<template>
  <figure
    class="w-full h-full rounded-lg"
    :class="{ 'hover-gallery': hasIonImages }"
    @pointerenter="revealed = true"
  >
    <div v-for="(url, i) in urls" :key="i" class="w-full h-full overflow-hidden bg-base-200">
      <PreviewImage
        :src="i === 0 || revealed ? url : null"
        :alt="t('datasets.card.previewAlt', { n: i + 1 })"
      />
    </div>
  </figure>
</template>
