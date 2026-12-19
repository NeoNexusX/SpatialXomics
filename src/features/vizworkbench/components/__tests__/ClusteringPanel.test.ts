import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive, ref } from 'vue'
import { i18n, loadCoreMessages, loadFeatureMessages } from '@/i18n'
import type { ClusteringState } from '@/features/vizworkbench/composables/useOverlayData'
import { useROI } from '@/features/vizworkbench/composables/useROI'
import ClusteringPanel from '../ClusteringPanel.vue'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))
enableAutoUnmount(afterEach)

/** The fields and actions the panel uses, with a ready task and no KMeans result yet. */
function clusteringState() {
  return reactive({
    umapVisible: false,
    kmeansVisible: false,
    overlayLoading: false,
    overlayError: null,
    clusteringCreating: false,
    clusteringComputing: false,
    clusteringReady: false,
    clusteringRefreshing: false,
    umapAlpha: 255,
    kmeansAlpha: 255,
    kmeansClusters: [],
    kmeansLabelsAvailable: false,
    kmeansK: null,
    kmeansScope: null,
    kmeansComputing: false,
    selectedKmeansIds: null,
    toggleOverlay: vi.fn(),
    retryClustering: vi.fn(),
    probeExisting: vi.fn(async () => false),
    createClusteringTask: vi.fn(),
    refreshClusteringStatus: vi.fn(),
    setOverlayAlpha: vi.fn(),
    runKmeans: vi.fn(),
    toggleKmeansCluster: vi.fn(),
    selectAllKmeansClusters: vi.fn(),
    clearKmeansClusters: vi.fn(),
    exportUmapPng: vi.fn(),
    exportKmeansPng: vi.fn(),
  }) as unknown as ClusteringState
}

/** Saved one-pixel ROIs on a 1 × `count` grid: 'ROI 1', 'ROI 2', ... */
function savedRois(count: number) {
  const state = useROI(ref(null), ref({ runId: '', shape: [1, Math.max(count, 1)] as const }))
  for (let x = 0; x < count; x++) {
    state.editor.stageShape({ type: 'rectangle', rect: { x0: x, y0: 0, x1: x, y1: 0 }, path: [] })
    state.editor.confirmShape()
    state.saveDraft()
  }
  return state
}

function mountPanel(clustering: ClusteringState, rois = savedRois(0).confirmedROIs) {
  return mount(ClusteringPanel, { props: { clustering, rois }, global: { plugins: [i18n] } })
}

describe('ClusteringPanel', () => {
  // 删减记录（2026-12-03 冗余清理）：
  // - ROI scope 选择/默认全部/删 ROI 回退 → useOverlayData.kmeans.test 覆盖同一编排
  // - scope 出现时机、透明度滑条 → 薄布线
  // 仅保留面板级独有行为：开后端任务前先过确认框。

  it('asks before starting the backend task and starts it only on confirmation', async () => {
    const clustering = clusteringState()
    const panel = mountPanel(clustering)
    const toggle = panel.get<HTMLInputElement>('input.toggle')

    await toggle.setValue(true)
    expect(document.body.textContent).toContain('Continue')
    expect(clustering.createClusteringTask).not.toHaveBeenCalled()

    const dialog = document.body.querySelector('.modal-action')!
    ;(dialog.querySelector('.btn-primary') as HTMLButtonElement).click()
    await nextTick()
    expect(clustering.createClusteringTask).toHaveBeenCalledOnce()
  })
})
