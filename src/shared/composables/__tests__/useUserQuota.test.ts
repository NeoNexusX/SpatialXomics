import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getUserQuota } from '@/shared/api/quotaApi'
import type { UserQuota } from '@/shared/types/quota'
import { useUserQuota } from '../useUserQuota'

vi.mock('@/shared/api/quotaApi', () => ({ getUserQuota: vi.fn() }))
vi.mock('@/i18n', () => ({ t: (key: string) => key }))

/** 字段与后端 GET /users/quota 的 UserQuotaPublic 一一对应。 */
const QUOTA: UserQuota = {
  total_uploaded_size_bytes: 1.5 * 1024 ** 3,
  file_count: 3,
  max_files_per_user: 20,
  max_total_file_size: 10,
  processing_count_used: 2,
  max_processing_count: 5,
  download_used: 1,
  max_download_count: 100,
}

beforeEach(() => {
  vi.mocked(getUserQuota).mockReset()
})

describe('useUserQuota', () => {
  it('拿到数据之前各项都是占位符', () => {
    const { quotaItems } = useUserQuota()

    expect(quotaItems.value).toHaveLength(4)
    for (const item of quotaItems.value) {
      expect(item).toMatchObject({ used: '—', limit: '—', percent: 0 })
    }
  })

  it('存储按字节算，其余按个数或次数算', async () => {
    vi.mocked(getUserQuota).mockResolvedValue(QUOTA)
    const { quotaItems, fetchQuota } = useUserQuota()

    await fetchQuota()

    expect(quotaItems.value).toMatchObject([
      { label: 'common.stat.storage', used: '1.5 GB', limit: '10 GB', percent: 15 },
      { label: 'common.stat.files', used: '3', limit: '20', percent: 15 },
      { label: 'common.stat.processing', used: '2', limit: '5', percent: 40 },
      { label: 'common.stat.downloads', used: '1', limit: '100', percent: 1 },
    ])
  })

  it('处理上限为 0（未配置）时进度为 0，而不是 NaN', async () => {
    vi.mocked(getUserQuota).mockResolvedValue({ ...QUOTA, max_processing_count: 0 })
    const { quotaItems, fetchQuota } = useUserQuota()

    await fetchQuota()

    expect(quotaItems.value[2]!.percent).toBe(0)
  })
})
