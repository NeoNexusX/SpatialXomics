import { onUnmounted } from 'vue'
import {
  registerContextProviders,
  unregisterContextProviders,
  type AnalysisContextProviders,
} from '@/features/agent/bridge/analysisContext'
import { registerPageActions, type PageActions } from '@/features/agent/bridge/pageActions'
import type { File } from '@/features/datasets/types/dataset'
import {
  metadataAttrsRef,
  mzAxisRef,
  pixelSpectrum,
  spectrumView,
} from '@/services/zarr/zarrSharedState'
import { findClosestMzIndex } from '@/services/zarr/ionRead'
import { t } from '@/i18n'
import { useToast } from '@/shared/composables/useToast'
import type { ZarrSession } from './useZarrIonImage'
import type { IonImageDisplay } from './useIonImageDisplay'
import type { ResultMeta } from './useResultMeta'
import type { IonChannelState } from './useIonChannels'
import type { RoiState } from './useROI'
import type { ClusteringState } from './useOverlayData'
import type { RGB } from '../utils/regionPalette'

/** The page modules the assistant's page tools read. */
export interface VizContextSources {
  zarr: ZarrSession
  display: IonImageDisplay
  meta: ResultMeta
  multiIon: IonChannelState
  roi: RoiState
  clustering: ClusteringState
}

/** The provider keys this page owns; the annotation panel registers its own. */
const PAGE_KEYS = [
  'acquiredMask',
  'selectedIon',
  'kmeans',
  'umap',
  'datasetInfo',
  'pageHeader',
] as const

type PageProviders = Required<Pick<AnalysisContextProviders, (typeof PAGE_KEYS)[number]>>

/** 源文件记录里不给助手的字段：标识、上传和登记信息，信息面板也不显示 */
const HIDDEN_FILE_FIELDS: ReadonlySet<string> = new Set<keyof File>([
  'publicId',
  'imagePath',
  'sizeBytes',
  'isPublic',
  'submitTime',
  'submitter',
  'defaultRunPublicId',
  'status',
])

function visibleFileFields(file: File): Partial<File> {
  return Object.fromEntries(Object.entries(file).filter(([key]) => !HIDDEN_FILE_FIELDS.has(key)))
}

/** Placeholder of an image statistic that is not available yet. */
function present(value: string) {
  return value === '--' ? null : value
}

function rgbTuple({ r, g, b }: RGB): [number, number, number] {
  return [r, g, b]
}

/**
 * What the assistant sees of the result page. Every getter reads the state at
 * the moment a question is sent, so registering once is enough.
 */
export function vizContextProviders(sources: VizContextSources): PageProviders {
  const { zarr, display, meta, multiIon, roi, clustering } = sources
  return {
    acquiredMask: () => zarr.acquiredMask,
    selectedIon: () => {
      const image = zarr.isProcessed ? null : zarr.loadedIonImage
      if (!zarr.isProcessed && !image) return null
      // The displayed matrix includes TIC normalization when active. A pending
      // selection never supplies the label or window for the previous matrix.
      const matrix = display.matrix
      if (!matrix) return null
      const { mz, tolerance } = image ?? { mz: 0, tolerance: 0 }
      return {
        mz,
        tolerance,
        matrix,
        width: zarr.ionCols,
        height: zarr.ionRows,
        // get_ion 的完整视图：显示参数 / 谱图区 / 通道列表 / ROI / 掩膜（实时值）
        view: {
          mz,
          tolerance,
          dataMode: zarr.dataMode ?? 'continuous',
          display: {
            colormap: display.colormap,
            intensityScale: display.intensityScale,
            gamma: display.gamma,
            displayMin: display.displayMin,
            displayMax: display.displayMax,
            globalMin: display.globalMin,
            globalMax: display.globalMax,
          },
          spectrum: {
            view: spectrumView.value,
            selectedPixel: pixelSpectrum.value
              ? { x: pixelSpectrum.value.x, y: pixelSpectrum.value.y }
              : null,
          },
          channels: {
            enabled: multiIon.enabled,
            overlayActive: multiIon.overlayActive,
            list: multiIon.channels.map((c) => ({
              id: c.id,
              mz: c.mz,
              color: rgbTuple(c.color),
              visible: c.visible,
              opacity: c.opacity,
              loading: c.loading,
              error: c.error,
            })),
          },
          roi: {
            confirmed: roi.confirmedROIs.length,
            selected: roi.confirmedROIs.filter((r) => roi.isRoiSelected(r.id)).length,
          },
          // 导入的掩膜就是 ROI，这里只统计其中来自文件的数量
          masks: { imported: roi.confirmedROIs.filter((r) => r.type === 'imported').length },
        },
      }
    },
    kmeans: () => {
      const { kmeans, kmeansComputing, selectedKmeansIds } = clustering
      if (!kmeans && !kmeansComputing) return null
      const clusters = (kmeans?.clusters ?? []).map(({ id, color, count }) => ({
        id,
        color: rgbTuple(color),
        count,
      }))
      return {
        k: kmeans?.k ?? null,
        clusters,
        selectedIds: [...(selectedKmeansIds ?? clusters.map((c) => c.id))],
        computing: kmeansComputing,
        visible: clustering.shownOverlay === 'kmeans',
        raster: kmeans && {
          width: kmeans.grid.shape[1],
          height: kmeans.grid.shape[0],
          rgb: kmeans.rgb,
          labels: kmeans.labels,
        },
      }
    },
    umap: () => ({
      ready: clustering.clusteringReady,
      visible: clustering.shownOverlay === 'umap',
      computing: clustering.clusteringComputing,
      error: clustering.overlayError,
      grid: { width: zarr.ionCols, height: zarr.ionRows },
      raster: clustering.umap,
    }),
    // 右侧数据集信息面板整体（get_dataset）
    datasetInfo: () => {
      if (!meta.datasetName && !meta.sourceFile) return null
      const { imageInfo } = display
      return {
        attrs: { ...(metadataAttrsRef.value ?? {}) },
        acquisition: { ...meta.acquisition },
        sourceFile: meta.sourceFile && visibleFileFields(meta.sourceFile),
        methods: [...meta.methods],
        displayRange: {
          globalMin: display.globalMin,
          globalMax: display.globalMax,
          displayMin: display.displayMin,
          displayMax: display.displayMax,
        },
        // display.imageInfo 的 nonZero/totalIon 算自当前显示的离子图（随选中离子变化），
        // 不是数据集级覆盖率/总离子流；给助手的字段名要把这个作用域写明白。
        imageInfo: {
          pixels: present(imageInfo.pixels),
          pixelSize: meta.pixelSize || null,
          displayedImage: {
            nonZero: present(imageInfo.nonZero),
            intensitySum: present(imageInfo.totalIon),
          },
        },
      }
    },
    // 页头（get_page.header）：数据集名 + 处理状态徽章
    pageHeader: () => ({ datasetName: meta.datasetName, status: meta.status }),
  }
}

/**
 * 助手界面能触发的页面动作。jumpToMz 与 m/z 搜索框同一套语义：二分找最近的峰并切过去，
 * 落点与写的值不同（四舍五入、理论值、加合物写错）时提示实际落点；轴没加载时抛错，由调用方忽略。
 */
function vizPageActions(
  zarr: ZarrSession,
  showToast: ReturnType<typeof useToast>['showToast'],
): PageActions {
  return {
    async jumpToMz(mz: number): Promise<number> {
      const axis = mzAxisRef.value
      if (!axis || !axis.length) {
        showToast(t('vizworkbench.page.mzAxisNotLoaded'), 'error')
        throw new Error('m/z axis is not loaded')
      }
      const idx = findClosestMzIndex(mz)
      const landed = axis[idx]!
      const delta = Math.abs(landed - mz)
      if (delta > zarr.mzTolerance) {
        const fmtDelta = delta < 0.001 ? delta.toExponential(2) : delta.toFixed(4)
        showToast(
          t('vizworkbench.page.jumpedToNearest', {
            target: mz,
            nearest: landed.toFixed(4),
            delta: fmtDelta,
          }),
          'warning',
        )
      }
      await zarr.selectMzIndex(idx)
      return landed
    },
  }
}

/** Register the page's providers and actions now; remove exactly those when the page unmounts. */
export function useVizAgentContext(sources: VizContextSources) {
  registerContextProviders(vizContextProviders(sources))
  const { showToast } = useToast()
  const unregisterActions = registerPageActions(vizPageActions(sources.zarr, showToast))
  onUnmounted(() => {
    unregisterActions()
    unregisterContextProviders([...PAGE_KEYS])
  })
}
