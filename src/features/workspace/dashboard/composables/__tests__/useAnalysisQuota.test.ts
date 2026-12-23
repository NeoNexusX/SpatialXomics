import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { showToast, loadFeatureMessages } = vi.hoisted(() => ({
  showToast: vi.fn(),
  loadFeatureMessages: vi.fn(),
}))

vi.mock('@/features/datasets/api/datasetApi', () => ({
  ANALYSIS_LIMIT: 5,
  countNonDirectProcesses: vi.fn(),
}))

vi.mock('@/shared/composables/useToast', () => ({
  useToast: () => ({ showToast }),
}))

vi.mock('@/i18n', () => ({
  t: (key: string) => key,
  loadFeatureMessages,
}))

import { countNonDirectProcesses } from '@/features/datasets/api/datasetApi'
import {
  acceptReminder,
  consumeReminderPass,
  dismissReminder,
  inspectAnalysisQuota,
  remindOverLimit,
  useAnalysisQuota,
} from '../useAnalysisQuota'

const countMock = vi.mocked(countNonDirectProcesses)

describe('inspectAnalysisQuota', () => {
  beforeEach(() => {
    countMock.mockReset()
    showToast.mockReset()
    loadFeatureMessages.mockReset().mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('passes while the count is below the limit', async () => {
    countMock.mockResolvedValue(4)

    await expect(inspectAnalysisQuota()).resolves.toEqual({ overLimit: false, failed: false })
    expect(useAnalysisQuota().checking.value).toBe(false)
    expect(showToast).not.toHaveBeenCalled()
  })

  it('reports the limit as reached', async () => {
    countMock.mockResolvedValue(5)

    await expect(inspectAnalysisQuota()).resolves.toEqual({ overLimit: true, failed: false })
  })

  it('fails closed and shows an error toast when the count request fails', async () => {
    countMock.mockRejectedValue(new Error('network down'))

    await expect(inspectAnalysisQuota()).resolves.toEqual({ overLimit: false, failed: true })
    expect(console.error).toHaveBeenCalledWith('Failed to check analysis quota:', expect.any(Error))
    // 提示文案在 workspace 语言包里，弹出前先确保它已加载
    expect(loadFeatureMessages).toHaveBeenCalledWith('workspace')
    expect(showToast).toHaveBeenCalledWith('workspace.dashboard.analysisCheckFailed', 'error')
    expect(useAnalysisQuota().checking.value).toBe(false)
  })
})

describe('analysis limit reminder', () => {
  it('continue closes the reminder, hands back the target and passes the next check once', () => {
    const quota = useAnalysisQuota()
    expect(quota.reminderOpen.value).toBe(false)

    remindOverLimit('/workspace/new')
    expect(quota.reminderOpen.value).toBe(true)

    expect(acceptReminder()).toBe('/workspace/new')
    expect(quota.reminderOpen.value).toBe(false)
    expect(consumeReminderPass()).toBe(true)
    // 放行只对紧接着的一次导航有效
    expect(consumeReminderPass()).toBe(false)
  })

  it('cancel closes the reminder without passing the next check', () => {
    const quota = useAnalysisQuota()
    remindOverLimit('/workspace/new')

    dismissReminder()

    expect(quota.reminderOpen.value).toBe(false)
    expect(consumeReminderPass()).toBe(false)
    // 提醒框已经关了，再点「继续」没有目标可去
    expect(acceptReminder()).toBeNull()
    expect(consumeReminderPass()).toBe(false)
  })
})
