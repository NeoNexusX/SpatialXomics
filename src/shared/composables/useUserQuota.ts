import { computed, ref } from 'vue'
import { t } from '@/i18n'
import { getUserQuota } from '@/shared/api/quotaApi'
import type { UserQuota } from '@/shared/types/quota'
import { errorText } from '@/shared/utils/errorText'
import { formatBytes } from '@/shared/utils/format'

export interface QuotaItem {
  label: string
  used: string
  limit: string
  /** 进度条用，0–100 */
  percent: number
}

const GB = 1024 ** 3
const percentOf = (used = 0, limit = 0) => (limit ? Math.min(100, (used / limit) * 100) : 0)

/** 按个数或次数计的配额 */
const countItem = (label: string, used?: number, limit?: number): QuotaItem => ({
  label,
  used: String(used ?? '—'),
  limit: String(limit ?? '—'),
  percent: percentOf(used, limit),
})

/** 当前用户的四项配额，没取到时显示占位符 */
export function useUserQuota() {
  const quota = ref<UserQuota | null>(null)

  const quotaItems = computed<QuotaItem[]>(() => {
    const q = quota.value
    return [
      {
        label: t('common.stat.storage'),
        used: formatBytes(q?.total_uploaded_size_bytes),
        limit: q ? `${q.max_total_file_size} GB` : '—',
        percent: q ? percentOf(q.total_uploaded_size_bytes, q.max_total_file_size * GB) : 0,
      },
      countItem(t('common.stat.files'), q?.file_count, q?.max_files_per_user),
      countItem(t('common.stat.processing'), q?.processing_count_used, q?.max_processing_count),
      countItem(t('common.stat.downloads'), q?.download_used, q?.max_download_count),
    ]
  })

  async function fetchQuota() {
    try {
      quota.value = await getUserQuota()
    } catch (error) {
      console.warn('[useUserQuota] fetch failed:', errorText(error))
    }
  }

  return { quotaItems, fetchQuota }
}
