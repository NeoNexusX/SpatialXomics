import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'
import type { UmapData, UmapEmbedding } from '@/services/clustering/types/clustering'
import { useToast } from '@/shared/composables/useToast'
import { useOverlayData } from '../useOverlayData'

const mocks = vi.hoisted(() => ({
  loadUmap: vi.fn(),
  createClustering: vi.fn(),
  computeKmeans: vi.fn(),
}))

vi.mock('@/services/zarr/api/zarrAccessApi', () => ({
  getZarrUrl: async () => 'https://cdn.test/run.zarr/',
}))
vi.mock('@/shared/config/runtimeConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/config/runtimeConfig')>()),
  getConfig: () => ({ zarr: { umapTimeoutMs: 48_000 } }),
}))
vi.mock('@/services/clustering/umapData', () => ({ loadUmap: mocks.loadUmap }))
vi.mock('@/services/clustering/api/clusteringApi', () => ({
  createClustering: mocks.createClustering,
}))
vi.mock('@/features/vizworkbench/utils/kmeans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/vizworkbench/utils/kmeans')>()),
  disposeKmeans: vi.fn(),
  computeKmeansFromUmap: mocks.computeKmeans,
}))

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))
enableAutoUnmount(afterEach)

beforeEach(() => {
  mocks.loadUmap.mockReset()
  mocks.createClustering.mockReset()
  mocks.computeKmeans.mockReset()
})

/** A 1 × `width` UMAP in which every pixel is embedded. */
function umap(width: number): UmapData {
  return {
    width,
    height: 1,
    rgb: new Uint8Array(width * 3),
    occupancy: new Uint8Array(width).fill(1),
    embedding: {
      coordinates: Uint32Array.from({ length: width * 2 }, (_, i) => (i % 2 ? 0 : i / 2)),
      scaledEmbedding: new Float32Array(width * 3),
      count: width,
    },
  }
}

function mountOverlay(width: number) {
  let api!: ReturnType<typeof useOverlayData>
  const page = mount(
    defineComponent({
      setup() {
        api = useOverlayData('run-a', ref(1), ref(width))
        return () => null
      },
    }),
  )
  return { api, page }
}

/** The page with its UMAP loaded, ready for KMeans. */
async function mountReady(width: number) {
  mocks.loadUmap.mockResolvedValueOnce(umap(width))
  const mounted = mountOverlay(width)
  expect(await mounted.api.probeExisting()).toBe(true)
  return mounted
}

function kmeansResult(labels: Int32Array) {
  return { rgb: new Uint8Array(labels.length * 3), labels }
}

const lastToast = () => {
  const { toasts } = useToast()
  return toasts.value[toasts.value.length - 1]
}

describe('useOverlayData UMAP', () => {
  it('cancels a pending read on unmount and ignores its result', async () => {
    let finish!: (data: UmapData) => void
    mocks.loadUmap.mockReturnValueOnce(new Promise<UmapData>((resolve) => (finish = resolve)))
    const { api, page } = mountOverlay(2)
    const pending = api.retryClustering()
    await vi.waitFor(() => expect(mocks.loadUmap).toHaveBeenCalled())
    const { signal, config } = mocks.loadUmap.mock.calls[0]![1]
    expect(config).toMatchObject({ umapTimeoutMs: 48_000 })

    page.unmount()
    expect(signal.aborted).toBe(true)
    finish(umap(2))
    expect(await pending).toBe(false)
    expect(api.clusteringReady).toBe(false)
    expect(api.umap).toBeNull()
  })

  it('stops computing and shows the error when a finished task has no readable data', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.createClustering.mockResolvedValueOnce({ clustering_status: 'completed' })
    mocks.loadUmap.mockRejectedValueOnce(new Error('coordinates are corrupt'))
    const { api } = mountOverlay(2)
    await api.createClusteringTask()
    expect(api.clusteringComputing).toBe(false)
    expect(api.overlayError).toBe('coordinates are corrupt')
    vi.mocked(console.error).mockRestore()
  })
})

describe('useOverlayData local KMeans', () => {
  it('publishes only the latest set of regions and shares that result’s labels', async () => {
    const { api } = await mountReady(2)

    mocks.computeKmeans.mockResolvedValueOnce(kmeansResult(Int32Array.of(0, -1)))
    await api.runKmeans(2)
    const oldId = api.kmeansRegions[0]!.id
    expect(api.kmeansRegions[0]).toMatchObject({
      kind: 'kmeans',
      clusterId: 0,
      label: 'Cluster 0',
    })

    const updated = Int32Array.of(0, 1)
    mocks.computeKmeans.mockResolvedValueOnce(kmeansResult(updated))
    await api.runKmeans(2)
    const regions = api.kmeansRegions
    expect(regions).toHaveLength(2)
    expect(regions.map((region) => region.id)).not.toContain(oldId)
    expect(regions.every((region) => region.labels === updated)).toBe(true)
    expect(api.kmeans).toMatchObject({ k: 2, labels: updated })
    expect(api.shownOverlay).toBe('kmeans')
  })

  it('drops a result that finishes after the page unmounted', async () => {
    let finish!: (result: ReturnType<typeof kmeansResult>) => void
    mocks.computeKmeans.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const { api, page } = await mountReady(2)

    const running = api.runKmeans(2)
    page.unmount()
    finish(kmeansResult(Int32Array.of(0, 1)))
    await running
    expect(api.kmeans).toBeNull()
    expect(api.shownOverlay).toBeNull()
  })

  it('clusters only the points inside the chosen ROI and remembers that scope', async () => {
    const { api } = await mountReady(3)

    // A single point cannot be clustered, so the worker is never asked.
    await api.runKmeans(2, { mask: Uint8Array.of(1, 0, 0), label: 'ROI 1' })
    expect(mocks.computeKmeans).not.toHaveBeenCalled()
    expect(api.kmeans).toBeNull()
    expect(lastToast()).toMatchObject({
      type: 'warning',
      message: 'The selected ROI has fewer than 2 pixels to cluster',
    })

    const scope = { mask: Uint8Array.of(0, 1, 1), label: 'ROI 2' }
    mocks.computeKmeans.mockResolvedValueOnce(kmeansResult(Int32Array.of(-1, 0, 1)))
    await api.runKmeans(2, scope)
    const input = mocks.computeKmeans.mock.calls[0]![0] as UmapEmbedding
    expect(input.count).toBe(2)
    expect([...input.coordinates]).toEqual([1, 0, 2, 0])
    expect(api.kmeans?.scope).toBe(scope)
    expect(api.kmeans?.clusters.map((cluster) => cluster.count)).toEqual([1, 1])
  })

  it('paints only the selected clusters, black ones included', async () => {
    const { api } = await mountReady(2)
    mocks.computeKmeans.mockResolvedValueOnce({
      rgb: Uint8Array.of(0, 0, 0, 9, 8, 7),
      labels: Int32Array.of(0, 1),
    })
    await api.runKmeans(2)
    expect([...api.overlayData!]).toEqual([0, 0, 0, 255, 9, 8, 7, 255])

    api.toggleKmeansCluster(1)
    api.setOverlayAlpha('kmeans', 100)
    expect([...api.overlayData!]).toEqual([0, 0, 0, 100, 0, 0, 0, 0])
    api.toggleOverlay('umap')
    expect([...api.overlayData!]).toEqual([0, 0, 0, 255, 0, 0, 0, 255])
  })
})
