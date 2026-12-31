<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import IonImageViewer from '@/features/vizworkbench/components/visuals/IonImageViewer.vue'
import DisplayRangeStrip from '@/features/vizworkbench/components/visuals/DisplayRangeStrip.vue'
import type { ZarrSession } from '@/features/vizworkbench/composables/useZarrIonImage'
import type { IonImageDisplay } from '@/features/vizworkbench/composables/useIonImageDisplay'
import type { RoiState } from '@/features/vizworkbench/composables/useROI'
import type { IonChannelState } from '@/features/vizworkbench/composables/useIonChannels'
import { t } from '@/i18n'

const props = defineProps<{
  isStale: boolean
  /** Selected m/z and tolerance, the grid, loading state and TIC availability. */
  zarr: ZarrSession
  /** Colormap, intensity scale, gamma, display range and the image they apply to. */
  display: IonImageDisplay
  /** The ROI editor overlay, the ROI-only mask and the ROI highlight. */
  roi: RoiState
  /** While active, the multi-ion overlay replaces the single image. */
  multiIon: IonChannelState
  /** UMAP / KMeans overlay (RGBA, ion-grid sized). */
  overlayData: Uint8ClampedArray | null
  /** 当前选中像素坐标（processed 模式） */
  selectedPixelCoord: { x: number; y: number } | null
}>()

defineEmits<{
  (e: 'searchMz', value: string): void
  /** 点击图像中的某个像素（加载该像素的谱） */
  (e: 'select-pixel', col: number, row: number): void
  /** 开/关 TIC 图层（互斥逻辑在页面层处理，见 VizWorkbench） */
  (e: 'toggle-tic'): void
}>()

/** 图像加载占位提示 */
const placeholder = computed(() => {
  if (props.zarr.progressText) return props.zarr.progressText
  if (props.zarr.dataMode === 'processed') return t('vizworkbench.ionImage.loadingTic')
  if (props.zarr.dataMode === null) return t('vizworkbench.ionImage.loadingResult')
  return t('vizworkbench.ionImage.loading')
})

/** 加载持续超过这个时长才盖遮罩，快速切换时不会一闪而过 */
const LOADING_DELAY = 250
const showLoadingOverlay = ref(false)
watch(
  () => props.zarr.loading,
  (loading, _, onCleanup) => {
    showLoadingOverlay.value = false
    if (!loading) return
    const timer = setTimeout(() => (showLoadingOverlay.value = true), LOADING_DELAY)
    onCleanup(() => clearTimeout(timer))
  },
)
</script>

<template>
  <!-- 移动端保留 360px 可用高度；桌面端在首屏剩余空间内与谱图按 4:3 分高。 -->
  <div
    data-testid="ion-image-section"
    :data-loading="zarr.loading ? 'true' : 'false'"
    class="flex gap-2 p-2 min-h-[520px] shrink-0 lg:h-auto lg:min-h-0 lg:flex-[5_1_0%] lg:shrink"
  >
    <div class="flex-1 card bg-base-100 rounded-xl overflow-hidden">
      <div
        v-if="isStale"
        class="flex-1 flex flex-col items-center justify-center text-base-content/40 gap-1"
      >
        <p class="kawaru-text-95">{{ $t('vizworkbench.ionImage.noResult') }}</p>
        <p class="kawaru-text-95">{{ $t('vizworkbench.ionImage.noResultHint') }}</p>
      </div>
      <div
        v-else-if="zarr.error && !display.matrix"
        class="flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center"
      >
        <p class="kawaru-text-112 font-semibold text-error">
          {{ $t('vizworkbench.ionImage.loadFailed') }}
        </p>
        <p
          v-if="zarr.error !== $t('vizworkbench.ionImage.loadFailed')"
          class="kawaru-text-68 text-base-content/60 break-words"
        >
          {{ zarr.error }}
        </p>
        <button
          type="button"
          class="btn btn-sm btn-primary kawaru-text-75"
          @click="zarr.retryImage()"
        >
          {{ $t('common.action.retry') }}
        </button>
      </div>
      <div
        v-else-if="!display.matrix"
        class="flex-1 flex items-center justify-center text-base-content/40 kawaru-text-95"
      >
        <span role="status">{{ placeholder }}</span>
      </div>
      <div v-else class="flex-1 min-h-0 relative overflow-hidden">
        <IonImageViewer
          :zarr="zarr"
          :display="display"
          :roi="roi"
          :multi-ion="multiIon"
          :overlay-data="overlayData"
          :selected-pixel-coord="selectedPixelCoord"
          :tic-visible="zarr.ticOverlayVisible"
          :tic-loading="zarr.ticOverlayLoading"
          @search-mz="$emit('searchMz', $event)"
          @toggle-tic="$emit('toggle-tic')"
          @select-pixel="(col, row) => $emit('select-pixel', col, row)"
        />
        <!-- 切换 m/z 时的加载遮罩（延迟出现，避免快速切换一闪而过）。
             多离子叠加模式下中列显示的是通道合成图，隐藏单图的加载遮罩。 -->
        <div
          v-if="showLoadingOverlay && !multiIon.overlayActive"
          class="absolute inset-0 flex items-center justify-center bg-base-100/80 backdrop-blur-[2px] z-10 transition-opacity duration-200"
        >
          <div class="flex flex-col items-center gap-3">
            <span class="loading loading-spinner loading-lg text-primary"></span>
            <span class="text-base-content/70 kawaru-text-95">{{
              $t('vizworkbench.ionImage.updating')
            }}</span>
          </div>
        </div>
        <div
          v-if="zarr.error"
          role="alert"
          class="absolute left-3 right-3 bottom-3 z-30 rounded-lg border border-error/30 bg-error/10 px-3 py-2 kawaru-text-68 text-error shadow-sm backdrop-blur-sm"
        >
          {{ zarr.error }}
          <button class="btn btn-xs ml-2 kawaru-text-68" type="button" @click="zarr.retryImage()">
            {{ $t('common.action.retry') }}
          </button>
        </div>
      </div>
    </div>

    <DisplayRangeStrip :display="display" :disabled="multiIon.overlayActive" />
  </div>
</template>
