import { zarrErrorMessage } from '@/features/vizworkbench/utils/zarrErrorMessage'
import { zarrSettings } from '@/shared/config/zarr'
import { ZarrTasks } from '@/services/zarr/zarrTasks'
import type { ReadOptions } from '@/services/zarr/zarrReader'
import { readIonImage, type LoadedIonImage } from '@/services/zarr/ionRead'
export { loadIonMatrixByIndex, findClosestMzIndex } from '@/services/zarr/ionRead'
/**
 * Ion image composable — loads zarr data on demand from the run's zarr CDN URL.
 *
 * Supports two data modes:
 *   - continuous: ion image + mean spectrum, plus per-pixel spectra read from
 *     the spectra group (the spectrum panel switches via spectrumView)
 *   - processed: TIC image + per-pixel spectrum
 *
 * selectedMzIndex tracks intent. loadedIonImage tracks the last successful
 * matrix and its acquisition window, including while a replacement is pending.
 *
 * ⚠️ 模块级单例：store / mzAxisRef / dataModeRef 等约 20 个状态已抽到
 * services/zarr/zarrSharedState（跨 feature 共享 API，assistant 只读消费），
 * 由可视化工作台（VizWorkbench）独占写入（useRegionComparison / useAnnotation 等横向消费）。
 * 路由是单实例（/viz 组件复用 + onUnmounted dispose），因此成立；
 * 但切勿同时挂载两个消费者（KeepAlive 多实例、第二页签组件），否则后 init 的
 * 实例会 dispose 前者仍在用的 store。如需多实例，须重构为 provide/inject 工厂。
 * 初始加载按页面代次隔离；后续交互由各自的任务信号取消。
 */

import { computed, onBeforeUnmount, reactive, ref, shallowRef } from 'vue'
import { getZarrUrl } from '@/services/zarr/api/zarrAccessApi'
import { MissingTicError, ZarrIncompatibleError, ZarrStore } from '@/services/zarr/zarrStore'
import {
  // 共享状态收在 services 层（跨 feature API）：这里引入内部使用 + 转发导出
  store,
  setZarrStore,
  setZarrSource,
  mzAxisRef,
  ionDims,
  dataModeRef,
  rowAxisRef,
  metadataAttrsRef,
  meanChartData,
  meanSpectrumRef,
  spectrumLoading,
  spectrumError,
  nMz,
  ticMatrix,
  ticLoading,
  ticError,
  pixelSpectrum,
  pixelSpectrumLoading,
  pixelSpectrumError,
  requestedPixelIndex,
  spectrumView,
  resetZarrSharedState,
} from '@/services/zarr/zarrSharedState'
import { buildSpectrumChartData } from '@/features/vizworkbench/utils/spectrumChartData'
import { clampMzTolerance, ZARR_STORE } from '@/shared/config/defaults'
import { getConfig } from '@/shared/config'
import { useToast } from '@/shared/composables/useToast'
import { t } from '@/i18n'

// 转发导出：feature 内既有导入路径不变（SpectrumSection / useAnnotation /
// useRegionComparison / useResultMeta / VizWorkbench 等）；跨 feature 消费者
// （agent）应直接 import '@/services/zarr/zarrSharedState'
export {
  mzAxisRef,
  dataModeRef,
  metadataAttrsRef,
  polarityRef,
  meanChartData,
  meanSpectrumRef,
  spectrumLoading,
  spectrumError,
  ticMatrix,
  pixelSpectrum,
  pixelSpectrumLoading,
  pixelSpectrumError,
  requestedPixelIndex,
  spectrumView,
  setSpectrumView,
  getSharedZarrContext,
} from '@/services/zarr/zarrSharedState'

/**
 * Release all module-level state. Call on VizWorkbench unmount so that large
 * TypedArrays (mzAxis, meanChartData, ticMatrix, pixelSpectrum) and the
 * ZarrStore (chunk caches, in-flight requests) become GC-eligible instead
 * of persisting for the entire SPA lifetime.
 */
export function disposeZarrState(): void {
  tasks.dispose()
  initGeneration++ // 作废进行中的 init（若有），它会在下个检查点自行清理
  store?.dispose()
  setZarrStore(null)

  resetZarrSharedState()
}

// ---- Mean spectrum loading (continuous mode) ----

/**
 * Whether spectra are drawn as profile lines, which keep their zeros (see
 * buildSpectrumChartData). Shared by the mean spectrum and continuous pixel
 * spectra so both views filter the same way.
 */
export function isProfileSpectrum(): boolean {
  const attrs = metadataAttrsRef.value
  return !!attrs?.profile_spectrum && !attrs?.centroid_spectrum
}

/**
 * Load the mean spectrum from stats/mean_spectrum and derive non-zero chart data.
 * Only valid for continuous mode.
 */
export async function loadMeanSpectrum(): Promise<void> {
  const axis = mzAxisRef.value
  const requestStore = store
  if (!requestStore || !axis) return
  if (dataModeRef.value !== 'continuous') return

  spectrumLoading.value = true
  spectrumError.value = null

  try {
    const meanData = await requestStore.loadMeanSpectrum()
    // 等待期间可能离开页面或换了 run，旧结果不能写进新会话
    if (store !== requestStore) return
    if (!meanData) {
      spectrumLoading.value = false
      spectrumError.value = t('vizworkbench.spectrum.meanUnavailable')
      return
    }

    nMz.value = axis.length
    // Keep the raw intensity array for O(1) intensity lookup by m/z index
    // (annotation matching). meanChartData below is filtered for charting.
    meanSpectrumRef.value = meanData
    meanChartData.value = buildSpectrumChartData(axis, meanData, isProfileSpectrum())
    spectrumLoading.value = false
  } catch (e) {
    if (store !== requestStore) return
    console.error('[useZarrIonImage] loadMeanSpectrum failed:', e)
    spectrumLoading.value = false
    spectrumError.value = zarrErrorMessage(e) ?? (e instanceof Error ? e.message : String(e))
  }
}

// ---- Per-pixel spectrum loading (both modes) ----

/**
 * Load one pixel's spectrum (continuous: spectra group; processed: main data
 * group) and switch the spectrum panel to the pixel view.
 *
 * 加载期间保留上一条像素谱：谱图区只叠加更新遮罩、不卸载图表，缩放窗口得以保留。
 * 连续点击时只采用最后一次点击的结果，先发出、后返回的旧请求直接丢弃。
 */
export async function loadPixelSpectrum(pixelIndex: number): Promise<void> {
  const requestStore = store
  if (!requestStore) return
  if (
    requestedPixelIndex.value === pixelIndex &&
    pixelSpectrum.value?.pixelIndex === pixelIndex &&
    !pixelSpectrumLoading.value &&
    !pixelSpectrumError.value
  ) {
    spectrumView.value = 'pixel'
    return
  }
  const signal = tasks.start('pixel')
  const isCurrent = () => !signal.aborted && store === requestStore

  requestedPixelIndex.value = pixelIndex
  // 点击像素即切到像素谱；请求期间用户仍可切回平均谱，返回时不再强制切换
  spectrumView.value = 'pixel'
  pixelSpectrumLoading.value = true
  pixelSpectrumError.value = null

  try {
    const spectrum = await requestStore.getPixelSpectrum(pixelIndex, { signal })
    if (!isCurrent()) return
    if (!spectrum) {
      pixelSpectrum.value = null
      pixelSpectrumError.value = t('vizworkbench.spectrum.pixelEmpty')
      return
    }
    pixelSpectrum.value = spectrum
  } catch (e) {
    if (!isCurrent()) return
    console.error('[useZarrIonImage] loadPixelSpectrum failed:', e)
    // 旧谱已与当前选中的像素不对应：清空，交给错误态 + 重试
    pixelSpectrum.value = null
    pixelSpectrumError.value = zarrErrorMessage(e) ?? (e instanceof Error ? e.message : String(e))
  } finally {
    if (isCurrent()) pixelSpectrumLoading.value = false
  }
}

let tasks = new ZarrTasks()
/** init 代次：disposeZarrState() / 每次 init() 递增，用于作废进行中的旧 init。 */
let initGeneration = 0

// ---- Main composable ----

export function useZarrIonImage() {
  let owner = 0
  const ownsSession = () => owner !== 0 && owner === initGeneration

  // Continuous mode state
  const selectedMzIndex = ref(0)
  const mzTolerance = ref<number>(ZARR_STORE.defaultMzTolerance)
  const loadedIonImage = shallowRef<LoadedIonImage | null>(null)
  const ionMatrix = computed(() => loadedIonImage.value?.matrix ?? null)
  const ionMatrixMz = computed(() => loadedIonImage.value?.mz ?? null)
  const ionMatrixTolerance = computed(() => loadedIonImage.value?.tolerance ?? null)
  /** Acquired grid cells (1 = has a spectrum), from axes/coordinates. */
  const acquiredMask = shallowRef<Uint8Array | null>(null)
  const normalizationFactors = shallowRef<Float32Array | null>(null)
  const normalizationLoading = ref(false)
  const normalizationError = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const ready = ref(false)

  // Computed
  const ionCols = computed(() => ionDims.value?.width ?? 0)
  const ionRows = computed(() => ionDims.value?.height ?? 0)

  const dataMode = computed(() => dataModeRef.value)
  const isContinuous = computed(() => dataModeRef.value === 'continuous')
  const isProcessed = computed(() => dataModeRef.value === 'processed')
  /** The single image of this dataset: the selected ion image, or the TIC image of processed data. */
  const imageMatrix = computed(() => (isProcessed.value ? ticMatrix.value : ionMatrix.value))

  // Continuous runs discover TIC availability only on the first normalization request.
  const ticUnavailable = ref(false)
  const hasTic = computed(
    () => ready.value && (isContinuous.value ? !ticUnavailable.value : !!store?.hasTIC),
  )

  // selectedMz is DERIVED from selectedMzIndex + mzAxis — never written directly
  const selectedMz = computed(() => {
    const axis = mzAxisRef.value
    const idx = selectedMzIndex.value
    if (!axis || idx < 0 || idx >= axis.length) return 0
    return axis[idx]!
  })

  // ---- Continuous mode: load ion image for a given m/z index ----

  let toleranceTimer: ReturnType<typeof setTimeout> | undefined
  function cancelToleranceReload() {
    clearTimeout(toleranceTimer)
    toleranceTimer = undefined
  }

  // Both first paint and later selections publish the matrix and its label in one write.
  async function selectAndLoad(idx: number, options: ReadOptions) {
    cancelToleranceReload()
    selectedMzIndex.value = idx
    const image = await readIonImage(idx, mzTolerance.value, options)
    options.signal?.throwIfAborted()
    loadedIonImage.value = image
  }

  const loadForMzIndex = async (idx: number) => {
    if (
      !ownsSession() ||
      !ready.value ||
      !isContinuous.value ||
      !Number.isInteger(idx) ||
      mzAxisRef.value?.[idx] == null
    )
      return
    const signal = tasks.start('ion')
    loading.value = true
    error.value = null
    try {
      await selectAndLoad(idx, { signal })
    } catch (e) {
      if (signal.aborted) return
      error.value = zarrErrorMessage(e) ?? t('vizworkbench.ionImage.updateFailed')
      console.error('[useZarrIonImage] loadForMzIndex failed:', e)
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  // TIC factors are independent of m/z. Keep only the mapped raster for this page.
  let cachedTic: Float32Array | null = null
  const loadNormalization = async () => {
    if (!ownsSession() || !store || !isContinuous.value || !hasTic.value) return
    const signal = tasks.start('normalization')
    normalizationLoading.value = true
    normalizationError.value = null
    try {
      const factors = cachedTic ?? (await store.loadTIC({ signal }))
      if (signal.aborted) return
      cachedTic = factors
      normalizationFactors.value = factors
    } catch (e) {
      if (signal.aborted) return
      normalizationFactors.value = null
      if (e instanceof MissingTicError) ticUnavailable.value = true
      normalizationError.value =
        e instanceof MissingTicError
          ? t('vizworkbench.ionImage.noTic')
          : (zarrErrorMessage(e) ?? t('vizworkbench.ionImage.loadFailed'))
      console.error('[useZarrIonImage] loadNormalization failed:', e)
    } finally {
      if (!signal.aborted) normalizationLoading.value = false
    }
  }
  const clearNormalization = () => {
    if (ownsSession()) tasks.cancel('normalization')
    normalizationFactors.value = null
    normalizationError.value = null
    normalizationLoading.value = false
  }

  function setMzTolerance(value: number) {
    const tolerance = clampMzTolerance(value)
    if (tolerance === mzTolerance.value) return
    mzTolerance.value = tolerance
    if (!ownsSession() || !ready.value || !isContinuous.value) return
    // Cancel obsolete work immediately. Debounce only the replacement request.
    tasks.cancel('ion')
    loading.value = false
    cancelToleranceReload()
    toleranceTimer = setTimeout(() => loadForMzIndex(selectedMzIndex.value), 300)
  }

  // ---- TIC 图层（continuous 模式叠加在当前离子图上）----
  // 与 TIC 归一化共用 cachedTic / stats/tic，但不写 normalizationFactors：
  // 归一化一写就会把 m/z 图切成「除以 TIC」的显示，图层不该有这个副作用。

  /** TIC 的网格栅格（continuous 下点击按钮时按需加载）。 */
  const ticOverlayRaster = shallowRef<Float32Array | null>(null)
  const ticOverlayVisible = ref(false)
  const ticOverlayLoading = ref(false)
  const { showToast } = useToast()

  /**
   * 开/关 TIC 图层。首次开启按需读取 stats/tic（秒级）；缺失时 toast 提示
   * 并保持关闭，同时把 ticUnavailable 置位——归一化选项那边同步消失，
   * 两处对「这个数据集有没有 TIC」的答案保持一致。
   */
  const toggleTicOverlay = async () => {
    if (!ownsSession() || !isContinuous.value || ticOverlayLoading.value) return
    if (ticOverlayVisible.value) {
      ticOverlayVisible.value = false
      return
    }
    if (ticOverlayRaster.value) {
      ticOverlayVisible.value = true
      return
    }
    const requestStore = store
    if (!requestStore) return
    const signal = tasks.start('tic-overlay')
    ticOverlayLoading.value = true
    try {
      const raster = cachedTic ?? (await requestStore.loadTIC({ signal }))
      if (signal.aborted || store !== requestStore) return
      cachedTic = raster
      ticOverlayRaster.value = raster
      ticOverlayVisible.value = true
    } catch (e) {
      if (signal.aborted || store !== requestStore) return
      if (e instanceof MissingTicError) {
        ticUnavailable.value = true
        showToast(t('vizworkbench.ionImage.noTic'), 'info')
      } else {
        console.error('[useZarrIonImage] TIC overlay load failed:', e)
        showToast(zarrErrorMessage(e) ?? t('vizworkbench.ionImage.loadFailed'), 'error')
      }
    } finally {
      if (!signal.aborted) ticOverlayLoading.value = false
    }
  }

  // ---- Initialization ----

  const progressText = ref('')
  let run = ''

  const init = async (runId: string, retry = false) => {
    if (!runId) return
    if (!retry) {
      disposeZarrState()
      tasks = new ZarrTasks()
      owner = initGeneration
      run = runId
      selectedMzIndex.value = 0
      mzTolerance.value = ZARR_STORE.defaultMzTolerance
      ticUnavailable.value = false
      cancelToleranceReload()
      cachedTic = null
      ticOverlayVisible.value = false
      ticOverlayRaster.value = null
      clearNormalization()
      loadedIonImage.value = null
      acquiredMask.value = null
    }
    const gen = owner
    if (gen !== initGeneration) return
    const signal = tasks.start('initial')
    const config = zarrSettings(getConfig().zarr)
    let timedOut = false
    const active = () => gen === initGeneration && !signal.aborted
    const timer = setTimeout(() => {
      if (!active()) return
      timedOut = true
      tasks.cancel('initial')
    }, config.initialLoadTimeoutMs)
    const pendingProgress = new Map<string, string>()
    const options: ReadOptions = {
      priority: 'critical',
      signal,
      onProgress(path, done, total) {
        if (!active()) return
        const values = { done, total }
        const text = path.includes('coordinates')
          ? t('vizworkbench.ionImage.progress.coordinates', values)
          : path.includes('stats/tic')
            ? t('vizworkbench.ionImage.progress.tic', values)
            : path.includes('axes/mz')
              ? t('vizworkbench.ionImage.progress.axis', values)
              : t('vizworkbench.ionImage.progress.intensity', values)
        // Parallel branches finish independently. Keep showing the branch
        // that is still outstanding when a faster one reaches 100%.
        if (done < total) pendingProgress.set(path, text)
        else pendingProgress.delete(path)
        progressText.value =
          done < total
            ? text
            : (pendingProgress.values().next().value ?? t('vizworkbench.ionImage.loadingResult'))
      },
      onRetry(_path, attempt) {
        if (active())
          progressText.value = t('vizworkbench.ionImage.progress.retry', {
            attempt,
            max: config.maxRetries,
          })
      },
    }
    loading.value = true
    error.value = null
    ready.value = false
    ticError.value = null
    progressText.value = t('vizworkbench.ionImage.loadingResult')
    try {
      let s = store
      if (!s) {
        const url = await getZarrUrl(runId, signal)
        signal.throwIfAborted()
        s = new ZarrStore(url, config)
        setZarrStore(s)
        setZarrSource({ runId, url })
      }
      await s.init(options, true)
      signal.throwIfAborted()
      dataModeRef.value = s.dataMode
      rowAxisRef.value = s.rowAxis
      const [height, width] = s.spatialShape
      ionDims.value = { height, width }
      if (s.dataMode === 'continuous') {
        const axis = await s.loadMzAxis(options)
        signal.throwIfAborted()
        if (!axis?.length) throw new Error('Missing shared m/z axis')
        mzAxisRef.value = axis
        progressText.value = t('vizworkbench.ionImage.loading')
        await selectAndLoad(Math.floor(axis.length / 2), options)
        signal.throwIfAborted()
      } else {
        ticLoading.value = true
        progressText.value = t('vizworkbench.ionImage.loadingTic')
        const matrix = await s.loadTIC(options)
        signal.throwIfAborted()
        ticMatrix.value = matrix
      }
      ready.value = true
      // Auxiliary data never gates the image. Its own failure cannot undo it.
      void s
        .loadAcquiredRaster()
        .then((mask) => {
          if (active()) acquiredMask.value = mask
        })
        .catch(() => {})
      void s
        .loadMetadata()
        .then((attrs) => {
          if (!active()) return
          metadataAttrsRef.value = attrs
          if (meanSpectrumRef.value && mzAxisRef.value) {
            meanChartData.value = buildSpectrumChartData(
              mzAxisRef.value,
              meanSpectrumRef.value,
              isProfileSpectrum(),
            )
          }
        })
        .catch(() => {})
      if (s.dataMode === 'continuous') void loadMeanSpectrum()
    } catch (e) {
      if (gen !== initGeneration || (signal.aborted && !timedOut)) return
      tasks.cancel('initial')
      error.value = timedOut
        ? t('vizworkbench.ionImage.timeout')
        : e instanceof ZarrIncompatibleError
          ? t('vizworkbench.ionImage.incompatibleFormat')
          : e instanceof MissingTicError
            ? t('vizworkbench.ionImage.noTic')
            : (zarrErrorMessage(e) ?? t('vizworkbench.ionImage.loadFailed'))
      if (dataModeRef.value === 'processed') ticError.value = error.value
      console.error('[useZarrIonImage] init failed:', e)
    } finally {
      clearTimeout(timer)
      if (gen === initGeneration) {
        loading.value = false
        ticLoading.value = false
        progressText.value = ''
      }
    }
  }

  const retryImage = () => {
    if (loading.value) return
    if (ready.value) return loadForMzIndex(selectedMzIndex.value)
    return init(run, true)
  }
  onBeforeUnmount(() => {
    if (ownsSession()) disposeZarrState()
    cancelToleranceReload()
    cachedTic = null
    ticOverlayVisible.value = false
    ticOverlayRaster.value = null
    normalizationFactors.value = null
    loadedIonImage.value = null
    acquiredMask.value = null
  })

  return reactive({
    // Common
    selectedMzIndex,
    selectedMz,
    mzTolerance,
    setMzTolerance,
    loadedIonImage,
    ionMatrix,
    ionMatrixMz,
    ionMatrixTolerance,
    imageMatrix,
    acquiredMask,
    ionCols,
    ionRows,
    dataMode,
    isContinuous,
    isProcessed,
    loading,
    error,
    ready,
    init,
    retryImage,
    progressText,

    // Continuous mode
    /** Load the ion image of an m/z axis index; selectedMzIndex moves at once. */
    selectMzIndex: loadForMzIndex,
    loadNormalization,
    clearNormalization,
    normalizationFactors,
    normalizationLoading,
    normalizationError,
    hasTic,

    // TIC 图层（continuous 模式）
    ticOverlayRaster,
    ticOverlayVisible,
    ticOverlayLoading,
    toggleTicOverlay,
  })
}

/** The dataset session of the result page: the selected image and its loading state. */
export type ZarrSession = ReturnType<typeof useZarrIonImage>
