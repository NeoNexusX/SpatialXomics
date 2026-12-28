<template>
  <div
    class="shrink-0 flex flex-col items-center gap-1.5 w-max kawaru-text-87"
    :class="{ 'opacity-40 pointer-events-none': disabled }"
    :title="disabled ? $t('vizworkbench.ionImage.rangeDisabled') : undefined"
  >
    <!-- 强度条：多离子叠加模式下每通道各自归一化，此条不适用 → 置灰但保留 DOM -->
    <button
      type="button"
      class="mt-1 flex h-8 w-full shrink-0 items-center justify-center rounded-lg text-base-content/50 hover:bg-base-200 hover:text-base-content"
      :aria-label="$t('vizworkbench.ionImage.resetRange')"
      :title="$t('vizworkbench.ionImage.resetRange')"
      :disabled="disabled"
      @click="display.resetRange()"
    >
      <SvgIcon type="refresh" />
    </button>
    <span
      class="range-label kawaru-text-75"
      :title="disabled ? undefined : String(display.displayMax)"
    >
      {{ formatIntensity(display.displayMax) }}
    </span>
    <div
      ref="strip"
      data-testid="display-range-strip"
      class="flex-1 w-[1.5em] rounded-sm border border-base-300 relative cursor-pointer bg-base-200"
      @mousedown.prevent="onStripMouseDown"
    >
      <div class="absolute inset-0 rounded-sm" :style="{ background: display.gradientCss }"></div>
      <!-- 上下两个拖拽手柄结构一致，只是绑定的端点不同；触屏上按手指大小放大可按范围 -->
      <div
        v-for="handle in ['max', 'min'] as const"
        :key="handle"
        :data-testid="`display-range-${handle}`"
        class="absolute inset-x-0 h-3 pointer-coarse:-inset-x-3 pointer-coarse:h-8 pointer-coarse:px-3 touch-none cursor-ns-resize z-10 flex items-center justify-center"
        :style="{ top: handleTop(handle) + '%', transform: 'translateY(-50%)' }"
        @pointerdown="dragHandle($event, handle)"
        @mousedown.stop
      >
        <div class="w-full h-[3px] bg-base-100 rounded shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"></div>
      </div>
    </div>
    <span
      class="range-label kawaru-text-75"
      :title="disabled ? undefined : String(display.displayMin)"
    >
      {{ formatIntensity(display.displayMin) }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import type { IonImageDisplay } from '@/features/vizworkbench/composables/useIonImageDisplay'
import { formatIntensity } from '@/features/vizworkbench/utils/formatIntensity'
import { usePointerDrag } from '@/shared/composables/usePointerDrag'

const props = defineProps<{
  display: IonImageDisplay
  /** The multi-ion overlay normalizes each channel on its own, so the range does not apply. */
  disabled?: boolean
}>()

const strip = useTemplateRef<HTMLElement>('strip')
const span = computed(() => props.display.globalMax - props.display.globalMin || 1)

function clampPct(value: number) {
  return Math.max(0, Math.min(100, value))
}

function handleTop(handle: 'min' | 'max') {
  const { displayMin, displayMax, globalMax } = props.display
  const value = handle === 'max' ? displayMax : displayMin
  return clampPct(((globalMax - value) / span.value) * 100)
}

/** The range value at a pointer height; the strip runs from globalMax at the top to globalMin. */
function valueAt(clientY: number, rect: DOMRect) {
  const topPct = clampPct(((clientY - rect.top) / rect.height) * 100)
  return props.display.globalMax - (topPct / 100) * span.value
}

/** A click on the strip moves the nearer end of the range there. */
function onStripMouseDown(event: MouseEvent) {
  const element = strip.value
  if (!element) return
  const value = valueAt(event.clientY, element.getBoundingClientRect())
  const { displayMin, displayMax } = props.display
  if (Math.abs(displayMin - value) <= Math.abs(displayMax - value))
    props.display.setDisplayMin(value)
  else props.display.setDisplayMax(value)
}

const startDrag = usePointerDrag()

/** Drag one handle; it stays inside the data range. */
function dragHandle(start: PointerEvent, handle: 'min' | 'max') {
  const element = strip.value
  if (!element) return
  const rect = element.getBoundingClientRect()
  const { setDisplayMin, setDisplayMax } = props.display
  const set = handle === 'min' ? setDisplayMin : setDisplayMax
  startDrag(start, (_dx, _dy, event) => set(valueAt(event.clientY, rect)))
}
</script>

<style scoped>
/* 为常见科学计数值预留 8 个等宽字符，拖动时列宽保持稳定，超长数值可撑宽整列。 */
.range-label {
  min-width: 8ch;
  font-family: var(--font-mono, ui-monospace, monospace);
  color: color-mix(in oklch, var(--color-base-content) 60%, transparent);
  line-height: 1;
  text-align: center;
  white-space: nowrap;
}
</style>
