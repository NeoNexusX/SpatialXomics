<script setup lang="ts">
/** Region comparison: the group picker on the left, the results on the right, folding together. */
import { nextTick, ref, toRef, useTemplateRef, watch } from 'vue'
import CompareRegionsPanel from '@/features/vizworkbench/components/CompareRegionsPanel.vue'
import ComparisonResultsTable from '@/features/vizworkbench/components/ComparisonResultsTable.vue'
import { useRegionComparison } from '@/features/vizworkbench/composables/useRegionComparison'
import type { Region, RegionGrid } from '@/features/vizworkbench/utils/region'
import type { DataMode } from '@/services/zarr/types/zarr'

const props = defineProps<{
  /** Saved ROIs and KMeans clusters to pick the groups from. */
  regions: Region[]
  grid: RegionGrid
  dataMode: DataMode | null
  /** Dimmed backdrop of the preview. */
  backdrop: Float32Array | null
  spectrumMode?: string
  selectedMzIndex: number
}>()

const emit = defineEmits<{
  /** A result row was clicked: show that ion. */
  (e: 'select-mz', ionIndex: number): void
}>()

const comparison = useRegionComparison({
  regions: toRef(props, 'regions'),
  grid: toRef(props, 'grid'),
  dataMode: toRef(props, 'dataMode'),
})

const expanded = ref(false)
const root = useTemplateRef<HTMLElement>('root')

// 展开后把中列平滑滚到该区域顶部，展示完整控件和结果。
watch(expanded, async (open) => {
  if (!open) return
  await nextTick()
  root.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
})
</script>

<template>
  <div ref="root" class="w-full flex flex-col items-stretch gap-4 lg:flex-row lg:items-stretch">
    <!-- 左侧正常参与文档流，它的自然高度决定整个区域的高度。 -->
    <div class="w-full min-w-0 lg:w-0 lg:flex-[2_1_0%]">
      <CompareRegionsPanel
        v-model:expanded="expanded"
        :comparison="comparison"
        :available="spectrumMode === 'centroid'"
        :regions="regions"
        :grid="grid"
        :backdrop="backdrop"
      />
    </div>
    <!-- 桌面端右侧不参与高度计算，只填满左侧确定的高度。 -->
    <div class="w-full min-w-0 lg:relative lg:w-0 lg:flex-[5_1_0%] lg:min-h-0">
      <ComparisonResultsTable
        v-model:expanded="expanded"
        class="lg:absolute lg:inset-0"
        :results="comparison.results"
        :scanned-count="comparison.scannedCount"
        :selected-mz-index="selectedMzIndex"
        @select-mz="emit('select-mz', $event)"
      />
    </div>
  </div>
</template>
