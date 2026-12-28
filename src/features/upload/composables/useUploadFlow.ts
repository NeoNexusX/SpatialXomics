import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '@/i18n'
import { useLatestRequest } from '@/shared/composables/useLatestRequest'
import { useToast } from '@/shared/composables/useToast'
import { OSS_UPLOAD } from '@/shared/config'
import { errorText } from '@/shared/utils/errorText'
import { formatBytes } from '@/shared/utils/format'
import { useUploadMetadataForm } from './useUploadMetadataForm'
import { useUploadResume } from './useUploadResume'
import type { ImzmlFilePair, UploadProgress } from '../utils/imzmlHelper'
import { uploadImzmlDataset, type UploadOptions } from '../utils/imzmlOssUpload'
import { parseImzMLMSSettings } from '../utils/imzmlParser'
import { isAbortLike, makeAbortReason } from '../utils/uploadAbort'

/** 公开数据集的 ibd 至少要这么大（MB） */
const MIN_PUBLIC_IBD_MB = 10

interface UseUploadFlowOptions {
  close: () => void
  uploadSuccess: (datasetName: string) => void
}

export function useUploadFlow(options: UseUploadFlowOptions) {
  const { showToast } = useToast()
  const metadataForm = useUploadMetadataForm()
  const parsing = useLatestRequest()

  const selectedPair = ref<ImzmlFilePair | null>(null)
  const pickerResetKey = ref(0)
  const parsingMetadata = ref(false)
  // 选文件的错误和上传失败分开放，上传失败不该挂在文件选择器上
  const pickerError = ref('')
  const uploadError = ref('')
  const showPublicConfirm = ref(false)
  /** 正在上传时的进度，null 表示没有在上传 */
  const progress = ref<UploadProgress | null>(null)
  /** 中止是同步的，这个标记只用来防连点 */
  const aborting = ref(false)
  let abortController: AbortController | null = null

  const resumeState = useUploadResume(selectedPair)
  const { pendingSession, resumeReady, checkResume } = resumeState

  const resumeHint = computed(() => {
    if (!selectedPair.value) return t('upload.resume.hintSelect')
    return resumeReady.value ? '' : t('upload.resume.hintMismatch')
  })

  const clearPair = () => {
    parsing.invalidate()
    parsingMetadata.value = false
    selectedPair.value = null
    pickerResetKey.value++
  }

  const closeModal = () => {
    if (progress.value) return
    options.close()
    clearPair()
    showPublicConfirm.value = false
    pickerError.value = ''
    uploadError.value = ''
    metadataForm.resetForm()
  }

  const handlePairError = (message: string) => {
    showToast(message, 'error')
    pickerError.value = message
    clearPair()
  }

  const handlePairSelected = async (pair: ImzmlFilePair) => {
    const size = pair.imzml.size + pair.ibd.size
    if (size > OSS_UPLOAD.maxUploadBytes) {
      const max = formatBytes(OSS_UPLOAD.maxUploadBytes)
      handlePairError(t('upload.error.tooLarge', { size: formatBytes(size), max }))
      return
    }

    pickerError.value = ''
    uploadError.value = ''
    selectedPair.value = pair
    metadataForm.resetParsedFields()
    parsingMetadata.value = true
    const isCurrent = parsing.begin()
    const settings = await parseImzMLMSSettings(pair.imzml)
    if (!isCurrent()) return
    metadataForm.applyParsedSettings(settings)
    parsingMetadata.value = false
  }

  const runUpload = async (
    request: Pick<UploadOptions, 'metadata' | 'resume'>,
    startMessage: string,
    failMessage: string,
  ) => {
    const files = selectedPair.value
    if (!files) return
    const controller = new AbortController()
    abortController = controller
    uploadError.value = ''
    aborting.value = false
    progress.value = { percent: 0, message: startMessage }
    try {
      const result = await uploadImzmlDataset({
        files,
        ...request,
        signal: controller.signal,
        onProgress: (next) => {
          // 失败后仍有在途的分片，它们晚到的进度不能再打开进度面板
          if (abortController !== controller) return
          // 里程碑和重试告警要一直显示，没带这两项的进度沿用上一条的
          const { imzmlMilestone, retry } = progress.value ?? {}
          progress.value = { imzmlMilestone, retry, ...next }
        },
      })
      showToast(result.reused ? t('upload.toast.reused') : t('upload.toast.completed'), 'success')
      progress.value = null
      options.uploadSuccess(result.datasetName)
      closeModal()
    } catch (err) {
      console.error(failMessage, err)
      if (isAbortLike(err)) {
        showToast(t('upload.toast.aborted'), 'info')
        uploadError.value = t('upload.toast.abortedDetail')
      } else {
        uploadError.value = errorText(err) || failMessage
        showToast(uploadError.value, 'error')
      }
      checkResume()
    } finally {
      progress.value = null
      abortController = null
    }
  }

  const startUpload = () => {
    showPublicConfirm.value = false
    return runUpload(
      { metadata: metadataForm.buildMetadataPayload() },
      t('upload.progress.initializing'),
      t('upload.toast.uploadFailed'),
    )
  }

  const resumeUpload = async () => {
    if (!resumeReady.value) return
    pendingSession.value = null
    await runUpload(
      { resume: true },
      t('upload.progress.resuming'),
      t('upload.toast.resumeFailed'),
    )
  }

  const confirmAndUpload = () => {
    if (!selectedPair.value) return
    const validationError = metadataForm.validateMetadata()
    if (validationError) {
      showToast(validationError, 'error')
      return
    }
    if (!metadataForm.form.value.is_public) return startUpload()
    if (selectedPair.value.ibd.size < MIN_PUBLIC_IBD_MB * 1024 * 1024) {
      showToast(t('upload.toast.ibdTooSmall', { mb: MIN_PUBLIC_IBD_MB }), 'error')
      return
    }
    showPublicConfirm.value = true
  }

  /** 用户放弃上传：流水线会作废 OSS 分片并清空分片进度 */
  const abortUpload = () => {
    aborting.value = true
    abortController?.abort(makeAbortReason('user-cancel'))
  }

  onMounted(checkResume)

  // 离开页面不算放弃：停止传输，但保留分片和会话，下次可以接着传
  onBeforeUnmount(() => abortController?.abort(makeAbortReason('component-unmount')))

  return {
    ...metadataForm,
    ...resumeState,
    resumeHint,
    selectedPair,
    pickerResetKey,
    parsingMetadata,
    pickerError,
    uploadError,
    showPublicConfirm,
    progress,
    aborting,
    handlePairSelected,
    handlePairError,
    confirmAndUpload,
    startUpload,
    resumeUpload,
    abortUpload,
    closeModal,
  }
}
