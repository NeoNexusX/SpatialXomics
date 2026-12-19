import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import {
  disposeZarrState,
  loadPixelSpectrum,
  meanSpectrumRef,
  pixelSpectrum,
  pixelSpectrumError,
  pixelSpectrumLoading,
  requestedPixelIndex,
  setSpectrumView,
  spectrumView,
  useZarrIonImage,
} from '../useZarrIonImage'
import { ZarrFetchError } from '@/services/zarr/zarrFetch'
import { mzAxisRef, store } from '@/services/zarr/zarrSharedState'
import { useIonImageDisplay } from '../useIonImageDisplay'
import { MissingTicError, ZarrIncompatibleError } from '@/services/zarr/zarrStore'
import type { PixelSpectrum } from '@/services/zarr/types/zarr'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'

const mocks = vi.hoisted(() => ({
  /** 挂起的像素谱请求，由测试决定返回顺序与结果 */
  pixelRequests: [] as {
    signal: AbortSignal
    index: number
    resolve: (spectrum: PixelSpectrum | null) => void
    reject: (error: Error) => void
  }[],
  stallInit: false,
  initError: null as Error | null,
  /** 设置后平均谱按它返回，测试用来挂起请求 */
  meanSpectrum: null as Promise<Float32Array> | null,
}))

vi.mock('@/services/zarr/api/zarrAccessApi', () => ({
  getZarrUrl: async () => 'https://cdn.test/run.zarr/',
}))

vi.mock('@/shared/config/runtimeConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/config/runtimeConfig')>()),
  getConfig: () => ({}),
}))

vi.mock('@/services/zarr/zarrStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/zarr/zarrStore')>()
  /** 只实现 useZarrIonImage 用到的接口：2×2 的 continuous 数据，3 个 m/z */
  class FakeStore {
    dataMode = 'continuous'
    rowAxis = 'ion'
    metadataAttrs = null
    spatialShape: [number, number] = [2, 2]
    hasTIC = false
    async init({ signal }: { signal: AbortSignal }) {
      if (mocks.stallInit)
        await new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason))
        })
      if (mocks.initError) throw mocks.initError
    }
    async loadMetadata() {
      return null
    }
    async loadMzAxis() {
      return new Float64Array([100, 200, 300])
    }
    async getSummedIonImageByMzIndices() {
      return new Float32Array(4)
    }
    async loadTIC() {
      return new Float32Array(4).fill(2)
    }
    async loadAcquiredRaster() {
      return new Uint8Array(4).fill(1)
    }
    async loadMeanSpectrum() {
      return mocks.meanSpectrum ?? new Float32Array([1, 0, 3])
    }
    getPixelSpectrum(index: number, { signal }: { signal: AbortSignal }) {
      return new Promise<PixelSpectrum | null>((resolve, reject) => {
        mocks.pixelRequests.push({ signal, index, resolve, reject })
      })
    }
    dispose() {}
  }
  return { ...actual, ZarrStore: FakeStore }
})

function spectrum(pixelIndex: number): PixelSpectrum {
  return {
    pixelIndex,
    x: pixelIndex + 1,
    y: 1,
    mz: new Float64Array([100, 200, 300]),
    intensity: new Float32Array([pixelIndex, 0, 1]),
  }
}

/** 在组件 setup 里建 composable（它注册了 onBeforeUnmount），并完成一次 init */
async function initSession() {
  let api!: ReturnType<typeof useZarrIonImage>
  mount(
    defineComponent({
      setup() {
        api = useZarrIonImage()
        return () => null
      },
    }),
  )
  await api.init('run-1')
  return api
}

describe('useZarrIonImage', () => {
  beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))

  beforeEach(() => {
    mocks.pixelRequests.length = 0
    mocks.stallInit = false
    mocks.initError = null
    mocks.meanSpectrum = null
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    disposeZarrState()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('uses the same clamped inclusive window for reading and labelling the displayed image', async () => {
    const api = await initSession()
    mzAxisRef.value = Float64Array.of(98, 99, 100, 101, 102)
    const read = vi.spyOn(store!, 'getSummedIonImageByMzIndices')
    api.setMzTolerance(2)
    await api.selectMzIndex(2)
    expect(read.mock.calls[0]![0]).toEqual([1, 2, 3])
    expect(api.loadedIonImage).toMatchObject({ index: 2, mz: 100, tolerance: 1 })
    expect(api.mzTolerance).toBe(1)
  })

  it('prevents an old tolerance timer or normalization reset from cancelling a new run', async () => {
    vi.useFakeTimers()
    const old = await initSession()
    old.setMzTolerance(0.25)
    const current = await initSession()
    const read = vi.spyOn(store!, 'getSummedIonImageByMzIndices')
    const pending = current.loadNormalization()
    old.clearNormalization()
    await pending
    await vi.advanceTimersByTimeAsync(300)
    expect(read).not.toHaveBeenCalled()
    expect(current.ionMatrixTolerance).toBe(0.0001)
    expect(current.normalizationFactors).toBeTruthy()
  })

  it('publishes the matrix, m/z and tolerance together only after a successful retry', async () => {
    vi.useFakeTimers()
    const api = await initSession()
    const initial = api.loadedIonImage
    expect(initial).toMatchObject({ index: 1, mz: 200, tolerance: 0.0001 })
    const read = vi
      .spyOn(store!, 'getSummedIonImageByMzIndices')
      .mockRejectedValueOnce(new Error('offline'))
    api.setMzTolerance(0.01)
    const pending = api.selectMzIndex(2)
    expect(api.selectedMz).toBe(300)
    expect(api.loadedIonImage).toBe(initial)
    await pending
    expect(api.error).toBeTruthy()
    expect(api.ionMatrix).toBe(initial!.matrix)
    expect(api.ionMatrixMz).toBe(200)
    expect(api.ionMatrixTolerance).toBe(0.0001)
    await api.retryImage()
    expect(api.error).toBeNull()
    expect(api.loadedIonImage).toMatchObject({ index: 2, mz: 300, tolerance: 0.01 })
    expect(api.ionMatrix).not.toBe(initial!.matrix)
    await vi.advanceTimersByTimeAsync(500)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('aborts an old selection as soon as the integration window changes and ignores late data', async () => {
    vi.useFakeTimers()
    const api = await initSession()
    let finish!: (values: Float32Array) => void
    const read = vi.spyOn(store!, 'getSummedIonImageByMzIndices').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const first = api.selectMzIndex(0)
    api.setMzTolerance(0.005)
    expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(true)
    api.setMzTolerance(0.01)
    await vi.advanceTimersByTimeAsync(300)
    const current = api.loadedIonImage
    expect(current).toMatchObject({ index: 0, mz: 100, tolerance: 0.01 })
    finish(new Float32Array(4).fill(999))
    await first
    expect(api.loadedIonImage).toBe(current)
    expect(read).toHaveBeenCalledTimes(2)
    expect(api.loading).toBe(false)
  })

  it('keeps the last usable scale on TIC failure, permits retry and reuses the mapped factors', async () => {
    const api = await initSession()
    const display = useIonImageDisplay(api)
    const read = vi.spyOn(store!, 'loadTIC').mockRejectedValueOnce(new Error('offline'))
    await display.setIntensityScale('log')
    await display.setIntensityScale('tic')
    expect(display.intensityScale).toBe('log')
    expect(display.matrix).toBe(api.imageMatrix)
    expect(api.normalizationError).toBeTruthy()
    expect(api.hasTic).toBe(true)
    await display.setIntensityScale('tic')
    expect(api.normalizationError).toBeNull()
    expect(display.intensityScale).toBe('tic')
    await display.setIntensityScale('linear')
    expect(display.matrix).toBe(api.imageMatrix)
    await display.setIntensityScale('tic')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('retains a missing TIC warning and ignores normalization after a scale change', async () => {
    const api = await initSession()
    const display = useIonImageDisplay(api)
    let finish!: (values: Float32Array) => void
    const read = vi
      .spyOn(store!, 'loadTIC')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      .mockRejectedValueOnce(new MissingTicError('missing', 'no TIC'))
    const pending = display.setIntensityScale('tic')
    await display.setIntensityScale('log')
    expect(read.mock.calls[0]![0]?.signal?.aborted).toBe(true)
    finish(new Float32Array(4))
    await pending
    expect(api.normalizationFactors).toBeNull()
    expect(api.normalizationLoading).toBe(false)
    await display.setIntensityScale('tic')
    expect(api.hasTic).toBe(false)
    expect(api.normalizationError).toBeTruthy()
    expect(display.intensityScale).toBe('log')
  })

  it('cancels a stalled first image at the page deadline and allows retry', async () => {
    vi.useFakeTimers()
    mocks.stallInit = true
    const pending = initSession()
    await vi.advanceTimersByTimeAsync(119_999)
    expect(console.error).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const api = await pending
    expect(api.ready).toBe(false)
    expect(api.loading).toBe(false)
    expect(api.error).toBeTruthy()
    mocks.stallInit = false
    await api.retryImage()
    expect(api.ready).toBe(true)
    expect(api.error).toBeNull()
  })

  it('aborts the previous pixel read on selection and the remaining read on disposal', async () => {
    await initSession()
    const first = loadPixelSpectrum(1)
    const second = loadPixelSpectrum(2)
    expect(mocks.pixelRequests[0]!.signal.aborted).toBe(true)
    expect(mocks.pixelRequests[1]!.signal.aborted).toBe(false)
    disposeZarrState()
    expect(mocks.pixelRequests[1]!.signal.aborted).toBe(true)
    for (const request of mocks.pixelRequests) request.resolve(spectrum(request.index))
    await Promise.all([first, second])
    expect(pixelSpectrum.value).toBeNull()
  })

  it('starts on the mean spectrum and cannot switch to pixel before a pixel is clicked', async () => {
    await initSession()
    expect(spectrumView.value).toBe('mean')
    setSpectrumView('pixel')
    expect(spectrumView.value).toBe('mean')
  })

  it('switches to the pixel view on click, then toggles freely', async () => {
    await initSession()
    const load = loadPixelSpectrum(3)
    expect(spectrumView.value).toBe('pixel')
    expect(requestedPixelIndex.value).toBe(3)

    mocks.pixelRequests[0]!.resolve(spectrum(3))
    await load
    expect(pixelSpectrum.value?.pixelIndex).toBe(3)

    setSpectrumView('mean')
    expect(spectrumView.value).toBe('mean')
    setSpectrumView('pixel')
    expect(spectrumView.value).toBe('pixel')
    expect(pixelSpectrum.value?.pixelIndex).toBe(3)
  })

  it('keeps the previous spectrum while the next pixel loads', async () => {
    await initSession()
    const first = loadPixelSpectrum(1)
    mocks.pixelRequests[0]!.resolve(spectrum(1))
    await first

    void loadPixelSpectrum(2)
    expect(pixelSpectrumLoading.value).toBe(true)
    expect(pixelSpectrum.value?.pixelIndex).toBe(1)
  })

  it('keeps the last click when responses arrive out of order', async () => {
    await initSession()
    const first = loadPixelSpectrum(1)
    const second = loadPixelSpectrum(2)

    mocks.pixelRequests[1]!.resolve(spectrum(2))
    await second
    expect(pixelSpectrum.value?.pixelIndex).toBe(2)
    expect(pixelSpectrumLoading.value).toBe(false)

    mocks.pixelRequests[0]!.resolve(spectrum(1))
    await first
    expect(pixelSpectrum.value?.pixelIndex).toBe(2)
    expect(pixelSpectrumLoading.value).toBe(false)
  })

  it.each([
    ['network', undefined, 'The data request failed. Check your connection and try again.'],
    ['timeout', undefined, 'The data request timed out. Please retry.'],
    ['incomplete', 200, 'The download was interrupted. Please retry.'],
    ['forbidden', 403, 'Access to this data was denied (HTTP 403).'],
    ['not_found', 404, 'A required data file was not found (HTTP 404).'],
    ['http', 503, 'The data server returned HTTP 503.'],
  ] as const)(
    'shows a localized %s message without the raw URL and supports retry',
    async (code, status, message) => {
      await initSession()
      const pending = loadPixelSpectrum(1)
      mocks.pixelRequests[0]!.reject(
        new ZarrFetchError(code, 'https://cdn.test/spectra/offsets/zarr.json', 1, status),
      )
      await pending
      expect(pixelSpectrumError.value).toBe(message)
      const retry = loadPixelSpectrum(1)
      mocks.pixelRequests[1]!.resolve(spectrum(1))
      await retry
      expect(pixelSpectrumError.value).toBeNull()
      expect(pixelSpectrum.value?.pixelIndex).toBe(1)
    },
  )

  it('clears the spectrum on failure and remembers the pixel for retry', async () => {
    await initSession()
    const first = loadPixelSpectrum(1)
    mocks.pixelRequests[0]!.resolve(spectrum(1))
    await first

    const failing = loadPixelSpectrum(4)
    mocks.pixelRequests[1]!.reject(new Error('chunk read failed'))
    await failing
    expect(pixelSpectrum.value).toBeNull()
    expect(pixelSpectrumError.value).toBe('chunk read failed')
    expect(requestedPixelIndex.value).toBe(4)
    expect(pixelSpectrumLoading.value).toBe(false)
  })

  it('drops a response that lands after the session was disposed', async () => {
    await initSession()
    const pending = loadPixelSpectrum(1)
    disposeZarrState()

    mocks.pixelRequests[0]!.resolve(spectrum(1))
    await pending
    expect(pixelSpectrum.value).toBeNull()
    expect(requestedPixelIndex.value).toBeNull()
    expect(spectrumView.value).toBe('mean')
  })

  it('keeps a mean spectrum of the previous run out of the new one', async () => {
    const api = await initSession()
    let finish!: (mean: Float32Array) => void
    mocks.meanSpectrum = new Promise((resolve) => (finish = resolve))
    await api.init('run-2')
    mocks.meanSpectrum = null
    await api.init('run-3')
    await vi.waitFor(() => expect(meanSpectrumRef.value).toEqual(new Float32Array([1, 0, 3])))
    const current = meanSpectrumRef.value

    finish(new Float32Array([9, 9, 9]))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(meanSpectrumRef.value).toBe(current)
  })

  it('reports an unsupported zarr layout with the localized incompatible-format message', async () => {
    mocks.initError = new ZarrIncompatibleError('no v1.1 data group')
    const api = await initSession()
    expect(api.error).toBe('Incompatible result data format: only Zarr v1.1 is supported')
  })
})
