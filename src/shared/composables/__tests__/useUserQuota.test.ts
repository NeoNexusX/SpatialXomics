import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getUserQuota } from '@/shared/api/quotaApi'
import type { UserQuota } from '@/shared/types/quota'
import { useUserQuota } from '../useUserQuota'

vi.mock('@/shared/api/quotaApi', () => ({ getUserQuota: vi.fn() }))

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
  it('拿到数据之前各显示项都是占位符', () => {
    const { quota } = useUserQuota()

    expect(quota.value).toMatchObject({ procUsed: '—', procMax: '—', procPercent: 0 })
  })

  it('处理量按次数显示「已用 / 上限」，进度条也按次数算，不换算成字节', async () => {
    vi.mocked(getUserQuota).mockResolvedValue(QUOTA)
    const { quota, fetchQuota } = useUserQuota()

    await fetchQuota()

    expect(quota.value).toMatchObject({ procUsed: '2', procMax: '5' })
    expect(quota.value.procPercent).toBeCloseTo(40)
  })

  it('处理上限为 0（未配置）时进度为 0，而不是 NaN', async () => {
    vi.mocked(getUserQuota).mockResolvedValue({ ...QUOTA, max_processing_count: 0 })
    const { quota, fetchQuota } = useUserQuota()

    await fetchQuota()

    expect(quota.value.procPercent).toBe(0)
  })
})
