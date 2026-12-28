import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { rawConvertProcess } from '@/features/datasets/api/datasetApi'
import type { File } from '@/features/datasets/types/dataset'
import { t } from '@/i18n'
import { extractBackendError } from '@/shared/api/httpClient'
import { useToast } from '@/shared/composables/useToast'
import { httpStatus } from '@/shared/utils/httpStatus'
import { parseAlgorithms } from '@/shared/utils/methodsNormalize'
import { RAW_CONVERT_MARKER, type VizWorkbenchState } from '@/shared/utils/processRun'

export function useExploreDataset() {
  const router = useRouter()
  const { showToast } = useToast()

  /** 等用户确认直转的数据集，非空时确认框打开 */
  const pendingDataset = ref<File | null>(null)
  const isConverting = ref(false)

  /** 已有可视化任务就打开结果，没有就先让用户确认创建 */
  function handleExplore(dataset: File) {
    if (!dataset.defaultRunPublicId) {
      pendingDataset.value = dataset
      return
    }
    const state: VizWorkbenchState = {
      runPublicId: dataset.defaultRunPublicId,
      datasetName: dataset.filename || dataset.name,
      filePublicId: dataset.publicId,
      // defaultRunPublicId 恒为直转任务
      methods: parseAlgorithms(RAW_CONVERT_MARKER),
    }
    router.push({ name: 'VizWorkbench', state })
  }

  function cancelExplore() {
    pendingDataset.value = null
  }

  async function confirmExplore() {
    const dataset = pendingDataset.value
    if (!dataset) return
    isConverting.value = true
    try {
      const run = await rawConvertProcess(dataset.publicId)
      // 确认期间其他人可能已经完成直转。只有完成的结果才能切换到“可视化”。
      if (run.status === 'completed') {
        dataset.defaultRunPublicId = run.public_id
        showToast(t('datasets.explore.ready'), 'success')
      } else if (run.status === 'processing') {
        showToast(t('datasets.explore.inProgress'), 'info')
      } else {
        showToast(t('datasets.explore.failed'), 'error')
      }
    } catch (error) {
      // 404 = 源文件已不存在或正在删除
      const message =
        httpStatus(error) === 404
          ? t('common.feedback.fileMissing')
          : extractBackendError(error, t('common.feedback.createFailed'))
      showToast(message, 'error')
      console.error('raw-convert failed:', error)
    } finally {
      isConverting.value = false
      pendingDataset.value = null
    }
  }

  return { pendingDataset, isConverting, handleExplore, confirmExplore, cancelExplore }
}
