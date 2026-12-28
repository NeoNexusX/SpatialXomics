<template>
  <div class="flex h-[320px] flex-col lg:h-full">
    <!-- 标题区：header 插槽放附加控件（如 SpectrumSection 的平均谱 / 像素谱切换） -->
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 mb-3">
      <h2 class="kawaru-text-87 font-semibold">{{ $t('vizworkbench.spectrum.title') }}</h2>
      <slot name="header" />
      <div
        v-if="!loading && !error && (chartData.length || dataMode !== 'processed')"
        class="ml-auto text-base-content/50 font-mono"
      >
        {{ $t('vizworkbench.spectrum.peakCount', { count: formatNumber(chartData.length) }) }}
      </div>
    </div>

    <!-- 加载中 -->
    <div
      v-if="loading"
      class="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 bg-base-200 rounded-lg border border-base-content/30"
    >
      <span class="loading loading-spinner loading-lg text-primary"></span>
      <p class="kawaru-text-95 text-base-content/60">
        {{
          loadingText ??
          (dataMode === 'processed'
            ? $t('vizworkbench.spectrum.loading')
            : $t('vizworkbench.spectrum.loadingAverage'))
        }}
      </p>
    </div>

    <!-- 错误 -->
    <div
      v-else-if="error"
      class="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 bg-base-200 rounded-lg border border-base-content/30"
    >
      <SvgIcon type="warning" class="size-[2.1em] text-error" />
      <p class="kawaru-text-95 text-error font-semibold">
        {{ $t('vizworkbench.spectrum.loadFailed') }}
      </p>
      <p class="kawaru-text-81 text-base-content/50 max-w-md text-center">{{ error }}</p>
      <button class="btn btn-sm btn-outline mt-2 kawaru-text-75" @click="$emit('retry')">
        {{ $t('common.action.retry') }}
      </button>
    </div>

    <!-- 空态：数据已加载但没有可画的点（如 centroid 全零的像素谱） -->
    <div
      v-else-if="emptyText && !chartData.length"
      class="flex-1 min-h-0 flex items-center justify-center bg-base-200 rounded-lg border border-base-content/30"
    >
      <p class="kawaru-text-95 text-base-content/60">{{ emptyText }}</p>
    </div>

    <!-- 谱图 -->
    <div v-else class="relative flex-1 min-h-0">
      <div
        data-testid="average-spectrum-chart"
        ref="container"
        class="absolute inset-0 bg-base-100 overflow-hidden"
        @mousedown.capture="onChartPress"
        @click.capture="onChartClick"
      ></div>
      <span
        v-if="intensityExponent"
        class="pointer-events-none absolute top-0 -translate-x-1/2 kawaru-text-75 leading-4"
        :style="{ left: `${multiplierCenter}px`, color: palette.axis.label }"
        >×10<sup>{{ intensityExponent }}</sup></span
      >
      <!-- 更新遮罩：新数据到达前保留旧谱。变为可见时延迟淡入（缓存命中时新谱通常先到，
           遮罩根本不出现），隐藏时不延迟；pointer-events-none 不挡谱图交互 -->
      <div
        aria-hidden="true"
        class="absolute inset-0 flex items-center justify-center bg-base-100/60 pointer-events-none transition-opacity duration-150"
        :class="updating ? 'opacity-100 delay-200' : 'opacity-0'"
      >
        <span v-if="updating" class="loading loading-spinner loading-md text-primary"></span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useResizeObserver, useTimeoutFn } from '@vueuse/core'
import * as echarts from 'echarts/core'
import { LineChart, BarChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  GraphicComponent,
  type GraphicComponentOption,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { DataMode } from '@/services/zarr/types/zarr'
import { useTheme } from '@/shared/composables/useTheme'
import { formatNumber } from '@/shared/utils/format'
import { spectrumPalette } from '../../utils/spectrumPalette'
import {
  centerZoomWindow,
  clampZoomWindow,
  formatSpectrumIntensity,
  formatSpectrumMz,
  thinToWidth,
  type ChartPoint,
  type ZoomWindow,
} from '../../utils/spectrumChartData'
import { findClosestDisplayedMz } from '../../utils/spectrumSelection'
import { i18n, t } from '@/i18n'

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  GraphicComponent,
  CanvasRenderer,
])

const props = defineProps<{
  /** [mz, intensity] 数据对（按 mz 排序） */
  chartData: ChartPoint[]
  /** 全局 mz_axis 中当前选中峰的索引（仅 continuous 模式使用） */
  selectedMzIndex?: number
  /** 当前选中 m/z 值（用于绘制红色标记线） */
  selectedMz?: number
  loading: boolean
  error: string | null
  /** 'centroid' → 柱状图, 'profile' → 折线图 */
  spectrumMode?: string
  /** 数据模式 */
  dataMode?: DataMode | null
  /** 已有谱图时的更新态：保留当前图表并叠加遮罩，不整体切到加载态 */
  updating?: boolean
  /** 覆盖默认的加载文案 */
  loadingText?: string
  /** 数据为空时显示的文案；不传则保留空的图表区（如平均谱加载前） */
  emptyText?: string
}>()

const emit = defineEmits<{
  /** continuous 模式：点击谱图后选中最近的真实峰 */
  (e: 'select-mz', mz: number): void
  (e: 'retry'): void
}>()

// ---- 底部垂直布局预算（px）----
// grid.bottom 取各项之和而非写死值，保证轴名/刻度不被 dataZoom 滑块遮挡
const CHART_LAYOUT = {
  /** 刻度与 m/z 共用一行，下方留出滑块顶部拖柄和间隙 */
  tickMargin: 8,
  tickFont: 12,
  sliderClearance: 11,
  /** 右端刻度居中，给长小数的右半部分留出空间 */
  axisNameGap: 44,
  axisNameWidth: 36,
  axisNameFont: 18,
  /** 滑块厚度，需与 dataZoom slider.height 一致 */
  zoomHeight: 24,
  /** 滑块底距，需与 dataZoom slider.bottom 一致 */
  zoomBottom: 8,
  /** 红色选择线上方 m/z 标签字号，需与 buildSelectorGraphic 的 font 一致 */
  selectorLabelFont: 16,
  /** 标签底边与网格顶边的间隙，需与 buildSelectorGraphic 的 y 偏移一致 */
  selectorLabelGap: 2,
} as const

/**
 * grid.top：红色选择线的 m/z 标签画在网格顶边之上（textVerticalAlign: 'bottom'），
 * 顶边留白不够时标签上半截会被容器的 overflow-hidden 裁掉，所以按标签实际占高预留。
 */
const GRID_TOP = Math.ceil(CHART_LAYOUT.selectorLabelFont * 1.25) + CHART_LAYOUT.selectorLabelGap

/** grid.bottom：以上各项之和 */
const GRID_BOTTOM =
  CHART_LAYOUT.tickMargin +
  CHART_LAYOUT.tickFont +
  CHART_LAYOUT.sliderClearance +
  CHART_LAYOUT.zoomHeight +
  CHART_LAYOUT.zoomBottom

const intensityExponent = ref(0)
const multiplierCenter = ref(0)

function intensitySplits(height: number) {
  // 2～4 个区间对应约 3～5 个刻度，实际间隔由 ECharts 取整。
  return Math.max(2, Math.min(4, Math.floor((height - GRID_TOP - GRID_BOTTOM) / 32)))
}

/** 当前主题对应的整套图表配色（ECharts 不读 CSS 变量，需随主题重建 options） */
const { isDark } = useTheme()
const palette = computed(() => spectrumPalette(isDark.value))

// ---- ECharts 实例管理 ----

const container = useTemplateRef<HTMLDivElement>('container')
let chartInstance: echarts.ECharts | null = null
/** 当前图表的纵轴分段数，高度变化时重算 */
let splitNumber = 0

/** ECharts 未公开的组件模型：grid 给出实际绘图区，dataZoom 给出当前缩放窗口 */
interface ComponentModel {
  coordinateSystem?: { getRect(): { x: number; y: number; width: number; height: number } }
  getPercentRange?(): number[] | undefined
  getValueRange?(): number[] | undefined
}

function componentModel(type: 'grid' | 'dataZoom') {
  const chart = chartInstance as unknown as {
    getModel():
      | { getComponent(type: string, index: number): ComponentModel | undefined }
      | undefined
  } | null
  return chart?.getModel()?.getComponent(type, 0)
}

/** ECharts 会按刻度宽度调整网格，倍率、选中标签和点击判断共用实际绘图区 */
function getGridRect() {
  return componentModel('grid')?.coordinateSystem?.getRect()
}

function syncMultiplierPosition() {
  if (!intensityExponent.value) return
  const grid = getGridRect()
  if (grid) multiplierCenter.value = grid.x + 4
}

/** 红色选择线和它的 m/z 标签 */
function buildSelectorGraphic(): GraphicComponentOption[] {
  if (!chartInstance) return []
  const idx = props.selectedMzIndex
  const mz = props.selectedMz
  if (idx == null || idx < 0 || mz == null) return []
  const x = chartInstance.convertToPixel({ xAxisIndex: 0 }, mz)
  const gridRect = getGridRect()
  if (!gridRect) return []
  const topY = gridRect.y
  const bottomY = topY + gridRect.height
  const outside = x < gridRect.x - 0.5 || x > gridRect.x + gridRect.width + 0.5
  const text = formatSpectrumMz(mz)
  const font = `${CHART_LAYOUT.selectorLabelFont}px monospace`
  // 左端为倍率留出半个标签宽度和间距，右端放不下时整体左移；仅移动文字，红线仍对准真实峰。
  const labelX = Math.min(
    intensityExponent.value ? Math.max(x + 4, multiplierCenter.value + 28) : x + 4,
    chartInstance.getWidth() - echarts.format.getTextRect(text, font).width,
  )

  return [
    {
      id: 'mz-selector-line',
      ignore: outside,
      type: 'line',
      z: 100,
      silent: true,
      shape: { x1: x, y1: topY, x2: x, y2: bottomY },
      style: { stroke: palette.value.selector, lineWidth: 1.5 },
    },
    {
      id: 'mz-selector-label',
      ignore: outside,
      type: 'text',
      z: 100,
      silent: true,
      x: labelX,
      y: topY - CHART_LAYOUT.selectorLabelGap,
      style: {
        text,
        fill: palette.value.selector,
        font,
        align: 'left',
        verticalAlign: 'bottom',
      },
    },
  ]
}

/** 重画选择线；processed 模式没有共享 m/z 轴，不显示 */
function updateSelector() {
  if (!chartInstance || props.dataMode === 'processed') return
  chartInstance.setOption({ graphic: buildSelectorGraphic() })
}

/**
 * 选中 m/z 落在当前缩放窗口外时，保持窗口宽度平移过去（目标居中）。
 * 未缩放（全谱可见）或目标已在窗口内时不动作，避免打断用户正在进行的查看；
 * 注释行点击 / m/z 搜索 / 区域比较表的选择都汇聚到 selectedMzIndex，此处统一接管。
 */
function panZoomToSelection() {
  if (!chartInstance || props.dataMode === 'processed') return
  const mz = props.selectedMz
  const data = props.chartData
  if (mz == null || !data.length) return
  const zoom = readZoomWindow()
  if (!zoom) return // 未缩放：目标峰在全谱视图中本就可见
  if (mz >= zoom[0] && mz <= zoom[1]) return // 已在窗口内：只移红线
  const [startValue, endValue] = centerZoomWindow(zoom, mz, data)
  // inside 与 slider 两个 dataZoom 绑定同一 xAxis，dispatch 一个另一个同步跟随；
  // 触发的 datazoom 事件会重画红线
  chartInstance.dispatchAction({
    type: 'dataZoom',
    dataZoomIndex: 0,
    startValue,
    endValue,
  })
}

/** 缩放、改尺寸时 ECharts 要先更新坐标系，选择线放到下一个任务再画 */
const { start: scheduleSelector } = useTimeoutFn(updateSelector, 0, { immediate: false })

/**
 * 读取用户当前的 m/z 缩放窗口（null = 未缩放）。
 * 取自 dataZoom 模型的值窗口，与图表尺寸无关：图表容器被 v-if 暂时移除之后，
 * 读到的仍是用户设定的窗口。
 */
function readZoomWindow(): ZoomWindow | null {
  const dataZoom = componentModel('dataZoom')
  const percent = dataZoom?.getPercentRange?.()
  const value = dataZoom?.getValueRange?.()
  if (!percent || !value) return null
  // 滑块拖回两端时百分比可能带浮点尾差
  if (percent[0]! <= 1e-6 && percent[1]! >= 100 - 1e-6) return null
  const [start, end] = value
  return Number.isFinite(start) && Number.isFinite(end) && end! > start! ? [start!, end!] : null
}

/**
 * 构建完整 ECharts options。提取为独立函数，每次 render 都用
 * notMerge: true 传入，确保 dataZoom 缩略图与主图完全同步。
 * zoom 为沿用的 m/z 缩放窗口（null = 全谱）。
 */
function buildOptions(targetWidth: number, zoom: ZoomWindow | null): Record<string, unknown> {
  const isProfile = props.spectrumMode === 'profile'
  // 沿用的窗口按 m/z 值还原（startValue/endValue），否则显示全谱
  const zoomRange = zoom ? { startValue: zoom[0], endValue: zoom[1] } : { start: 0, end: 100 }
  const shadowData = thinToWidth(props.chartData, targetWidth)
  const colors = palette.value
  const axisLines = {
    axisLine: { lineStyle: { color: colors.axis.line } },
    axisTick: { lineStyle: { color: colors.axis.line } },
    splitLine: { lineStyle: { color: colors.axis.splitLine, type: 'dashed' } },
  }
  return {
    tooltip: {
      trigger: 'axis',
      confine: true,
      // 提示框是 HTML，可以直接用主题的颜色变量
      backgroundColor: 'var(--color-base-100)',
      borderColor: 'color-mix(in oklab, var(--color-base-content) 25%, transparent)',
      textStyle: { color: 'var(--color-base-content)' },
      formatter(params: unknown) {
        const items = params as Array<{ data: ChartPoint; dataIndex: number }>
        if (!items?.length) return ''
        const [mz, intensity] = items[0]!.data
        return `<div class="font-mono kawaru-text-75">
            <div><i>m/z</i>: <strong>${formatSpectrumMz(mz)}</strong></div>
            <div>${t('vizworkbench.spectrum.intensity')}: <strong>${formatSpectrumIntensity(intensity)}</strong></div>
          </div>`
      },
    },
    grid: {
      left: 54,
      right: CHART_LAYOUT.axisNameGap + CHART_LAYOUT.axisNameWidth,
      top: GRID_TOP,
      bottom: GRID_BOTTOM,
    },
    xAxis: {
      type: 'value',
      name: 'm/z',
      scale: true,
      // 显式钉死 min/max 为数据真实范围：scale:true 默认会取"nice"整数刻度，
      // 往往比数据实际范围更宽，主图两侧就会留出空白；而 dataZoom 缩略图的阴影
      // 永远是按（抽稀后）数据自身的最小/最大值撑满整个滑块宽度渲染的，不认
      // 这个 nice 范围，于是两者边缘对不齐。钉死后主图也是从数据首尾点撑满，
      // 和缩略图口径一致。
      min: props.chartData[0]?.[0],
      max: props.chartData[props.chartData.length - 1]?.[0],
      nameLocation: 'end',
      nameGap: CHART_LAYOUT.axisNameGap,
      axisLabel: {
        color: colors.axis.label,
        margin: CHART_LAYOUT.tickMargin,
        fontSize: CHART_LAYOUT.tickFont,
        hideOverlap: true,
        // 两端的刻度是首尾数据点的 m/z，同样取 8 位；其余刻度本来就是整齐的数，不补零
        formatter: (value: number) => echarts.format.addCommas(Number(formatSpectrumMz(value))),
      },
      axisPointer: { label: { show: false } },
      nameTextStyle: {
        fontSize: CHART_LAYOUT.axisNameFont,
        verticalAlign: 'top',
        padding: [
          CHART_LAYOUT.tickMargin + (CHART_LAYOUT.tickFont - CHART_LAYOUT.axisNameFont) / 2,
          0,
          0,
          0,
        ],
        color: colors.axis.nameText,
        fontFamily: '"Times New Roman", Times, serif',
        fontStyle: 'italic',
      },
      ...axisLines,
    },
    yAxis: {
      type: 'value',
      name: t('vizworkbench.spectrum.intensity'),
      nameLocation: 'center',
      nameGap: 48,
      splitNumber,
      // 缩放时用当前窗口的强度范围更新倍率，返回 undefined 保留自动取整的轴上限。
      max({ min, max }: { min: number; max: number }) {
        const peak = Math.max(Math.abs(min), Math.abs(max))
        intensityExponent.value =
          Number.isFinite(peak) && peak >= 1e5 ? Math.floor(Math.log10(peak / 10)) : 0
        return undefined
      },
      axisLabel: {
        color: colors.axis.label,
        hideOverlap: true,
        formatter(value: number) {
          if (!intensityExponent.value) return echarts.format.addCommas(value)
          return String(Number((value / 10 ** intensityExponent.value).toPrecision(6)))
        },
      },
      nameTextStyle: { fontSize: 20, color: colors.axis.nameText },
      ...axisLines,
    },
    dataZoom: [
      { type: 'inside', xAxisIndex: 0, ...zoomRange },
      {
        type: 'slider',
        xAxisIndex: 0,
        ...zoomRange,
        height: CHART_LAYOUT.zoomHeight,
        bottom: CHART_LAYOUT.zoomBottom,
        borderColor: colors.dataZoom.border,
        fillerColor: colors.dataZoom.filler,
        handleStyle: { color: colors.dataZoom.handle },
        textStyle: { fontSize: 16 },
      },
    ],
    series: [
      // 缩略图专用透明 series：放在数组最前面，供 dataZoom 滑块的 _prepareDataShadowInfo
      // 选中作为缩略图数据源，数据已用 thinToWidth 做过峰值保留抽稀。
      // tooltip.show: false 避免它混入 axis 触发的 tooltip。
      {
        id: 'spectrum-shadow-series',
        type: 'line',
        data: shadowData,
        showSymbol: false,
        silent: true,
        tooltip: { show: false },
        lineStyle: { opacity: 0 },
        areaStyle: { opacity: 0 },
        z: -100,
      },
      isProfile
        ? {
            id: 'spectrum-series',
            type: 'line',
            data: props.chartData,
            showSymbol: false,
            lineStyle: { color: colors.series.line, width: 2 },
            areaStyle: { color: colors.series.area },
          }
        : {
            id: 'spectrum-series',
            type: 'bar',
            data: props.chartData,
            barWidth: 3,
            barGap: '-100%',
            itemStyle: { color: colors.bar },
            large: true,
            // xAxis.min/max 钉死在首尾数据点上，柱子中心正好卡在网格边缘，
            // 默认裁剪会把最左/最右柱子露出网格外的那一半切掉；关掉裁剪即可
            // 完整显示，网格外侧还有 grid.left/right 的边距可以容纳这半根柱子。
            clip: false,
          },
    ],
    animation: false,
  }
}

function renderChart() {
  const element = container.value
  if (!element || !props.chartData.length) return

  // 数据更换（平均谱 / 像素谱切换、连续点像素、主题切换）时沿用用户的缩放窗口。
  // 各条谱共用同一 m/z 轴，窗口按 m/z 值记录而非百分比：centroid 过滤零值后每条谱的
  // 首尾 m/z 不同，x 轴范围（见 buildOptions 的 min/max）随之变化，百分比会错位
  const zoom = clampZoomWindow(readZoomWindow(), props.chartData)

  // 彻底销毁重建，保证 dataZoom 缩略图和主图完全一致
  chartInstance?.dispose()
  chartInstance = echarts.init(element)
  chartInstance.on('rendered', syncMultiplierPosition)
  chartInstance.on('datazoom', () => scheduleSelector())
  splitNumber = intensitySplits(element.clientHeight)
  chartInstance.setOption(buildOptions(element.clientWidth || 800, zoom), { notMerge: true })
  updateSelector()
}

// 加载 / 错误 / 空态结束后 v-if 会重建容器，数据引用可能没变，所以容器也要监听。
// 主题和界面语言决定配色与轴名，切换时一并重建
watch(
  [() => props.chartData, () => props.spectrumMode, container, isDark, i18n.global.locale],
  renderChart,
  { flush: 'post' },
)

useResizeObserver(container, ([entry]) => {
  if (!chartInstance || !entry) return
  chartInstance.resize()
  const next = intensitySplits(entry.contentRect.height)
  if (next !== splitNumber) {
    splitNumber = next
    chartInstance.setOption({ yAxis: { splitNumber } })
  }
  scheduleSelector()
})

// 选中 m/z 变化时移动红线；目标落在缩放窗口外时先把窗口平移过去
watch(
  () => props.selectedMzIndex,
  () => {
    panZoomToSelection()
    updateSelector()
  },
)

onBeforeUnmount(() => {
  chartInstance?.dispose()
  chartInstance = null
})

// ---- 点击选峰（仅 continuous） ----

let pressedX = 0

function onChartPress(event: MouseEvent) {
  pressedX = event.clientX
}

function onChartClick(event: MouseEvent) {
  if (!chartInstance || !container.value || props.dataMode === 'processed') return
  // 拖动缩放窗口松手时也会触发 click
  if (Math.abs(event.clientX - pressedX) > 3) return
  const x = event.clientX - container.value.getBoundingClientRect().left
  const grid = getGridRect()
  if (!grid || x < grid.x || x > grid.x + grid.width) return

  // Let ECharts perform the inverse coordinate conversion so dataZoom,
  // value-axis transforms and the current grid geometry are all honoured.
  const targetMz = Number(chartInstance.convertFromPixel({ xAxisIndex: 0 }, x))
  const mz = findClosestDisplayedMz(props.chartData, targetMz)
  if (mz != null) emit('select-mz', mz)
}
</script>
