<script setup lang="ts">
/**
 * Region preview thumbnail.
 *
 * Sits under the Compare Regions panel and shows the compared groups (A/B) on
 * a dimmed TIC backdrop. Each group is drawn as the union of its members in
 * the group's fixed color, i.e. exactly the pixels the comparison uses.
 *
 * The box keeps one shape whatever the dataset's aspect: the left column's
 * height drives the whole compare section, so a tall dataset must not stretch
 * it. The image is fitted inside and centred.
 */
import { computed, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { canvas2d } from '@/shared/utils/canvas'
import { IMAGE_BACKGROUND } from '@/features/vizworkbench/utils/ionScene'
import { buildRegionMask, type Region, type RegionGrid } from '@/features/vizworkbench/utils/region'
import { COMPARISON_RGB, rgbCss } from '@/features/vizworkbench/utils/regionPalette'
import { compositeMask } from '@/features/vizworkbench/utils/roiMask'

const props = defineProps<{
  /** Regions of the two groups. */
  members: Record<'a' | 'b', Region[]>
  grid: RegionGrid
  /** Backdrop image, drawn dimmed. */
  matrix: Float32Array | null
}>()

// B is painted over A with a lower opacity, so an overlap shows through instead
// of reading as B only.
const groups = computed(() => [
  { name: 'A', regions: props.members.a, color: COMPARISON_RGB.a, opacity: 0.75 },
  { name: 'B', regions: props.members.b, color: COMPARISON_RGB.b, opacity: 0.45 },
])

// One legend entry per group: member labels joined, swatch in the group's color.
const legends = computed(() =>
  groups.value
    .filter((group) => group.regions.length)
    .map((group) => ({
      label: `${group.name} · ${group.regions.map((region) => region.label).join(' + ')}`,
      css: rgbCss(group.color),
    })),
)

/** The groups over a dimmed grayscale of the image, one canvas pixel per grid cell. */
function paintGrid(width: number, height: number): HTMLCanvasElement {
  const { canvas, ctx } = canvas2d(width, height)
  const image = ctx.createImageData(width, height)
  const pixels = image.data
  const count = width * height
  const matrix = props.matrix?.length === count ? props.matrix : null
  const max = matrix ? matrix.reduce((a, b) => (b > a ? b : a), 0) : 0
  const { r, g, b } = IMAGE_BACKGROUND
  for (let i = 0; i < count; i++) {
    // The square root lifts dim tissue out of the backdrop.
    const gray = max > 0 ? 4 + Math.sqrt(matrix![i]! / max) * 88 : 0
    const offset = i * 4
    pixels[offset] = r + gray
    pixels[offset + 1] = g + gray
    pixels[offset + 2] = b + gray
    pixels[offset + 3] = 255
  }
  for (const { regions, color, opacity } of groups.value) {
    const mask = buildRegionMask(regions, props.grid)
    if (mask) compositeMask(pixels, mask, color, Math.round(opacity * 255))
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}

const canvasRef = useTemplateRef<HTMLCanvasElement>('canvasRef')

function draw() {
  const canvas = canvasRef.value
  if (!canvas?.clientWidth) return
  const { clientWidth: boxW, clientHeight: boxH } = canvas
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(boxW * dpr)
  canvas.height = Math.round(boxH * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(dpr, dpr)
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = rgbCss(IMAGE_BACKGROUND)
  ctx.fillRect(0, 0, boxW, boxH)

  const [rows, cols] = props.grid.shape
  if (!rows || !cols) return
  const scale = Math.min(boxW / cols, boxH / rows)
  const w = Math.max(1, Math.round(cols * scale))
  const h = Math.max(1, Math.round(rows * scale))
  ctx.drawImage(paintGrid(cols, rows), Math.round((boxW - w) / 2), Math.round((boxH - h) / 2), w, h)
}

useResizeObserver(canvasRef, draw)
watch(() => [props.members, props.grid, props.matrix], draw)
</script>

<template>
  <div>
    <h3 class="px-3 pt-2 pb-1.5 font-semibold text-base-content kawaru-text-87">
      {{ $t('vizworkbench.compare.preview') }}
    </h3>
    <div v-if="legends.length" class="px-3 pb-2.5 flex flex-wrap gap-x-4 gap-y-1">
      <span
        v-for="legend in legends"
        :key="legend.label"
        class="flex items-center gap-1.5 text-base-content/80"
      >
        <span
          class="w-2.5 h-2.5 rounded-sm border border-base-content/30 shrink-0"
          :style="{ backgroundColor: legend.css }"
        ></span>
        <span class="truncate" :title="legend.label">{{ legend.label }}</span>
      </span>
    </div>
    <div class="px-3 pb-2">
      <canvas
        ref="canvasRef"
        class="block w-full aspect-[4/3] min-h-[180px] max-h-[360px] rounded-md border border-base-300"
        style="image-rendering: pixelated"
      />
    </div>
  </div>
</template>
