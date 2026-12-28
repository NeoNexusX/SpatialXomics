<template>
  <div class="flex flex-col select-none kawaru-text-75">
    <!-- Info：仪器信息 / 生物与样本信息 / 预处理 -->
    <CollapsibleSection
      v-if="rowGroups.length || meta.methods.length"
      :title="$t('vizworkbench.info.info')"
    >
      <div class="divide-y divide-base-content/10 select-text text-base-content">
        <section v-for="group in rowGroups" :key="group.key" class="py-3 first:pt-1 last:pb-0">
          <h3 :class="SUBHEAD_CLASS">{{ group.title }}</h3>
          <!-- 长值保持单行，超出部分截断，悬停查看完整内容。 -->
          <dl class="space-y-1.5">
            <div
              v-for="row in group.rows"
              :key="row.label"
              class="flex min-w-0 gap-3 items-baseline"
            >
              <dt class="shrink-0 whitespace-nowrap kawaru-text-68">{{ row.label }}</dt>
              <dd
                class="min-w-0 flex-1 truncate text-right font-mono kawaru-text-62"
                :title="row.value"
              >
                {{ row.value }}
              </dd>
            </div>
          </dl>
        </section>
        <section v-if="meta.methods.length" class="py-3 first:pt-1 last:pb-0">
          <h3 :class="SUBHEAD_CLASS">{{ $t('common.preprocessing.title') }}</h3>
          <ul class="space-y-1">
            <li
              v-for="m in meta.methods"
              :key="m"
              :title="methodLabel(m)"
              class="kawaru-text-62 flex items-center gap-1.5 min-w-0"
            >
              <span class="shrink-0 w-[0.25em] h-[0.25em] rounded-full bg-blue-400"></span>
              <span class="truncate">{{ methodLabel(m) }}</span>
            </li>
          </ul>
        </section>
      </div>
    </CollapsibleSection>

    <!-- ─── 强度：直方图、显示上下限与 Gamma 都在调「强度 → 颜色」的映射，
         多离子叠加时一起置灰（同一句提示） ─── -->
    <CollapsibleSection :title="$t('vizworkbench.spectrum.intensity')" class="mt-5">
      <div class="space-y-3 text-base-content">
        <div>
          <div class="relative h-[5em] rounded border border-base-content/50 bg-base-200">
            <canvas ref="histogram" class="absolute inset-0 w-full h-full" />
            <div
              v-for="bound in rangeBounds"
              :key="bound.key"
              class="absolute top-0 bottom-0 w-[2px] bg-red-500/80 z-10"
              :style="{ left: markerLeft(bound.value) + '%' }"
            />
          </div>
          <div
            class="mt-1 flex flex-wrap justify-between gap-x-3 kawaru-text-62 text-base-content/60"
          >
            <span v-for="row in statRows" :key="row.label"
              >{{ row.label }}
              <span class="font-mono text-base-content">{{ row.value }}</span></span
            >
          </div>
        </div>

        <!-- 标签列宽度使用容器字号，避免与标签自身字号叠加缩放。 -->
        <div class="space-y-2">
          <div v-for="bound in rangeBounds" :key="bound.key" class="flex items-center gap-2">
            <span class="w-[2em] text-right kawaru-text-68">{{ bound.label }}</span>
            <input
              v-bind="lockedAttrs(channelsMode)"
              type="text"
              :aria-label="bound.label"
              class="input input-sm input-bordered flex-1 kawaru-text-68 font-mono"
              :value="formatIntensity(bound.value, 2)"
              @change="onBoundInput($event, bound.key)"
            />
            <span class="w-[4em] text-right kawaru-text-68 font-bold">{{
              pctLabel(bound.value)
            }}</span>
          </div>
        </div>

        <div>
          <div class="flex items-center justify-between mb-1 kawaru-text-68">
            <div class="flex items-center gap-1">
              <label :for="gammaId">{{ $t('vizworkbench.overlay.gamma') }}</label>
              <SectionHelp :label="$t('vizworkbench.overlay.gamma')">
                {{ $t('vizworkbench.overlay.gammaHint') }}
              </SectionHelp>
            </div>
            <span class="font-mono">{{ display.gamma.toFixed(1) }}</span>
          </div>
          <input
            :id="gammaId"
            v-bind="lockedAttrs(channelsMode)"
            type="range"
            class="range range-xs range-primary"
            min="0.5"
            max="1.5"
            step="0.1"
            :value="display.gamma"
            @input="display.setGamma(+($event.target as HTMLInputElement).value)"
          />
          <div class="flex justify-between mt-0.5 kawaru-text-62 text-base-content/60">
            <span>0.5</span>
            <span>1.0</span>
            <span>1.5</span>
          </div>
        </div>
      </div>
    </CollapsibleSection>

    <slot name="actions" />
  </div>
</template>

<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import CollapsibleSection from '@/shared/components/CollapsibleSection.vue'
import SectionHelp from '@/features/vizworkbench/components/SectionHelp.vue'
import { upperBound } from '@/shared/utils/bisect'
import { methodLabel } from '@/shared/utils/methodsNormalize'
import { sampleInfo } from '@/features/datasets/constants/fileMetadataFields'
import { vocabLabel } from '@/features/datasets/constants/vocabLabels'
import type { IonImageDisplay } from '@/features/vizworkbench/composables/useIonImageDisplay'
import type { ResultMeta } from '@/features/vizworkbench/composables/useResultMeta'
import { formatIntensity } from '@/features/vizworkbench/utils/formatIntensity'
import { lockedAttrs } from '@/features/vizworkbench/utils/lockedAttrs'
import { t } from '@/i18n'

const props = defineProps<{
  /** Display range, histogram and gamma of the ion image. */
  display: IonImageDisplay
  /** 采集元数据（合并 zarr attrs 与源文件记录）、源文件记录与预处理方法 */
  meta: ResultMeta
  /** 多离子叠加激活：显示上下限与 Gamma 不参与叠加渲染，置灰（与工具栏 Colormap 同一语义） */
  channelsMode: boolean
}>()

/** 「信息」里各子项的小标题 */
const SUBHEAD_CLASS = 'mb-1.5 kawaru-text-75 font-semibold text-base-content/70'
const gammaId = useId()

// ---- 信息 ----

/** 「信息」里的键值子项；空值不显示，整组为空时小标题也不显示 */
const rowGroups = computed(() =>
  [
    {
      key: 'acquisition',
      title: t('vizworkbench.info.instrumentInfo'),
      rows: acquisitionRows.value,
    },
    { key: 'sample', title: t('datasets.overview.sampleInfo'), rows: sampleRows.value },
  ]
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.value) }))
    .filter((group) => group.rows.length),
)

const acquisitionRows = computed<{ label: string; value?: string }[]>(() => {
  const a = props.meta.acquisition
  return [
    // zarr 属性里的极性可能是小写（positive），词表按首字母大写的原值查显示文字
    { label: t('common.meta.polarity'), value: vocabLabel(capitalize(a.polarity)) },
    { label: t('common.meta.instrumentModel'), value: a.instrumentModel },
    { label: t('common.meta.analyzer'), value: a.analyzer },
    { label: t('common.meta.ionisationSource'), value: a.ionSource },
    { label: t('common.meta.pixelSize'), value: props.meta.pixelSize },
    { label: t('vizworkbench.info.dimensions'), value: props.display.imageInfo.pixels },
    {
      label: t('common.meta.resolvingPower'),
      value: formatResolvingPower(a.resolvingPower, a.resolvingPowerMz),
    },
    // 基质名、溶剂表达式原样显示，涂布方式显示「中文 (English)」
    { label: t('common.meta.maldiMatrix'), value: vocabLabel(a.maldiMatrix) },
    { label: t('common.meta.matrixApplication'), value: vocabLabel(a.maldiMatrixApplication) },
    { label: t('common.meta.solvent'), value: a.solvent },
    // 谱图 / 存储模式的取值是专业术语，原样显示
    { label: t('common.meta.spectrumMode'), value: a.spectrumMode },
    { label: t('common.meta.storageMode'), value: a.storageMode },
  ]
})

/** 和数据集详情页同一组样本字段；只在源数据集记录里有，zarr 不带 */
const sampleRows = computed(() => {
  const file = props.meta.sourceFile
  return (file ? sampleInfo(file) : []).map(({ label, value }) => ({
    label,
    value: vocabLabel(value),
  }))
})

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** 分辨率附带标定的 m/z（与数据集详情页同一文案）；没有 m/z 时只显示分辨率 */
function formatResolvingPower(rp: string | undefined, mz: string | undefined) {
  if (!rp || !mz) return rp
  return t('datasets.overview.resolvingPowerAt', { mzLabel: 'm/z', mz, rp })
}

// ---- 强度 ----

/** 直方图下方的一行：当前离子图的非零像素占比与 TIC */
const statRows = computed(() => {
  const { nonZero, totalIon } = props.display.imageInfo
  return [
    { label: t('vizworkbench.info.nonZero'), value: nonZero },
    { label: 'TIC', value: totalIon },
  ]
})

const rangeBounds = computed(() => [
  { key: 'max' as const, label: t('vizworkbench.info.max'), value: props.display.displayMax },
  { key: 'min' as const, label: t('vizworkbench.info.min'), value: props.display.displayMin },
])

/** 填的不是数字时保持原来的上下限，输入框一律改回实际生效的值 */
function onBoundInput(e: Event, bound: 'min' | 'max') {
  const input = e.target as HTMLInputElement
  const value = parseFloat(input.value)
  const { display } = props
  if (!isNaN(value)) (bound === 'min' ? display.setDisplayMin : display.setDisplayMax)(value)
  input.value = formatIntensity(bound === 'min' ? display.displayMin : display.displayMax, 2)
}

function markerLeft(value: number) {
  const { globalMin, globalMax } = props.display
  return Math.max(0, Math.min(100, ((value - globalMin) / (globalMax - globalMin || 1)) * 100))
}

/** 上下限在非零像素里的百分位 */
function pctLabel(value: number): string {
  const sorted = props.display.sortedNonZero
  if (!sorted.length) return '0.00%'
  const rank = upperBound(sorted, value)
  let pct = (rank / sorted.length) * 100
  if (rank < sorted.length) pct = Math.min(pct, 99.99)
  return pct.toFixed(2) + '%'
}

const histogram = useTemplateRef<HTMLCanvasElement>('histogram')
useResizeObserver(histogram, drawHistogram)
watch(() => props.display.intensityHistogram, drawHistogram)

function drawHistogram() {
  const canvas = histogram.value
  if (!canvas) return
  const { width, height } = canvas.getBoundingClientRect()
  // Collapsed section: display:none reports a 0×0 box. Skip so the canvas
  // keeps its last good bitmap until the section is reopened (the observer
  // fires again with the real size).
  if (!width || !height) return
  const dpr = window.devicePixelRatio || 1
  canvas.width = width * dpr
  canvas.height = height * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(dpr, dpr)
  ctx.fillStyle = '#9ca3af'
  const bins = props.display.intensityHistogram
  const highest = Math.max(...bins, 1)
  const slot = width / bins.length
  bins.forEach((count, i) => {
    const barHeight = (count / highest) * height
    ctx.fillRect(i * slot, height - barHeight, Math.max(1, slot - 1), barHeight)
  })
}
</script>
