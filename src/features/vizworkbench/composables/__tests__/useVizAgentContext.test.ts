import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive } from 'vue'
import { mount } from '@vue/test-utils'
import {
  buildPageState,
  captureTurnPage,
  registerContextProviders,
  unregisterContextProviders,
} from '@/features/agent/bridge/analysisContext'
import { pageActions } from '@/features/agent/bridge/pageActions'
import {
  metadataAttrsRef,
  mzAxisRef,
  pixelSpectrum,
  resetZarrSharedState,
  spectrumView,
} from '@/services/zarr/zarrSharedState'
import { useToast } from '@/shared/composables/useToast'
import type { MetadataAttrs, PixelSpectrum } from '@/services/zarr/types/zarr'
import {
  useVizAgentContext,
  vizContextProviders,
  type VizContextSources,
} from '../useVizAgentContext'

afterEach(() => {
  unregisterContextProviders()
  resetZarrSharedState()
})

/** A loaded 2 × 1 continuous image with two saved ROIs (one imported, one selected). */
function sources(over: { [K in keyof VizContextSources]?: Record<string, unknown> } = {}) {
  const matrix = Float32Array.of(1, 2)
  const parts = {
    zarr: {
      loadedIonImage: { index: 1, mz: 445.05, tolerance: 0.01, matrix },
      isProcessed: false,
      selectedMz: 800,
      mzTolerance: 0.2,
      ionCols: 2,
      ionRows: 1,
      dataMode: 'continuous',
    },
    display: {
      matrix,
      colormap: 'inferno',
      intensityScale: 'linear',
      gamma: 1,
      displayMin: 0,
      displayMax: 2,
      globalMin: 0,
      globalMax: 2,
      imageInfo: { pixels: '2 × 1', nonZero: '100.0%', totalIon: '3.00e+0' },
    },
    meta: {
      datasetName: 'kidney',
      status: 'completed',
      acquisition: { polarity: 'negative' },
      sourceFile: null,
      methods: ['tic'],
      pixelSize: '10 × 10 µm',
    },
    multiIon: {
      enabled: true,
      overlayActive: true,
      channels: [
        {
          id: 1,
          mz: 500,
          color: { r: 1, g: 2, b: 3 },
          visible: true,
          opacity: 1,
          loading: false,
          error: null,
        },
      ],
    },
    roi: {
      confirmedROIs: [
        { id: 'roi-1', type: 'rectangle' },
        { id: 'roi-2', type: 'imported' },
      ],
      isRoiSelected: (id: string) => id === 'roi-2',
    },
    clustering: {
      kmeans: null,
      kmeansComputing: false,
      selectedKmeansIds: null,
      umap: null,
      clusteringReady: true,
      clusteringComputing: false,
      shownOverlay: null,
      overlayError: null,
    },
  }
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(parts)) {
    result[key] = reactive({ ...value, ...over[key as keyof VizContextSources] })
  }
  return result as unknown as VizContextSources
}

describe('vizContextProviders', () => {
  it('reports no ion before an image loads', () => {
    const providers = vizContextProviders(sources({ zarr: { loadedIonImage: null } }))
    expect(providers.selectedIon()).toBeNull()
  })

  it('describes the shown ion with its display, spectrum, channels and ROIs', () => {
    spectrumView.value = 'pixel'
    pixelSpectrum.value = { x: 1, y: 0 } as PixelSpectrum
    const ion = vizContextProviders(sources()).selectedIon()!
    expect(ion).toMatchObject({ mz: 445.05, tolerance: 0.01, width: 2, height: 1 })
    expect(ion.view).toMatchObject({
      dataMode: 'continuous',
      display: { colormap: 'inferno', displayMax: 2 },
      spectrum: { view: 'pixel', selectedPixel: { x: 1, y: 0 } },
      channels: {
        enabled: true,
        overlayActive: true,
        list: [{ id: 1, mz: 500, color: [1, 2, 3], opacity: 1 }],
      },
      roi: { confirmed: 2, selected: 1 },
      masks: { imported: 1 },
    })
  })

  it('uses the displayed TIC-normalized raster and the last successful window during a new selection', () => {
    const matrix = Float32Array.of(0.25, 0.5)
    const ion = vizContextProviders(
      sources({ display: { matrix, intensityScale: 'tic' } }),
    ).selectedIon()!
    expect(ion.matrix).toBe(matrix)
    expect(ion.view).toMatchObject({
      mz: 445.05,
      tolerance: 0.01,
      display: { intensityScale: 'tic' },
    })
  })

  it('reports the TIC image of processed data without an m/z', () => {
    const ion = vizContextProviders(
      sources({ zarr: { isProcessed: true, dataMode: 'processed' } }),
    ).selectedIon()!
    expect(ion).toMatchObject({ mz: 0, tolerance: 0 })
    expect(ion.view).toMatchObject({ mz: 0, tolerance: 0, dataMode: 'processed' })
  })

  it('reports no KMeans before a run and lists every cluster while all are selected', () => {
    expect(vizContextProviders(sources()).kmeans()).toBeNull()

    const kmeans = {
      k: 2,
      grid: { runPublicId: 'run-a', shape: [1, 2] },
      labels: Int32Array.of(0, 1),
      rgb: Uint8Array.of(1, 1, 1, 2, 2, 2),
      clusters: [
        { id: 0, color: { r: 1, g: 1, b: 1 }, count: 4 },
        { id: 1, color: { r: 2, g: 2, b: 2 }, count: 6 },
      ],
    }
    const all = vizContextProviders(sources({ clustering: { kmeans, shownOverlay: 'kmeans' } }))
    expect(all.kmeans()).toMatchObject({
      k: 2,
      clusters: [
        { id: 0, color: [1, 1, 1], count: 4 },
        { id: 1, color: [2, 2, 2], count: 6 },
      ],
      selectedIds: [0, 1],
      visible: true,
      raster: { width: 2, height: 1, rgb: kmeans.rgb, labels: kmeans.labels },
    })

    const picked = vizContextProviders(
      sources({ clustering: { kmeans, selectedKmeansIds: new Set([1]) } }),
    )
    expect(picked.kmeans()?.selectedIds).toEqual([1])
  })

  it('reports the dataset panel and leaves out statistics that are not there yet', () => {
    metadataAttrsRef.value = { name: 'kidney' } as MetadataAttrs
    const info = vizContextProviders(
      sources({
        display: { imageInfo: { pixels: '--', nonZero: '--', totalIon: '--' } },
        meta: { pixelSize: '' },
      }),
    ).datasetInfo()
    expect(info).toMatchObject({
      attrs: { name: 'kidney' },
      acquisition: { polarity: 'negative' },
      methods: ['tic'],
      imageInfo: {
        pixels: null,
        pixelSize: null,
        displayedImage: { nonZero: null, intensitySum: null },
      },
    })

    const unnamed = sources({ meta: { datasetName: '', sourceFile: null } })
    expect(vizContextProviders(unnamed).datasetInfo()).toBeNull()
  })

  it('scopes imageInfo statistics to the displayed ion image, not to the dataset', () => {
    metadataAttrsRef.value = { name: 'kidney' } as MetadataAttrs
    expect(vizContextProviders(sources()).datasetInfo()?.imageInfo).toEqual({
      pixels: '2 × 1',
      pixelSize: '10 × 10 µm',
      displayedImage: { nonZero: '100.0%', intensitySum: '3.00e+0' },
    })
  })

  it('reports the page header', () => {
    expect(vizContextProviders(sources()).pageHeader()).toEqual({
      datasetName: 'kidney',
      status: 'completed',
    })
  })
})

describe('useVizAgentContext', () => {
  it('registers the page providers and removes only those on unmount', () => {
    registerContextProviders({ annotations: () => ({ count: 0, rows: () => [] }) })
    const page = mount(
      defineComponent({
        setup() {
          useVizAgentContext(sources())
          return () => null
        },
      }),
    )
    expect(buildPageState().selectedIon?.mz).toBe(445.05)
    expect(pageActions()?.jumpToMz).toBeTypeOf('function')

    page.unmount()
    expect(buildPageState().selectedIon).toBeUndefined()
    expect(captureTurnPage(undefined).annotations).not.toBeNull()
    expect(pageActions()).toBeNull()
  })

  it('jumps to the nearest peak and warns when it is outside the tolerance', async () => {
    mzAxisRef.value = Float64Array.of(700, 760.5851, 800)
    const selectMzIndex = vi.fn(async () => {})
    const { toasts } = useToast()
    const page = mount(
      defineComponent({
        setup() {
          useVizAgentContext(sources({ zarr: { selectMzIndex } as never }))
          return () => null
        },
      }),
    )
    const actions = pageActions()!

    await expect(actions.jumpToMz(760.5851)).resolves.toBe(760.5851)
    expect(selectMzIndex).toHaveBeenCalledWith(1)
    expect(toasts.value).toHaveLength(0)

    // 765 离 760.5851 有 4.4，超出 0.2 的容差：仍然切过去，但提示实际落点
    await expect(actions.jumpToMz(765)).resolves.toBe(760.5851)
    expect(selectMzIndex).toHaveBeenLastCalledWith(1)
    expect(toasts.value).toHaveLength(1)
    expect(toasts.value[0]?.type).toBe('warning')

    // 轴没加载：抛错而不是静默
    mzAxisRef.value = null
    await expect(actions.jumpToMz(760)).rejects.toThrow('not loaded')
    page.unmount()
  })
})
