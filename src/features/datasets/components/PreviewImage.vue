<script setup lang="ts">
import { ref, watch } from 'vue'
import { getDatasetPlaceholderSvg } from '@/features/datasets/utils/datasetPlaceholder'

/** 数据集预览图，填满父容器。没有图或加载失败时显示占位图 */
const props = defineProps<{ src: string | null; alt: string }>()

// 配色随机，只生成一次
const placeholder = getDatasetPlaceholderSvg()
const failed = ref(false)
watch(
  () => props.src,
  () => (failed.value = false),
)
</script>

<template>
  <img
    v-if="src && !failed"
    :src="src"
    :alt="alt"
    class="w-full h-full object-contain"
    loading="lazy"
    @error="failed = true"
  />
  <div v-else class="w-full h-full text-base-content" aria-hidden="true" v-html="placeholder" />
</template>
