<template>
  <div class="flex flex-wrap items-center gap-3 mb-1 pt-1">
    <h2 class="kawaru-text-87 font-semibold">{{ title }}</h2>
    <!-- 右侧控件组统一 kawaru-text-81；daisyUI 的 select/btn 自带 font-size，
         不继承，仍需各自显式挂档位。 -->
    <div class="ml-auto flex flex-wrap items-center gap-2 kawaru-text-81">
      <!-- m/z 搜索（continuous 模式）：可填写目标值，Search/回车命中最近的峰；
           悬停显示更高精度的当前值 -->
      <template v-if="zarr.isContinuous">
        <div
          class="bg-base-100 border border-base-300 rounded-lg px-3 py-1 h-8 flex items-center"
          :title="`m/z ${shownMz.toFixed(8)}`"
        >
          <span class="text-base-content/50 pr-[0.5em]"><i>m/z</i></span>
          <input
            v-model="mzInput"
            data-testid="selected-mz"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            spellcheck="false"
            class="bg-transparent outline-none w-28 font-mono font-semibold"
            @blur="onMzBlur"
            @keydown.enter.prevent="onSearchMz"
          />
        </div>
        <button
          class="btn btn-fluid btn-ghost kawaru-text-81"
          :title="$t('vizworkbench.toolbar.searchHint')"
          @click="onSearchMz"
        >
          {{ $t('common.action.search') }}
        </button>
        <!-- m/z 容差 -->
        <div class="flex items-center gap-1">
          <span class="text-base-content/50">{{ $t('vizworkbench.toolbar.tolerance') }}</span>
          <input
            type="text"
            inputmode="decimal"
            autocomplete="off"
            spellcheck="false"
            class="input input-sm input-bordered w-24 font-mono kawaru-text-81"
            :value="zarr.mzTolerance"
            @input="onToleranceInput"
            @blur="onToleranceBlur"
          />
        </div>
      </template>
      <!-- 像素坐标显示（processed 模式） -->
      <div
        v-if="zarr.isProcessed && pixelCoord"
        class="bg-base-100 border border-base-300 rounded-lg px-3 py-1 h-8 flex items-center"
      >
        <span class="text-base-content/50 pr-[0.25em]">{{
          $t('vizworkbench.spectrum.pixel')
        }}</span>
        <span class="font-mono font-semibold">({{ pixelCoord.x }}, {{ pixelCoord.y }})</span>
      </div>
      <!-- Colormap（两种模式都可用；多离子叠加时颜色由通道决定）。
           紧凑宽度随字号缩放，并为色图名称和箭头保留空间。 -->
      <select
        v-bind="lockedAttrs(channelsMode)"
        data-testid="colormap-select"
        class="select select-fluid select-bordered w-[7em] kawaru-text-81"
        :value="display.colormap"
        @change="display.setColormap(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="c in COLORMAPS" :key="c.value" :value="c.value">{{ c.label }}</option>
      </select>
      <!-- 强度标度：TIC 归一化仅 continuous 模式（processed 本身就是 TIC 图） -->
      <div class="flex items-center gap-1.5">
        <span v-if="zarr.normalizationLoading" class="loading loading-spinner loading-xs"></span>
        <!-- TIC 使用简短标签，宽度仍容纳英文 Linear 和下拉箭头。 -->
        <select
          :title="zarr.normalizationError ?? undefined"
          v-bind="lockedAttrs(channelsMode)"
          data-testid="intensity-scale-select"
          class="select select-fluid select-bordered w-[6.5em] kawaru-text-81"
          :class="{ 'select-error': zarr.normalizationError }"
          :value="zarr.normalizationLoading ? 'tic' : display.intensityScale"
          @change="display.setIntensityScale(($event.target as HTMLSelectElement).value)"
        >
          <option value="linear">{{ $t('vizworkbench.toolbar.linear') }}</option>
          <option value="log">{{ $t('vizworkbench.toolbar.log') }}</option>
          <option
            v-if="zarr.canNormalize"
            value="tic"
            :title="$t('vizworkbench.toolbar.ticNormHint')"
          >
            {{ $t('vizworkbench.toolbar.ticNorm') }}
          </option>
        </select>
        <span
          v-if="zarr.normalizationError && !channelsMode"
          role="status"
          class="text-error kawaru-text-68 max-w-56"
          >{{ zarr.normalizationError }}</span
        >
      </div>
        <!-- TIC 图层（仅 continuous）：预计算的总离子流图按当前色图着色后直接覆盖
             当前离子图。与强度标度里的 "TIC"（归一化，逐像素相除）是两回事，文案
             刻意区分。 -->
      <button
        v-if="zarr.isContinuous"
        type="button"
        data-testid="tic-overlay-button"
        class="btn btn-fluid kawaru-text-81 border"
        :class="
          ticVisible
            ? 'bg-sky-500 hover:bg-sky-600 text-white border-sky-500'
            : 'btn-ghost border-transparent'
        "
        :disabled="ticLoading || channelsMode"
        :title="
          channelsMode
            ? $t('vizworkbench.ionImage.rangeDisabled')
            : $t('vizworkbench.toolbar.ticImageHint')
        "
        @click="emit('toggle-tic')"
      >
        <span v-if="ticLoading" class="loading loading-spinner loading-xs"></span>
        {{ $t('vizworkbench.toolbar.ticImage') }}
      </button>
      <button
        v-bind="lockedAttrs(channelsMode)"
        class="btn btn-fluid btn-ghost kawaru-text-81"
        @click="onReset"
      >
        {{ $t('common.action.reset') }}
      </button>
      <!-- 导出：主按钮按默认格式（JPG）一键下载，悬停展开格式选择。
           菜单贴着按钮下沿，不留 margin —— hover 菜单一旦离开按钮盒就会闪断。 -->
      <div class="dropdown dropdown-end dropdown-hover">
        <button
          type="button"
          data-testid="export-button"
          class="btn btn-fluid btn-ghost kawaru-text-81"
          :aria-label="$t('vizworkbench.toolbar.exportImage')"
          @click="onPick(DEFAULT_ION_IMAGE_FORMAT)"
        >
          <SvgIcon type="download" />
          JPG
          <SvgIcon type="chevron_down" class="size-[0.8em] opacity-60" />
        </button>
        <ul
          class="menu dropdown-content w-max rounded-box border border-base-300 bg-base-100 p-1 shadow-lg"
        >
          <li v-for="(ext, format) in ION_IMAGE_EXT" :key="format">
            <button type="button" :data-testid="`export-${ext}`" @click="onPick(format)">
              <span class="font-mono uppercase">{{ ext }}</span>
            </button>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ZARR_STORE } from '@/shared/config/defaults'
import type { IonImageDisplay } from '../../composables/useIonImageDisplay'
import type { ZarrSession } from '../../composables/useZarrIonImage'
import {
  DEFAULT_ION_IMAGE_FORMAT,
  ION_IMAGE_EXT,
  type IonImageFormat,
} from '../../utils/ionImageExport'
import { lockedAttrs } from '../../utils/lockedAttrs'

/** 可选色图：value 传给 zarr 渲染，label 用于展示（色图是专有名称，各语言都显示英文原名） */
const COLORMAPS = [
  { value: 'viridis', label: 'Viridis' },
  { value: 'inferno', label: 'Inferno' },
  { value: 'magma', label: 'Magma' },
  { value: 'hot', label: 'Hot' },
  { value: 'gray', label: 'Gray' },
] as const

const props = defineProps<{
  title: string
  zarr: ZarrSession
  display: IonImageDisplay
  /** 多离子叠加模式：色图、强度标度、重置都不适用，置灰但保留 */
  channelsMode: boolean
  /** 当前选中像素坐标（processed 模式） */
  pixelCoord: { x: number; y: number } | null
  /** TIC 图层是否显示（仅 continuous 模式渲染按钮） */
  ticVisible?: boolean
  /** TIC 图层加载中（读取 stats/tic，通常很快） */
  ticLoading?: boolean
}>()

const emit = defineEmits<{
  (e: 'search-mz', value: string): void
  /** 开/关 TIC 图层 */
  (e: 'toggle-tic'): void
  /** 导出当前视图，format 由悬停菜单或默认格式决定 */
  (e: 'download', format: IonImageFormat): void
}>()

/**
 * 导出并收起菜单：daisyUI 的 dropdown 靠 :focus-within 展开，
 * 不主动 blur 的话，点过的按钮会把菜单一直留在展开态。
 */
function onPick(format: IonImageFormat) {
  emit('download', format)
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

/** 默认容差，再加全部显示设置 */
function onReset() {
  props.zarr.setMzTolerance(ZARR_STORE.defaultMzTolerance)
  props.display.reset()
}

// ---- m/z 搜索框 ----

/** 图上这张离子图的 m/z；新选的离子加载完之前不变 */
const shownMz = computed(() => props.zarr.loadedIonImage?.mz ?? props.zarr.selectedMz)

/** 输入框内容：随图像更新，用户键入的值保留为待搜索内容 */
const mzInput = ref('')
function resetMzInput() {
  mzInput.value = shownMz.value.toFixed(6)
}
watch(shownMz, resetMzInput, { immediate: true })

/** 失焦时仅修正空/非法输入（含 Number('') === 0 的清空场景）：
 *  合法数值保留，避免 blur 先于 Search 的 click 触发把待搜索值冲掉。 */
function onMzBlur() {
  if (!(Number(mzInput.value) > 0)) resetMzInput()
}

/** 搜索提交后先恢复已加载图像的中心值；命中其他峰时由上面的 watch 回显新图。 */
function onSearchMz() {
  emit('search-mz', mzInput.value)
  void nextTick(resetMzInput)
}

// ---- 容差输入框（取值范围由 setMzTolerance 钳位） ----

/** 空、'0'、'0.' 等非正数一律不提交，保持上一次有效值，避免输入过程中重载图像 */
function onToleranceInput(e: Event) {
  const raw = Number((e.target as HTMLInputElement).value)
  if (raw > 0) props.zarr.setMzTolerance(raw)
}

/** 失焦时清空/非法输入回退到默认容差，并显示实际生效的值 */
function onToleranceBlur(e: Event) {
  const el = e.target as HTMLInputElement
  const raw = Number(el.value)
  props.zarr.setMzTolerance(raw > 0 ? raw : ZARR_STORE.defaultMzTolerance)
  el.value = String(props.zarr.mzTolerance)
}
</script>

<style scoped>
/* daisyUI 的 btn-xs…btn-xl 用 rem 推导高度与内边距（--size-field），字号变了尺寸不跟。
   这里把尺寸全改成 em，让按钮随自身字号等比缩放；比例沿用 btn-sm（2 / 0.75）。
   字号由模板上的 kawaru-text-81 档位类给出；与 .btn 并用（它仍提供配色/圆角/交互），
   但不要再叠加 btn-sm 等尺寸档位类。 */
.btn-fluid {
  height: 2em;
  min-height: 1rem;
  padding-inline: 0.75em;
  gap: 0.25em;
}

/* select 版的流体尺寸，高度与 .btn-fluid 对齐。
   .select 的下拉箭头是 background-image，靠右侧内边距让位、靠 background-position
   定位（默认 .75rem/1.75rem 与 20px/16.1px 都是绝对值），所以这三项要一并改成 em，
   否则缩放时文字会顶到箭头上。
   换算基准是 .select 自带的 .875rem = 14px，四个值都要除以它——注意右内边距
   1.75rem ÷ 14px = 2em（不是 1.75em）。写成 1.75em 会让文字右界落在 1.75em，
   而箭头左端在 1.4286 + 0.2857 = 1.7143em，仅剩 0.036em 间隙，文字一贴边就糊上箭头。
   2em 还原了原设计 4px（0.286em）的安全间距。 */
.select-fluid {
  height: 2em;
  min-height: 1rem;
  padding-inline: 0.75em 2em;
  background-position:
    calc(100% - 1.4286em) calc(1px + 50%),
    calc(100% - 1.15em) calc(1px + 50%);
  background-size:
    0.2857em 0.2857em,
    0.2857em 0.2857em;
}
</style>
