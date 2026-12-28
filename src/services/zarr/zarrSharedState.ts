/**
 * 当前结果页的 zarr 会话状态：可视化工作台（useZarrIonImage）写入，其余模块和助手只读。
 *
 * 模块级单例：同一时间只能有一个结果页实例，否则后打开的会释放前一个还在用的 store。
 */

import { ref, shallowRef } from 'vue'
import type { ZarrStore } from './zarrStore'
import type { MetadataAttrs, DataMode, PixelSpectrum } from './types/zarr'

/** 当前会话的 store；import 是活绑定，读到的始终是当前实例 */
export let store: ZarrStore | null = null

/** 替换 store 实例；旧实例的 dispose 由调用方负责 */
export function setZarrStore(next: ZarrStore | null): void {
  store = next
}

/** 当前会话的 run 与 zarr 根 URL：注释从旧目录名里取原任务号，用来复现旧结果 */
let zarrSource: { runPublicId: string; url: string } | null = null

export function setZarrSource(next: { runPublicId: string; url: string } | null): void {
  zarrSource = next
}

/** 当前会话已经拿到的 zarr 根 URL（run 不同则返回 null） */
export function currentZarrUrl(runPublicId: string): string | null {
  return zarrSource?.runPublicId === runPublicId ? zarrSource.url : null
}

/** Shared m/z axis (Float64Array). Only populated for continuous mode. */
export const mzAxisRef = shallowRef<Float64Array | null>(null)

/** Ion image dimensions { width, height } */
export const ionDims = shallowRef<{ width: number; height: number } | null>(null)

/** Data mode: 'continuous' or 'processed' */
export const dataModeRef = shallowRef<DataMode | null>(null)

/** Metadata from /metadata/.zattrs */
export const metadataAttrsRef = shallowRef<MetadataAttrs | null>(null)

/** Result polarity. Written by useResultMeta: zarr metadata first, then the source-file record. */
export const polarityRef = ref('')

// ---- Mean spectrum state (continuous mode) ----

/** Mean-spectrum intensities aligned with {@link mzAxisRef}. */
export const meanSpectrumRef = shallowRef<Float32Array | null>(null)
export const spectrumLoading = ref(false)
export const spectrumError = ref<string | null>(null)

/** TIC image, the only image of processed data. */
export const ticMatrix = shallowRef<Float32Array | null>(null)

// ---- Per-pixel spectrum state (both modes) ----

/** 当前显示的像素谱。加载下一个像素期间保留旧谱，加载失败时清空 */
export const pixelSpectrum = shallowRef<PixelSpectrum | null>(null)

export const pixelSpectrumLoading = ref(false)
export const pixelSpectrumError = ref<string | null>(null)

/** 最近一次点击的像素索引（null = 本次会话还没选过像素），失败重试沿用它 */
export const requestedPixelIndex = ref<number | null>(null)

/** continuous 模式谱图区显示平均谱还是像素谱；processed 只有像素谱，不读它 */
export type SpectrumView = 'mean' | 'pixel'
export const spectrumView = ref<SpectrumView>('mean')

/**
 * 切换谱图视图。还没选过像素时没有像素谱可看，忽略切到 'pixel' 的请求
 * （界面上对应按钮也是禁用的）。
 */
export function setSpectrumView(view: SpectrumView): void {
  if (view === 'pixel' && requestedPixelIndex.value === null) return
  spectrumView.value = view
}

/** Reset every ref above. The store itself is disposed and replaced by the caller. */
export function resetZarrSharedState(): void {
  zarrSource = null
  mzAxisRef.value = null
  ionDims.value = null
  dataModeRef.value = null
  metadataAttrsRef.value = null
  polarityRef.value = ''

  meanSpectrumRef.value = null
  spectrumLoading.value = false
  spectrumError.value = null

  ticMatrix.value = null

  pixelSpectrum.value = null
  pixelSpectrumLoading.value = false
  pixelSpectrumError.value = null
  requestedPixelIndex.value = null
  spectrumView.value = 'mean'
}
