/**
 * The zarr session of the result page: opens the run's store, loads the selected ion image (or the
 * TIC image of processed data) and the spectra. The refs other modules read live in
 * services/zarr/zarrSharedState.
 */

import { computed, onBeforeUnmount, reactive, ref, shallowRef } from 'vue'
import { useTimeoutFn } from '@vueuse/core'
import { zarrErrorMessage } from '@/features/vizworkbench/utils/zarrErrorMessage'
import { getZarrUrl } from '@/services/zarr/api/zarrAccessApi'
import { readIonImage, type LoadedIonImage } from '@/services/zarr/ionRead'
import type { ReadOptions } from '@/services/zarr/zarrReader'
import {
  dataModeRef,
  ionDims,
  meanSpectrumRef,
  metadataAttrsRef,
  mzAxisRef,
  pixelSpectrum,
  pixelSpectrumError,
  pixelSpectrumLoading,
  requestedPixelIndex,
  resetZarrSharedState,
  setZarrSource,
  setZarrStore,
  spectrumError,
  spectrumLoading,
  spectrumView,
  store,
  ticMatrix,
} from '@/services/zarr/zarrSharedState'
import { MissingTicError, ZarrIncompatibleError, ZarrStore } from '@/services/zarr/zarrStore'
import { ZarrTasks } from '@/services/zarr/zarrTasks'
import { getConfig } from '@/shared/config'
import { clampMzTolerance, ZARR_STORE } from '@/shared/config/defaults'
import { zarrSettings } from '@/shared/config/zarr'
import { useToast } from '@/shared/composables/useToast'
import { errorText } from '@/shared/utils/errorText'
import { t } from '@/i18n'

/** The requests of the current session. A new object marks a new session. */
let tasks = new ZarrTasks()

/** End the session: cancel its reads and release the large arrays and the store's caches. */
export function disposeZarrState(): void {
  tasks.dispose()
  tasks = new ZarrTasks()
  store?.dispose()
  setZarrStore(null)
  resetZarrSharedState()
}

/** Load the mean spectrum of continuous data. */
export async function loadMeanSpectrum(): Promise<void> {
  const requestStore = store
  if (!requestStore || dataModeRef.value !== 'continuous') return
  spectrumLoading.value = true
  spectrumError.value = null
  try {
    const mean = await requestStore.loadMeanSpectrum()
    // 等待期间可能已离开页面，旧结果不能写进新会话
    if (store !== requestStore) return
    if (mean) meanSpectrumRef.value = mean
    else spectrumError.value = t('vizworkbench.spectrum.meanUnavailable')
  } catch (e) {
    if (store !== requestStore) return
    console.error('[useZarrIonImage] loadMeanSpectrum failed:', e)
    spectrumError.value = zarrErrorMessage(e) ?? errorText(e)
  } finally {
    if (store === requestStore) spectrumLoading.value = false
  }
}

/**
 * Load one pixel's spectrum and switch the spectrum panel to the pixel view.
 *
 * 加载期间保留上一条像素谱：谱图区只叠加更新遮罩、不卸载图表，缩放窗口得以保留。
 * 连续点击时只采用最后一次点击的结果。
 */
export async function loadPixelSpectrum(pixelIndex: number): Promise<void> {
  if (!store) return
  // 点击像素即切到像素谱；请求期间用户仍可切回平均谱，返回时不再强制切换
  spectrumView.value = 'pixel'
  if (pixelSpectrum.value?.pixelIndex === pixelIndex && !pixelSpectrumLoading.value) return

  const signal = tasks.start('pixel')
  requestedPixelIndex.value = pixelIndex
  pixelSpectrumLoading.value = true
  pixelSpectrumError.value = null
  try {
    const spectrum = await store.getPixelSpectrum(pixelIndex, { signal })
    if (signal.aborted) return
    pixelSpectrum.value = spectrum
    if (!spectrum) pixelSpectrumError.value = t('vizworkbench.spectrum.pixelEmpty')
  } catch (e) {
    if (signal.aborted) return
    console.error('[useZarrIonImage] loadPixelSpectrum failed:', e)
    // 旧谱已与当前选中的像素不对应：清空，交给错误态 + 重试
    pixelSpectrum.value = null
    pixelSpectrumError.value = zarrErrorMessage(e) ?? errorText(e)
  } finally {
    if (!signal.aborted) pixelSpectrumLoading.value = false
  }
}

export function useZarrIonImage() {
  /** The session this page opened; a page that is being replaced must not touch the next one. */
  let session: ZarrTasks | null = null
  const ownsSession = () => session === tasks

  const loading = ref(false)
  const error = ref<string | null>(null)
  const ready = ref(false)
  const progressText = ref('')

  const dataMode = computed(() => dataModeRef.value)
  const isContinuous = computed(() => dataModeRef.value === 'continuous')
  const isProcessed = computed(() => dataModeRef.value === 'processed')
  const ionCols = computed(() => ionDims.value?.width ?? 0)
  const ionRows = computed(() => ionDims.value?.height ?? 0)

  /** The user's choice; its image may still be loading. */
  const selectedMzIndex = ref(0)
  const selectedMz = computed(() => mzAxisRef.value?.[selectedMzIndex.value] ?? 0)
  const mzTolerance = ref<number>(ZARR_STORE.defaultMzTolerance)
  /** The last image that finished loading, with its own m/z and window. */
  const loadedIonImage = shallowRef<LoadedIonImage | null>(null)
  /** The single image of this dataset: the ion image, or the TIC image of processed data. */
  const imageMatrix = computed(() =>
    isProcessed.value ? ticMatrix.value : (loadedIonImage.value?.matrix ?? null),
  )
  /** Acquired grid cells (1 = has a spectrum), from axes/coordinates. */
  const acquiredMask = shallowRef<Uint8Array | null>(null)

  // ---- Selecting an ion image (continuous data) ----

  const { start: scheduleReload, stop: cancelReload } = useTimeoutFn(
    () => void selectMzIndex(selectedMzIndex.value),
    300,
    { immediate: false },
  )

  /** The image is published together with its m/z and window. */
  async function readSelected(idx: number, options: ReadOptions) {
    cancelReload()
    selectedMzIndex.value = idx
    const image = await readIonImage(idx, mzTolerance.value, options)
    options.signal?.throwIfAborted()
    loadedIonImage.value = image
  }

  /** Load the ion image of an m/z axis index; selectedMzIndex moves at once. */
  async function selectMzIndex(idx: number): Promise<void> {
    if (!ownsSession() || !ready.value || mzAxisRef.value?.[idx] === undefined) return
    const signal = tasks.start('ion')
    loading.value = true
    error.value = null
    try {
      await readSelected(idx, { signal })
    } catch (e) {
      if (signal.aborted) return
      error.value = zarrErrorMessage(e) ?? t('vizworkbench.ionImage.updateFailed')
      console.error('[useZarrIonImage] ion image failed:', e)
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  function setMzTolerance(value: number) {
    const tolerance = clampMzTolerance(value)
    if (tolerance === mzTolerance.value) return
    mzTolerance.value = tolerance
    if (!ownsSession() || !ready.value || !isContinuous.value) return
    // Cancel obsolete work immediately. Debounce only the replacement request.
    tasks.cancel('ion')
    loading.value = false
    scheduleReload()
  }

  // ---- TIC normalization (continuous data) ----

  const normalizationFactors = shallowRef<Float32Array | null>(null)
  const normalizationLoading = ref(false)
  const normalizationError = ref<string | null>(null)
  /** Whether a run has a TIC only shows on the first request for it. */
  const ticMissing = ref(false)
  const canNormalize = computed(() => ready.value && isContinuous.value && !ticMissing.value)
  /** The factors do not depend on m/z: read them once per page. */
  let cachedTic: Float32Array | null = null

  async function loadNormalization(): Promise<void> {
    if (!ownsSession() || !store || !canNormalize.value) return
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
      ticMissing.value = e instanceof MissingTicError
      normalizationError.value = ticMissing.value
        ? t('vizworkbench.ionImage.noTic')
        : (zarrErrorMessage(e) ?? t('vizworkbench.ionImage.loadFailed'))
      console.error('[useZarrIonImage] loadNormalization failed:', e)
    } finally {
      if (!signal.aborted) normalizationLoading.value = false
    }
  }

  function clearNormalization() {
    if (ownsSession()) tasks.cancel('normalization')
    normalizationFactors.value = null
    normalizationError.value = null
    normalizationLoading.value = false
  }

  // ---- Opening the run ----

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
   * 并保持关闭，同时把 ticMissing 置位——归一化选项那边同步消失，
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
        ticMissing.value = true
        showToast(t('vizworkbench.ionImage.noTic'), 'info')
      } else {
        console.error('[useZarrIonImage] TIC overlay load failed:', e)
        showToast(zarrErrorMessage(e) ?? t('vizworkbench.ionImage.loadFailed'), 'error')
      }
    } finally {
      if (!signal.aborted) ticOverlayLoading.value = false
    }
  }

  // ---- Opening the run ----

  let run = ''

  /** Reads of the first image. Its parallel branches finish independently. */
  function firstImageReads(signal: AbortSignal, maxRetries: number): ReadOptions {
    const pending = new Map<string, string>()
    return {
      priority: 'critical',
      signal,
      onProgress(path, done, total) {
        if (signal.aborted) return
        const values = { done, total }
        const text = path.includes('coordinates')
          ? t('vizworkbench.ionImage.progress.coordinates', values)
          : path.includes('stats/tic')
            ? t('vizworkbench.ionImage.progress.tic', values)
            : path.includes('axes/mz')
              ? t('vizworkbench.ionImage.progress.axis', values)
              : t('vizworkbench.ionImage.progress.intensity', values)
        // Keep showing a branch that is still outstanding when a faster one reaches 100%.
        if (done < total) pending.set(path, text)
        else pending.delete(path)
        progressText.value =
          done < total
            ? text
            : (pending.values().next().value ?? t('vizworkbench.ionImage.loadingResult'))
      },
      onRetry(_path, attempt) {
        if (signal.aborted) return
        progressText.value = t('vizworkbench.ionImage.progress.retry', { attempt, max: maxRetries })
      },
    }
  }

  /** Load the first image. A retry reuses the store if it was already open. */
  async function open(): Promise<void> {
    const signal = tasks.start('initial')
    const config = zarrSettings(getConfig().zarr)
    let timedOut = false
    const timer = setTimeout(() => {
      if (signal.aborted) return
      timedOut = true
      tasks.cancel('initial')
    }, config.initialLoadTimeoutMs)
    const options = firstImageReads(signal, config.maxRetries)
    loading.value = true
    error.value = null
    progressText.value = t('vizworkbench.ionImage.loadingResult')
    try {
      let current = store
      if (!current) {
        const url = await getZarrUrl(run, signal)
        signal.throwIfAborted()
        current = new ZarrStore(url, config)
        setZarrStore(current)
        setZarrSource({ runPublicId: run, url })
      }
      await current.init(options)
      signal.throwIfAborted()
      dataModeRef.value = current.dataMode
      const [height, width] = current.spatialShape
      ionDims.value = { height, width }
      if (current.dataMode === 'continuous') {
        const axis = await current.loadMzAxis(options)
        signal.throwIfAborted()
        if (!axis?.length) throw new Error('Missing shared m/z axis')
        mzAxisRef.value = axis
        progressText.value = t('vizworkbench.ionImage.loading')
        await readSelected(Math.floor(axis.length / 2), options)
      } else {
        progressText.value = t('vizworkbench.ionImage.loadingTic')
        const matrix = await current.loadTIC(options)
        signal.throwIfAborted()
        ticMatrix.value = matrix
      }
      ready.value = true
      loadAuxiliary(current, signal)
    } catch (e) {
      // Leaving the page aborts the load too, and has nothing to report.
      if (!ownsSession()) return
      tasks.cancel('initial')
      error.value = timedOut
        ? t('vizworkbench.ionImage.timeout')
        : e instanceof ZarrIncompatibleError
          ? t('vizworkbench.ionImage.incompatibleFormat')
          : e instanceof MissingTicError
            ? t('vizworkbench.ionImage.noTic')
            : (zarrErrorMessage(e) ?? t('vizworkbench.ionImage.loadFailed'))
      console.error('[useZarrIonImage] init failed:', e)
    } finally {
      clearTimeout(timer)
      loading.value = false
      progressText.value = ''
    }
  }

  /** Data that never gates the image, and whose failure cannot undo it. */
  function loadAuxiliary(current: ZarrStore, signal: AbortSignal) {
    current.loadAcquiredRaster().then(
      (mask) => {
        if (!signal.aborted) acquiredMask.value = mask
      },
      () => {},
    )
    current.loadMetadata().then(
      (attrs) => {
        if (!signal.aborted) metadataAttrsRef.value = attrs
      },
      () => {},
    )
    void loadMeanSpectrum()
  }

  /** Open the page's run as a new session. */
  async function init(runPublicId: string): Promise<void> {
    if (!runPublicId) return
    disposeZarrState()
    session = tasks
    run = runPublicId
    cachedTic = null
    ticOverlayVisible.value = false
    ticOverlayRaster.value = null
    await open()
  }

  async function retryImage(): Promise<void> {
    if (loading.value) return
    await (ready.value ? selectMzIndex(selectedMzIndex.value) : open())
  }

  onBeforeUnmount(() => {
    if (ownsSession()) disposeZarrState()
  })

  return reactive({
    init,
    retryImage,
    loading,
    error,
    ready,
    progressText,

    dataMode,
    isContinuous,
    isProcessed,
    ionCols,
    ionRows,
    imageMatrix,
    acquiredMask,

    selectedMzIndex,
    selectedMz,
    selectMzIndex,
    mzTolerance,
    setMzTolerance,
    loadedIonImage,

    canNormalize,
    loadNormalization,
    clearNormalization,
    normalizationFactors,
    normalizationLoading,
    normalizationError,

    // TIC 图层（continuous 模式）
    ticOverlayRaster,
    ticOverlayVisible,
    ticOverlayLoading,
    toggleTicOverlay,
  })
}

/** The dataset session of the result page: the selected image and its loading state. */
export type ZarrSession = ReturnType<typeof useZarrIonImage>
