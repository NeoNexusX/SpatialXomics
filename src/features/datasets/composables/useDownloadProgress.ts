import { ref } from 'vue'
import { ossDownloadRaw } from '@/features/datasets/utils/downloadHelper'
import { t } from '@/i18n'
import { extractBackendError } from '@/shared/api/httpClient'
import { useAuthStore } from '@/shared/auth/authStore'
import { useToast } from '@/shared/composables/useToast'
import { DOWNLOAD_LIMIT } from '@/shared/config/defaults'
import { httpStatus } from '@/shared/utils/httpStatus'

/** 下载前须非空的身份字段（GET /user 返回的 profile 键） */
const REQUIRED_PROFILE_FIELDS = ['institution', 'position', 'research_field', 'region'] as const

/** 正在取下载链接的数据集，全站同时只有一个 */
const packingId = ref<string | null>(null)
/** 上次成功下载的时刻，冷却从这里算起；失败不进入冷却，可以立刻重试 */
let lastDownloadAt = -Infinity

/** 403 = 账号下载次数用完；503 = 服务端未配置 CDN 域名（后端原文是给运维看的英文） */
function downloadErrorText(error: unknown): string {
  const status = httpStatus(error)
  if (status === 403) return t('datasets.download.limitReached')
  if (status === 503) return t('datasets.download.unavailable')
  return extractBackendError(error, t('datasets.download.failed'))
}

export function useDownloadProgress() {
  const { showToast, removeToast } = useToast()
  const auth = useAuthStore()

  /**
   * 下载前拉最新 profile，四个身份字段任一为空就提示去补全。匿名用户不在这里拦：
   * 调用方已先跳登录，真正的门禁在后端返回 CDN 直链之前。
   */
  const ensureProfileComplete = async (): Promise<boolean> => {
    if (!auth.token) return true
    await auth.fetchUser()
    if (!auth.token) return false // 期间会话失效：401 路径已登出
    const profile = auth.user
    if (!profile) {
      showToast(t('datasets.download.profileUnavailable'), 'warning')
      return false
    }
    if (REQUIRED_PROFILE_FIELDS.some((field) => !String(profile[field] ?? '').trim())) {
      showToast(t('datasets.download.profileIncomplete'), 'warning')
      return false
    }
    return true
  }

  /** 下载 RAW：取 imzML + ibd 的 CDN 直链并交给浏览器，成功后进入冷却 */
  const handleDownloadRaw = async (publicId?: string) => {
    if (!publicId || packingId.value === publicId) return
    if (packingId.value) {
      showToast(t('datasets.download.inProgress'), 'warning')
      return
    }
    const seconds = Math.ceil(DOWNLOAD_LIMIT.cooldownSeconds - (Date.now() - lastDownloadAt) / 1000)
    if (seconds > 0) {
      showToast(t('datasets.download.limited', { seconds }), 'warning')
      return
    }

    // 占位要在第一个 await 之前，否则校验资料期间点另一个数据集会绕过上面的限制
    packingId.value = publicId
    let toastId: number | undefined
    try {
      if (!(await ensureProfileComplete())) return
      toastId = showToast(t('datasets.download.downloading'), 'info', 0)
      await ossDownloadRaw(publicId)
      lastDownloadAt = Date.now()
      showToast(t('datasets.download.started'), 'success')
    } catch (error) {
      showToast(downloadErrorText(error), 'error')
      console.error('Download error:', error)
    } finally {
      if (toastId !== undefined) removeToast(toastId)
      packingId.value = null
    }
  }

  return { handleDownloadRaw, packingId }
}
