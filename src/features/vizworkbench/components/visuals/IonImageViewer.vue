<template>
  <div class="flex flex-col h-full">
    <IonImageToolbar
      :title="title"
      :zarr="zarr"
      :display="display"
      :channels-mode="multiIon.overlayActive"
      :pixel-coord="selectedPixelCoord"
      :tic-visible="ticVisible"
      :tic-loading="ticLoading"
      @search-mz="$emit('searchMz', $event)"
      @toggle-tic="$emit('toggleTic')"
      @download="exportImage"
    />
    <div
      data-testid="ion-image-viewer"
      ref="container"
      class="ion-image-viewport relative flex-1 min-h-0 bg-base-200 rounded-lg border border-base-300 overflow-hidden"
      :class="[cursorClass, { 'touch-pinch-zoom': camera.zoom > 1 }]"
      @pointerdown="onPointerDown"
      @wheel.prevent="onWheel"
      @click="onClick"
      @mousemove="onHover"
      @mouseleave="hover = null"
    >
      <canvas
        ref="canvas"
        class="absolute inset-0"
        style="image-rendering: pixelated"
        :style="{
          transform: `translate(${camera.panX}px,${camera.panY}px) scale(${camera.zoom})`,
          transformOrigin: '0 0',
          width: containerW + 'px',
          height: containerH + 'px',
        }"
      />
      <ROIOverlay
        :editor="roi.editor"
        :image-width="zarr.ionCols"
        :image-height="zarr.ionRows"
        :image-rect="{ x: fit.ox, y: fit.oy, width: fit.drawW, height: fit.drawH }"
      />
      <!-- 悬停提示 -->
      <div
        v-if="hover"
        class="absolute pointer-events-none bg-base-100/90 backdrop-blur-sm px-2 py-1 rounded shadow border border-base-300 font-mono"
        :style="{ left: hover.x + 12 + 'px', top: hover.y + 12 + 'px' }"
      >
        <div>({{ hover.col + 1 }}, {{ hover.row + 1 }})</div>
        <!-- 多离子叠加：逐通道列出该像素的强度（色块即通道色） -->
        <div v-for="reading in hover.readings" :key="reading.id" class="flex items-center gap-1.5">
          <template v-if="reading.color">
            <span
              class="w-2 h-2 rounded-sm shrink-0"
              :style="{ backgroundColor: rgbCss(reading.color) }"
            ></span>
            <span class="text-base-content/60">{{ reading.mz?.toFixed(6) }}</span>
          </template>
          <span>{{ reading.intensity.toExponential(2) }}</span>
        </div>
      </div>
      <!-- 缩放控件 -->
      <div
        class="zoom-controls absolute flex items-center bg-base-100/80 backdrop-blur-sm border border-base-300"
        @click.stop
      >
        <button
          type="button"
          class="zoom-control-button flex items-center justify-center hover:bg-base-300 text-base-content/70"
          :title="$t('common.action.zoomOut')"
          :aria-label="$t('common.action.zoomOut')"
          @click="zoomOut"
        >
          <SvgIcon type="minus" class="size-[1.25em]" />
        </button>
        <span class="w-[3.5em] leading-none font-mono text-center text-base-content/60">
          {{ camera.zoom.toFixed(1) }}x
        </span>
        <button
          type="button"
          class="zoom-control-button flex items-center justify-center hover:bg-base-300 text-base-content/70"
          :title="$t('common.action.zoomIn')"
          :aria-label="$t('common.action.zoomIn')"
          @click="zoomIn"
        >
          <SvgIcon type="plus" class="size-[1.25em]" />
        </button>
        <button
          v-if="camera.zoom > 1"
          type="button"
          class="zoom-control-button ms-[0.125em] flex items-center justify-center hover:bg-base-300 text-base-content/50"
          :title="$t('vizworkbench.toolbar.resetZoom')"
          :aria-label="$t('vizworkbench.toolbar.resetZoom')"
          @click="resetZoom"
        >
          1:1
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '@/features/agent/bridge/analysisContext'
import { downloadCanvas } from '@/shared/utils/download'
import { t } from '@/i18n'
import IonImageToolbar from './IonImageToolbar.vue'
import ROIOverlay from './ROIOverlay.vue'
import { useCanvasRenderer } from '../../composables/useCanvasRenderer'
import type { IonChannelState } from '../../composables/useIonChannels'
import type { IonImageDisplay } from '../../composables/useIonImageDisplay'
import type { RoiState } from '../../composables/useROI'
import type { ZarrSession } from '../../composables/useZarrIonImage'
import { useZoomPan } from '../../composables/useZoomPan'
import {
  cameraTransform,
  computeFitTransform,
  fitPointToMatrixCell,
} from '../../utils/fitTransform'
import {
  ION_IMAGE_JPEG_QUALITY,
  ION_IMAGE_MIME,
  flattenOnBackground,
  ionImageFilename,
  type IonImageFormat,
} from '../../utils/ionImageExport'
import type { IonScene } from '../../utils/ionScene'
import { rgbCss, type RGB } from '../../utils/regionPalette'

const props = defineProps<{
  /** The grid, the selected m/z and its tolerance. */
  zarr: ZarrSession
  /** The single image and how it is drawn. */
  display: IonImageDisplay
  /** The ROI editor, the ROI-only mask and the ROI highlight. */
  roi: RoiState
  /** While active, the channel composite replaces the single image. */
  multiIon: IonChannelState
  /** UMAP / KMeans overlay (RGBA, ion-grid sized). */
  overlayData: Uint8ClampedArray | null
  /** 当前选中像素坐标（processed 模式） */
  selectedPixelCoord: { x: number; y: number } | null
  /** TIC 图层是否显示（仅 continuous 模式） */
  ticVisible?: boolean
  /** TIC 图层加载中 */
  ticLoading?: boolean
}>()

const emit = defineEmits<{
  (e: 'searchMz', value: string): void
  /** 开/关 TIC 图层 */
  (e: 'toggleTic'): void
  /** 点击像素（两种模式都加载该像素的谱） */
  (e: 'select-pixel', col: number, row: number): void
}>()

/** 标题；新容差的图还没加载完时说明当前图用的是哪个容差 */
const title = computed(() => {
  const { loadedIonImage, mzTolerance } = props.zarr
  const tolerance = loadedIonImage?.tolerance ?? mzTolerance
  return !props.multiIon.overlayActive && tolerance !== mzTolerance
    ? t('vizworkbench.ionImage.appliedTolerance', { tolerance })
    : t('vizworkbench.ionImage.title')
})

const container = useTemplateRef<HTMLDivElement>('container')
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const { width, height } = useElementSize(container)
const containerW = computed(() => Math.floor(width.value))
const containerH = computed(() => Math.floor(height.value))

const { camera, zoomBy, zoomIn, zoomOut, resetZoom, startPan } = useZoomPan(containerW, containerH)

const scene = computed<IonScene>(() => {
  const { zarr, display, roi, multiIon } = props
  return {
    matrix: display.matrix,
    matrixCols: zarr.ionCols,
    matrixRows: zarr.ionRows,
    colormap: display.colormap,
    intensityScale: display.intensityScale,
    gamma: display.gamma,
    displayMin: display.displayMin,
    displayMax: display.displayMax,
    channels: multiIon.shownChannels,
    channelsMode: multiIon.overlayActive,
    roiMask: roi.roiUnionMask,
    overlayData: props.overlayData,
    roiHighlightData: roi.roiHighlightOverlay,
  }
})

const { scheduleRender, exportTransparentCanvas } = useCanvasRenderer({
  canvasRef: canvas,
  containerW,
  containerH,
  scene,
})
watch([scene, containerW, containerH], scheduleRender)

// A camera change does not invalidate earlier captures. Replacing the raster,
// display settings, masks or layers does. No matrix escapes into saved sessions.
const sceneSnapshot = computed(() => ({ scene: scene.value, identity: crypto.randomUUID() }))
onMounted(() =>
  registerContextProviders({
    ionViewport: () => {
      const { matrixCols, matrixRows } = scene.value
      if (!containerW.value || !containerH.value || !matrixCols || !matrixRows) return null
      return {
        ...sceneSnapshot.value,
        ...camera.value,
        width: containerW.value,
        height: containerH.value,
      }
    },
  }),
)
onBeforeUnmount(() => unregisterContextProviders(['ionViewport']))

/** Where the image sits in the viewport under the current camera. */
const fit = computed(() =>
  cameraTransform(
    computeFitTransform(containerW.value, containerH.value, props.zarr.ionCols, props.zarr.ionRows),
    camera.value,
  ),
)

const cursorClass = computed(() => {
  if (props.roi.editor.drawing) return 'cursor-default'
  return camera.value.zoom > 1 && !props.zarr.isProcessed ? 'cursor-grab' : 'cursor-crosshair'
})

// ---- 鼠标和手指：缩放、拖动平移、点选像素、悬停 ----

/** 鼠标在视口内的位置；画布贴着边框内沿，所以要减掉边框 */
function viewportPoint(e: MouseEvent) {
  const element = container.value!
  const rect = element.getBoundingClientRect()
  return {
    x: e.clientX - rect.left - element.clientLeft,
    y: e.clientY - rect.top - element.clientTop,
  }
}

/** 视口位置对应的矩阵单元格；落在图像之外为 null */
function cellAt({ x, y }: { x: number; y: number }) {
  const { ionCols, ionRows } = props.zarr
  if (!(fit.value.drawW > 0 && fit.value.drawH > 0)) return null
  const cell = fitPointToMatrixCell(x, y, fit.value, ionCols, ionRows)
  const inside = cell.col >= 0 && cell.col < ionCols && cell.row >= 0 && cell.row < ionRows
  return inside ? cell : null
}

function onWheel(e: WheelEvent) {
  if (!e.deltaY) return
  const { x, y } = viewportPoint(e)
  zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, x, y)
}

/** 按下的位置；手指点按会有几像素抖动，不能按鼠标的标准算拖动 */
let pressed = { x: 0, y: 0, slop: 0 }

function onPointerDown(e: PointerEvent) {
  const touch = e.pointerType === 'touch'
  pressed = { x: e.clientX, y: e.clientY, slop: touch ? 12 : 3 }
  // 手指拖动时没有悬停，上一次点按留下的读数会停在原处
  if (touch) hover.value = null
  if (!props.roi.editor.drawing) startPan(e)
}

function onClick(e: MouseEvent) {
  if (props.roi.editor.drawing || !props.display.matrix?.length) return
  // 放大后拖动是平移，松开时的 click 不算点选
  const moved = Math.max(Math.abs(e.clientX - pressed.x), Math.abs(e.clientY - pressed.y))
  if (camera.value.zoom > 1 && moved > pressed.slop) return
  const cell = cellAt(viewportPoint(e))
  if (cell) emit('select-pixel', cell.col, cell.row)
}

const hover = shallowRef<{
  x: number
  y: number
  col: number
  row: number
  /** One reading of the single image, or one per channel with its m/z and color. */
  readings: { id: number; intensity: number; mz?: number; color?: RGB }[]
} | null>(null)

function onHover(e: MouseEvent) {
  const point = viewportPoint(e)
  const cell = cellAt(point)
  const { matrix } = props.display
  const channels = props.multiIon.overlayActive ? props.multiIon.shownChannels : []
  if (!cell || !(channels.length || matrix?.length)) {
    hover.value = null
    return
  }
  const index = cell.row * props.zarr.ionCols + cell.col
  // The ROI-only view hides every pixel outside the ROIs, so they read as empty.
  const mask = props.roi.roiUnionMask
  const read = (source: Float32Array) => (mask && !mask[index] ? 0 : (source[index] ?? 0))
  hover.value = {
    ...point,
    ...cell,
    readings: channels.length
      ? channels.map(({ id, mz, color, matrix }) => ({ id, mz, color, intensity: read(matrix) }))
      : [{ id: 0, intensity: read(matrix!) }],
  }
}

/** 按指定格式导出当前视图。JPG 没有 alpha，先铺白底，否则透明区域会变成黑色 */
function exportImage(format: IonImageFormat) {
  const image = exportTransparentCanvas()
  if (!image) return
  // m/z at the same 6-decimal precision as the rest of the UI;
  // TIC overlay replaces the image, so name the file after TIC instead of m/z.
  const { zarr, multiIon, ticVisible } = props
  const label = multiIon.overlayActive
    ? `_channels_${multiIon.shownChannels.map((c) => c.mz.toFixed(6)).join('_')}`
    : ticVisible
      ? '_TIC'
      : zarr.isContinuous
        ? `_mz_${(zarr.loadedIonImage?.mz ?? zarr.selectedMz).toFixed(6)}`
        : ''
  downloadCanvas(
    format === 'jpeg' ? flattenOnBackground(image) : image,
    ionImageFilename(label, format),
    ION_IMAGE_MIME[format],
    ION_IMAGE_JPEG_QUALITY,
  )
}
</script>

<style scoped>
/* Query the image view itself, so the controls follow the middle column rather
   than the browser viewport. Inline-size containment is safe for this flex item. */
.ion-image-viewport {
  container-type: inline-size;
}

.zoom-controls {
  --zoom-control-size: clamp(1rem, calc(1.2rem + 1.25cqi), 2.625rem);

  inset-inline-end: clamp(0.5rem, 1cqi, 0.75rem);
  inset-block-end: clamp(0.5rem, 1cqi, 0.75rem);
  gap: clamp(0.25rem, 0.5cqi, 0.375rem);
  padding: clamp(0.25rem, 0.5cqi, 0.375rem) clamp(0.375rem, 0.75cqi, 0.625rem);
  border-radius: clamp(0.5rem, 1cqi, 0.75rem);
  font-size: clamp(0.875rem, calc(0.75rem + 0.35cqi), 1rem);
}

.zoom-control-button {
  flex: 0 0 auto;
  inline-size: var(--zoom-control-size);
  block-size: var(--zoom-control-size);
  border-radius: 0.35em;
  font-size: inherit;
}
</style>
