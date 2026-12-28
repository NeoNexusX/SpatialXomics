/**
 * Compares two groups of regions (KMeans clusters and/or ROIs). The members of a group are combined
 * into one mask, only the spectra of the pixels inside the two masks are read, and every m/z gets
 * its mean intensity and detection rate per group.
 *
 * Continuous data is compared per position of the shared m/z axis, processed data per fixed-width
 * m/z bin. Results are dropped once a region behind them is gone (a deleted ROI, a re-run KMeans).
 */

import { computed, onScopeDispose, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { buildRegionMask, type Region, type RegionGrid } from '@/features/vizworkbench/utils/region'
import {
  categorize,
  compareGroups,
  positivePercentile,
  strongerMeans,
  type IonComparison,
  type IonStats,
} from '@/features/vizworkbench/utils/regionComparison'
import { zarrErrorMessage } from '@/features/vizworkbench/utils/zarrErrorMessage'
import type { DataMode } from '@/services/zarr/types/zarr'
import { meanSpectrumRef, store } from '@/services/zarr/zarrSharedState'
import { RegionStatsUnavailableError } from '@/services/zarr/zarrStore'
import { isAbortError } from '@/shared/utils/abortError'
import { t } from '@/i18n'

export type GroupSide = 'a' | 'b'

/** m/z bin width (Da) for processed data. */
const PROCESSED_BIN_WIDTH = 0.01

/** Estimated downloads above this size wait for the user to confirm. */
const CONFIRM_DOWNLOAD_BYTES = 2 * 1024 ** 3

export function useRegionComparison(deps: {
  regions: Readonly<Ref<Region[]>>
  grid: Readonly<Ref<RegionGrid>>
  dataMode: Readonly<Ref<DataMode | null>>
}) {
  /** Ids of the regions in each group. */
  const groups = reactive<Record<GroupSide, string[]>>({ a: [], b: [] })
  const thresholds = reactive({
    /** Lowest detection rate (%) an ion needs in at least one group. */
    minDetectionRate: 5,
    /** Percentile of the positive intensities an ion has to reach in at least one group. */
    noiseFloorPercentile: 5,
    /** Detection-rate ratio that counts as enriched. Only relabels results, never re-scans. */
    enrichmentRatio: 1.5,
  })

  const comparing = ref(false)
  const progress = ref(0)
  const error = ref<string | null>(null)
  /** Estimated download of the running comparison, once known. */
  const downloadBytes = ref<number | null>(null)
  /** Whether a large download waits for `confirmDownload`. */
  const awaitingConfirm = ref(false)

  const ions = shallowRef<IonStats[]>([])
  const results = computed<IonComparison[]>(() =>
    ions.value.map((ion) => ({ ...ion, category: categorize(ion, thresholds.enrichmentRatio) })),
  )
  /** Number of m/z values scanned, including those below the thresholds. */
  const scannedCount = ref(0)

  /** The members of both groups, in the order they were picked. */
  const members = computed(() => {
    const byId = new Map(deps.regions.value.map((region) => [region.id, region]))
    const resolve = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? [])
    return { a: resolve(groups.a), b: resolve(groups.b) }
  })

  const canCompare = computed(
    () =>
      !comparing.value &&
      members.value.a.length > 0 &&
      members.value.b.length > 0 &&
      !groups.a.some((id) => groups.b.includes(id)),
  )

  function toggleRegion(side: GroupSide, id: string) {
    const ids = groups[side]
    groups[side] = ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]
  }

  function setThreshold(name: keyof typeof thresholds, value: number) {
    thresholds[name] = value
  }

  /** Aborts the running comparison, including the requests it has queued. */
  let controller: AbortController | null = null
  /** Settles the pending `askToDownload`; a declined one is aborted through `controller`. */
  let continueDownload: (() => void) | null = null
  /** Ids of the regions behind the current results. */
  let comparedIds: string[] = []

  function askToDownload(): Promise<void> {
    awaitingConfirm.value = true
    return new Promise((resolve) => {
      continueDownload = () => {
        continueDownload = null
        awaitingConfirm.value = false
        resolve()
      }
    })
  }

  /** Stop the running comparison and drop the results. */
  function reset() {
    controller?.abort()
    continueDownload?.()
    comparing.value = false
    progress.value = 0
    downloadBytes.value = null
    error.value = null
    ions.value = []
    scannedCount.value = 0
    comparedIds = []
  }
  onScopeDispose(reset)

  watch(deps.regions, (regions) => {
    const exists = new Set(regions.map((region) => region.id))
    for (const side of ['a', 'b'] as const) {
      groups[side] = groups[side].filter((id) => exists.has(id))
    }
    if (comparedIds.some((id) => !exists.has(id))) reset()
  })

  async function compare() {
    if (!canCompare.value) return
    reset()
    if (!store) {
      error.value = t('vizworkbench.compare.dataNotLoaded')
      return
    }
    const maskA = buildRegionMask(members.value.a, deps.grid.value)
    const maskB = buildRegionMask(members.value.b, deps.grid.value)
    if (!maskA || !maskB) {
      error.value = t('vizworkbench.compare.maskBuildFailed')
      return
    }

    controller = new AbortController()
    const { signal } = controller
    comparing.value = true
    comparedIds = [...groups.a, ...groups.b]
    try {
      const data = await store.compareRegions([maskA, maskB], {
        binWidth: PROCESSED_BIN_WIDTH,
        signal,
        onProgress: (done, total) => {
          if (!signal.aborted) progress.value = Math.round((done / total) * 100)
        },
        confirm: ({ bytes }) => {
          downloadBytes.value = bytes
          if (bytes > CONFIRM_DOWNLOAD_BYTES) return askToDownload()
        },
      })
      if (signal.aborted) return

      if (data.pixelCount.includes(0)) {
        error.value = t('vizworkbench.compare.emptyRegion')
        return
      }
      if (!data.mz.length) {
        error.value = t('vizworkbench.compare.noBins')
        return
      }
      // Processed data has no mean spectrum of the whole image, so its floor comes from the groups.
      const intensities =
        deps.dataMode.value === 'processed' ? strongerMeans(data) : (meanSpectrumRef.value ?? [])
      ions.value = compareGroups(
        data,
        thresholds.minDetectionRate / 100,
        positivePercentile(intensities, thresholds.noiseFloorPercentile),
      )
      scannedCount.value = data.mz.length
    } catch (e) {
      if (signal.aborted || isAbortError(e)) return
      if (e instanceof RegionStatsUnavailableError) {
        error.value = t('vizworkbench.compare.needsPixelMajor')
        return
      }
      console.error('[useRegionComparison] compare failed:', e)
      error.value = zarrErrorMessage(e) ?? t('vizworkbench.compare.failed')
    } finally {
      if (!signal.aborted) comparing.value = false
    }
  }

  return reactive({
    groups,
    members,
    toggleRegion,
    thresholds,
    setThreshold,
    canCompare,
    compare,
    cancel: reset,
    comparing,
    progress,
    downloadBytes,
    awaitingConfirm,
    confirmDownload: () => continueDownload?.(),
    error,
    results,
    scannedCount,
  })
}

export type RegionComparison = ReturnType<typeof useRegionComparison>
