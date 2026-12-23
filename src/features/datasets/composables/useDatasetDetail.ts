import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { refAutoReset } from '@vueuse/core'
import { getFileMetadata, setFilePublic } from '@/features/datasets/api/datasetApi'
import { useDownloadProgress } from '@/features/datasets/composables/useDownloadProgress'
import { mapItemToDataset } from '@/features/datasets/mappers/datasetMapper'
import type { File } from '@/features/datasets/types/dataset'
import { isValidPublicId } from '@/features/datasets/utils/publicId'
import { datasetShareUrl } from '@/features/datasets/utils/shareUrl'
import { t } from '@/i18n'
import { extractBackendError } from '@/shared/api/httpClient'
import { useCopyToClipboard } from '@/shared/composables/useCopyToClipboard'
import { useRequireAuth } from '@/shared/composables/useRequireAuth'
import { useToast } from '@/shared/composables/useToast'
import { httpStatus } from '@/shared/utils/httpStatus'

/** 数据集概览页。两个入口：/overview/{public_id}，以及分享链接 /s/{public_id} */
export function useDatasetDetail() {
  const router = useRouter()
  const route = useRoute()
  const { handleDownloadRaw, packingId } = useDownloadProgress()
  const { copyLink } = useCopyToClipboard()
  const { showToast } = useToast()

  const isShareView = computed(() => route.name === 'SharedDatasetOverview')
  /** 分享链接里不是 16 位 public_id 时为空，按无效链接处理，不发请求 */
  const filePublicId = computed(() => {
    if (!isShareView.value) return (route.params.publicId as string) ?? ''
    const token = route.params.shareToken
    return isValidPublicId(token) ? token : ''
  })
  // 概览在新标签页打开，读不到来源页的 history.state，来源放在 query 里
  const source = computed<'my' | 'public'>(() =>
    isShareView.value || route.query.source === 'public' ? 'public' : 'my',
  )
  const goBack = () =>
    router.push({ name: source.value === 'public' ? 'PublicDatasets' : 'MyDatasets' })

  const dataset = ref<File | null>(null)
  const loading = ref(true)
  /** 未登录打开分享链接或公开数据集：显示登录/注册入口，而不是错误 */
  const requiresAuth = ref(false)
  let requestId = 0

  async function fetchDataset() {
    const currentRequest = ++requestId
    requiresAuth.value = false
    dataset.value = null
    if (!filePublicId.value) {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const metadata = await getFileMetadata(filePublicId.value)
      if (currentRequest === requestId) dataset.value = mapItemToDataset(metadata)
    } catch (error) {
      if (currentRequest !== requestId) return
      console.error('Error fetching dataset details', error)
      requiresAuth.value = httpStatus(error) === 401
    } finally {
      if (currentRequest === requestId) loading.value = false
    }
  }

  watch(filePublicId, fetchDataset, { immediate: true })

  /** 去登录或注册，完成后回到当前链接 */
  const goAuth = (path: '/login' | '/register') =>
    router.push({ path, query: { redirect: route.fullPath } })

  const { requireAuth } = useRequireAuth()
  const packing = computed(() => packingId.value === filePublicId.value)
  const downloadCurrent = () => {
    if (requireAuth()) return handleDownloadRaw(filePublicId.value)
  }

  const isShareCopied = refAutoReset(false, 2000)
  const shareCurrent = async () => {
    isShareCopied.value = await copyLink(datasetShareUrl(filePublicId.value))
  }

  const makingPublic = ref(false)
  const showPublicConfirm = ref(false)
  const confirmSetPublic = async () => {
    if (!dataset.value) return
    makingPublic.value = true
    try {
      await setFilePublic(dataset.value.publicId)
      dataset.value.isPublic = true
      showToast(t('datasets.overview.madePublic'), 'success')
    } catch (error) {
      showToast(extractBackendError(error, t('common.feedback.updateFailed')), 'error')
      console.error('Failed to set file public', error)
    } finally {
      makingPublic.value = false
      showPublicConfirm.value = false
    }
  }

  return {
    source,
    goBack,
    dataset,
    loading,
    requiresAuth,
    goAuth,
    /** 分享链接本身无效，区别于数据集不存在 */
    invalidShare: computed(() => isShareView.value && !filePublicId.value),
    packing,
    downloadCurrent,
    isShareCopied,
    shareCurrent,
    makingPublic,
    showPublicConfirm,
    confirmSetPublic,
  }
}
