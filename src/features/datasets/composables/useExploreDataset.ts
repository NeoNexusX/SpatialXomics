import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { rawConvertProcess } from '@/features/datasets/api/datasetApi'
import type { File } from '@/features/datasets/types/dataset'
import { t } from '@/i18n'
import { extractBackendError } from '@/shared/api/httpClient'
import { useAuthStore } from '@/shared/auth/authStore'
import { useToast } from '@/shared/composables/useToast'
import { httpStatus } from '@/shared/utils/httpStatus'
import { parseAlgorithms } from '@/shared/utils/methodsNormalize'
import { RAW_CONVERT_MARKER, type VizWorkbenchState } from '@/shared/utils/processRun'

export function useExploreDataset() {
  const router = useRouter()
  const { showToast } = useToast()
  const auth = useAuthStore()

  /** 等用户确认直转的数据集，非空时确认框打开 */
  const pendingDataset = ref<File | null>(null)
  const isConverting = ref(false)

  /** 已有可视化任务就打开结果，没有就先让用户确认创建 */
  function handleExplore(dataset: File) {
    if (!dataset.defaultRunId) {
      pendingDataset.value = dataset
      return
    }
    const state: VizWorkbenchState = {
      runId: String(dataset.defaultRunId),
      datasetName: dataset.filename || dataset.name,
      filePublicId: dataset.publicId,
      // defaultRunId 恒为直转任务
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
      // 列表里的同一条记录，下次点击直接打开结果
      dataset.defaultRunId = run.id
      showToast(t('datasets.explore.inProgress'), 'success')
      // 别人已经转换过的公开数据集会返回别人的任务，自己的工作区里看不到
      if (auth.user && run.user_id === auth.user.id) router.push({ name: 'Workspace' })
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
