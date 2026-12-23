<script setup lang="ts">
import { buildPreviewImageUrl } from '@/features/datasets/utils/imageUtils'
import PreviewImage from './PreviewImage.vue'

/** 数据集缩略图：主预览图加底色和圆角，尺寸由父级控制 */
defineProps<{ imagePath: string | null; alt: string }>()
</script>

<template>
  <div class="w-full h-full rounded-md overflow-hidden bg-base-200 shrink-0">
    <PreviewImage :src="buildPreviewImageUrl(imagePath)" :alt="alt" />
  </div>
</template>
