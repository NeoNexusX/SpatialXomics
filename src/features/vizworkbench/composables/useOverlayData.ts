import { computed, onBeforeUnmount, reactive, ref, shallowRef, type Ref } from 'vue'
import { useTimeoutFn } from '@vueuse/core'
import { getZarrUrl } from '@/services/zarr/api/zarrAccessApi'
import { currentZarrUrl } from '@/services/zarr/zarrSharedState'
import { createClustering } from '@/services/clustering/api/clusteringApi'
import { loadUmap } from '@/services/clustering/umapData'
import type { ClusteringTaskResponse, UmapData } from '@/services/clustering/types/clustering'
import {
  computeKmeansFromUmap,
  embeddingWithin,
  disposeKmeans,
  type KmeansResult,
} from '@/features/vizworkbench/utils/kmeans'
import {
  clusterMask,
  overlayCanvas,
  overlayPixels,
} from '@/features/vizworkbench/utils/overlayRaster'
import type { KmeansRegion, RegionGrid } from '@/features/vizworkbench/utils/region'
import { kmeansColor, rgbCss, type RGB } from '@/features/vizworkbench/utils/regionPalette'
import { toggleSelected, type Selection } from '@/features/vizworkbench/utils/selection'
import { zarrErrorMessage } from '@/features/vizworkbench/utils/zarrErrorMessage'
import { useToast } from '@/shared/composables/useToast'
import { getConfig } from '@/shared/config/runtimeConfig'
import { zarrSettings } from '@/shared/config/zarr'
import { downloadCanvas } from '@/shared/utils/download'
import { extractBackendError } from '@/shared/api/httpClient'
import { errorText } from '@/shared/utils/errorText'
import { t } from '@/i18n'

export type OverlayKind = 'umap' | 'kmeans'

interface KmeansCluster {
  id: number
  color: RGB
  /** Number of pixels in this cluster. */
  count: number
}

/** Restricts a KMeans run to the pixels set in `mask` (row-major, ion-image grid). */
export interface KmeansScope {
  mask: Uint8Array
  label: string
}

/** A published local KMeans result. */
interface KmeansRun extends KmeansResult {
  /** Region ids include it, so a new result never matches an old selection. */
  run: number
  k: number
  /** The region the result was restricted to (null = every tissue pixel). */
  scope: KmeansScope | null
  grid: RegionGrid
  clusters: KmeansCluster[]
}

const POLL_INTERVAL_MS = 5000
/** The grids are small (e.g. 93 × 227), so exported images are scaled up. */
const EXPORT_SCALE = 4

/**
 * The clusters of a label image (-1 = background). Colors come from the shared
 * region palette the worker renders with, so chips, overlay and comparison match.
 */
function listClusters(labels: Int32Array): KmeansCluster[] {
  const counts = new Map<number, number>()
  for (const id of labels) if (id >= 0) counts.set(id, (counts.get(id) ?? 0) + 1)
  return [...counts]
    .sort(([a], [b]) => a - b)
    .map(([id, count]) => ({ id, color: kmeansColor(id), count }))
}

/**
 * UMAP / KMeans overlays.
 *
 * The backend task writes the UMAP into the run's own zarr; KMeans runs locally
 * on that embedding (see utils/kmeans.ts). Nothing is probed or created until
 * the user enables clustering. The task POST is an idempotent get-or-create and
 * doubles as the status check: a processing task is polled until it completes
 * (load the zarr) or fails. The data is ready only once the zarr has loaded.
 */
export function useOverlayData(runId: string, ionRows: Ref<number>, ionCols: Ref<number>) {
  const { showToast } = useToast()
  const lifetime = new AbortController()
  const { signal } = lifetime

  // ---- UMAP data ----

  const umap = shallowRef<UmapData | null>(null)
  const clusteringReady = computed(() => umap.value !== null)
  const overlayLoading = ref(false)
  const loadError = ref<string | null>(null)
  let loading: Promise<boolean> | null = null

  /**
   * Read the UMAP from the zarr once; never POSTs. `silent` is for probing, where
   * a missing result is the normal case. Returns whether the data is available.
   */
  function loadClusteringData(silent = false): Promise<boolean> {
    if (umap.value) return Promise.resolve(true)
    return (loading ??= readUmap(silent).finally(() => (loading = null)))
  }

  async function readUmap(silent: boolean): Promise<boolean> {
    overlayLoading.value = true
    if (!silent) loadError.value = null
    try {
      const url = currentZarrUrl(runId) ?? (await getZarrUrl(runId, signal))
      const data = await loadUmap(url, { signal, config: zarrSettings(getConfig().zarr) })
      if (signal.aborted) return false
      umap.value = data
      return true
    } catch (e) {
      if (signal.aborted) return false
      if (silent) {
        console.warn('[useOverlayData] no UMAP result yet:', e)
      } else {
        console.error('[useOverlayData] failed to load clustering data:', e)
        loadError.value = zarrErrorMessage(e) ?? errorText(e)
      }
      return false
    } finally {
      overlayLoading.value = false
    }
  }

  function probeExisting() {
    return loadClusteringData(true)
  }

  function retryClustering() {
    loadError.value = null
    return loadClusteringData()
  }

  // ---- Backend task ----

  const clusteringCreating = ref(false)
  const clusteringRefreshing = ref(false)
  /** The task exists but has not finished; its status is polled meanwhile. */
  const clusteringComputing = ref(false)
  const poll = useTimeoutFn(pollStatus, POLL_INTERVAL_MS, { immediate: false })

  async function pollStatus(): Promise<void> {
    try {
      const task = await createClustering(runId, signal)
      // A manual refresh may have settled the task meanwhile.
      if (clusteringComputing.value) await applyTaskStatus(task)
    } catch (e) {
      if (signal.aborted) return
      console.warn('[useOverlayData] clustering status poll failed:', e)
      if (clusteringComputing.value) poll.start()
    }
  }

  /** Polling must end on failure: another POST would start the failed task again. */
  async function applyTaskStatus(task: ClusteringTaskResponse) {
    const status = (task.clustering_status || '').toLowerCase()
    const completed = status === 'completed'
    const failed = !completed && (status.includes('fail') || !!task.error_message)
    clusteringComputing.value = !completed && !failed
    if (clusteringComputing.value) {
      poll.start()
      return
    }
    poll.stop()
    if (completed) {
      if (await loadClusteringData()) showToast(t('vizworkbench.overlay.ready'), 'success')
      return
    }
    // 后端 error_message 的内容和长度不可控，只进控制台
    console.error('[useOverlayData] clustering task failed:', task.error_message || status)
    loadError.value = t('vizworkbench.overlay.taskFailed')
  }

  async function requestTask(busy: Ref<boolean>, computingText: string, failedText: string) {
    if (busy.value) return
    busy.value = true
    try {
      await applyTaskStatus(await createClustering(runId, signal))
      if (clusteringComputing.value) showToast(computingText, 'info')
    } catch (e) {
      if (!signal.aborted) showToast(extractBackendError(e, failedText), 'error')
    } finally {
      busy.value = false
    }
  }

  function createClusteringTask() {
    return requestTask(
      clusteringCreating,
      t('vizworkbench.overlay.taskStarted'),
      t('vizworkbench.overlay.createFailed'),
    )
  }

  function refreshClusteringStatus() {
    return requestTask(
      clusteringRefreshing,
      t('vizworkbench.overlay.stillComputing'),
      t('vizworkbench.overlay.refreshFailed'),
    )
  }

  // ---- Local KMeans ----

  /** The current result; null until the user runs one. */
  const kmeans = shallowRef<KmeansRun | null>(null)
  const kmeansComputing = ref(false)
  /** Drives both the overlay and the mask export. */
  const selectedKmeansIds = shallowRef<Selection<number>>(null)
  let runs = 0

  const kmeansRegions = computed<KmeansRegion[]>(() => {
    const result = kmeans.value
    if (!result) return []
    const { run, grid, labels } = result
    return result.clusters.map(({ id, color }) => ({
      id: `kmeans:${run}:${id}`,
      kind: 'kmeans',
      clusterId: id,
      label: t('vizworkbench.kmeans.cluster', { id }),
      color: rgbCss(color),
      grid,
      labels,
    }))
  })

  /**
   * Cluster the UMAP embedding into `k` clusters and show the result. The seed is
   * fixed, so the same k and scope always give the same clusters.
   */
  async function runKmeans(k: number, scope: KmeansScope | null = null) {
    const data = umap.value
    if (!data || kmeansComputing.value) return
    const { width, height, embedding } = data
    kmeansComputing.value = true
    try {
      if (scope && scope.mask.length !== width * height)
        throw new Error('[useOverlayData] the ROI grid does not match the UMAP grid')
      const input = scope ? embeddingWithin(embedding, scope.mask, width) : embedding
      if (scope && input.count < 2) {
        showToast(t('vizworkbench.overlay.kmeansScopeTooSmall'), 'warning')
        return
      }
      const result = await computeKmeansFromUmap(input, height, width, k)
      if (signal.aborted) return
      kmeans.value = {
        ...result,
        run: ++runs,
        k,
        scope,
        grid: { runId, shape: [height, width] },
        clusters: listClusters(result.labels),
      }
      selectedKmeansIds.value = null
      shownOverlay.value = 'kmeans'
    } catch (e) {
      if (signal.aborted) return
      console.error('[useOverlayData] local kmeans failed:', e)
      loadError.value = errorText(e)
    } finally {
      kmeansComputing.value = false
    }
  }

  function toggleKmeansCluster(id: number) {
    const all = kmeans.value?.clusters.map((cluster) => cluster.id) ?? []
    selectedKmeansIds.value = toggleSelected(selectedKmeansIds.value, id, all)
  }

  function selectAllKmeansClusters() {
    selectedKmeansIds.value = null
  }

  function clearKmeansClusters() {
    selectedKmeansIds.value = new Set()
  }

  // ---- Overlay ----

  /** UMAP and KMeans are mutually exclusive on the image. */
  const shownOverlay = ref<OverlayKind | null>(null)
  /** Opacity per overlay as 0–255 alpha. */
  const overlayAlpha = reactive<Record<OverlayKind, number>>({ umap: 255, kmeans: 255 })

  const gridMismatch = computed(() => {
    const data = umap.value
    const rows = ionRows.value
    const cols = ionCols.value
    if (!shownOverlay.value || !data || !rows || !cols) return null
    if (data.height === rows && data.width === cols) return null
    return t('vizworkbench.overlay.sizeMismatch', {
      clusterSize: `${data.height}×${data.width}`,
      ionSize: `${rows}×${cols}`,
    })
  })
  const overlayError = computed(() => loadError.value ?? gridMismatch.value)

  /** Colors and foreground pixels of one overlay; null until it exists. */
  function overlaySource(kind: OverlayKind, clusters: Selection<number>) {
    if (kind === 'umap') return umap.value && { rgb: umap.value.rgb, mask: umap.value.occupancy }
    const result = kmeans.value
    return result && { rgb: result.rgb, mask: clusterMask(result.labels, clusters) }
  }

  /** RGBA layer on the ion-image grid. */
  const overlayData = computed(() => {
    const kind = shownOverlay.value
    if (!kind || !ionRows.value || !ionCols.value || gridMismatch.value) return null
    const source = overlaySource(kind, selectedKmeansIds.value)
    return source && overlayPixels(source.rgb, source.mask, overlayAlpha[kind])
  })

  function toggleOverlay(kind: OverlayKind) {
    shownOverlay.value = shownOverlay.value === kind ? null : kind
  }

  function setOverlayAlpha(kind: OverlayKind, alpha: number) {
    overlayAlpha[kind] = alpha
  }

  /** Download one overlay as a PNG without the ion image; KMeans includes every cluster. */
  function exportOverlay(kind: OverlayKind) {
    const source = overlaySource(kind, null)
    if (!source || !umap.value) return
    const { width, height } = umap.value
    downloadCanvas(
      overlayCanvas(overlayPixels(source.rgb, source.mask), width, height, EXPORT_SCALE),
      kind === 'umap' ? 'umap_image.png' : `kmeans_k${kmeans.value!.k}.png`,
    )
  }

  onBeforeUnmount(() => {
    lifetime.abort()
    disposeKmeans()
  })

  return reactive({
    umap,
    clusteringReady,
    overlayLoading,
    overlayError,
    probeExisting,
    retryClustering,
    clusteringCreating,
    clusteringRefreshing,
    clusteringComputing,
    createClusteringTask,
    refreshClusteringStatus,
    kmeans,
    kmeansComputing,
    kmeansRegions,
    selectedKmeansIds,
    runKmeans,
    toggleKmeansCluster,
    selectAllKmeansClusters,
    clearKmeansClusters,
    shownOverlay,
    overlayAlpha,
    overlayData,
    toggleOverlay,
    setOverlayAlpha,
    exportOverlay,
  })
}

export type ClusteringState = ReturnType<typeof useOverlayData>
