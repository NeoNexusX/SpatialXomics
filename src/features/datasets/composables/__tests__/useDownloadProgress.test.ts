import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  ossDownloadRaw: vi.fn(),
  fetchUser: vi.fn(),
  showToast: vi.fn(() => 1),
  auth: { token: 'token', user: {} as Record<string, string> },
}))

vi.mock('@/features/datasets/utils/downloadHelper', () => ({
  ossDownloadRaw: mocks.ossDownloadRaw,
}))
vi.mock('@/shared/auth/authStore', () => ({
  useAuthStore: () => ({ ...mocks.auth, fetchUser: mocks.fetchUser }),
}))
vi.mock('@/shared/composables/useToast', () => ({
  useToast: () => ({ showToast: mocks.showToast, removeToast: vi.fn() }),
}))
vi.mock('@/shared/api/httpClient', () => ({ extractBackendError: vi.fn(() => 'failed') }))
vi.mock('@/i18n', () => ({ t: (key: string) => key }))

const COMPLETE = { institution: 'a', position: 'b', research_field: 'c', region: 'd' }

/** 占位和冷却是模块级状态，每条用例重新加载模块 */
async function setup(profile: Record<string, string> = COMPLETE) {
  vi.resetModules()
  mocks.auth.user = profile
  const { useDownloadProgress } = await import('../useDownloadProgress')
  return useDownloadProgress()
}

describe('useDownloadProgress', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refuses a second dataset while the first is still checking the profile', async () => {
    let finishProfile = () => {}
    mocks.fetchUser.mockReturnValueOnce(new Promise<void>((resolve) => (finishProfile = resolve)))
    const { handleDownloadRaw, packingId } = await setup()

    const first = handleDownloadRaw('first')
    await handleDownloadRaw('second')
    expect(mocks.showToast).toHaveBeenCalledWith('datasets.download.inProgress', 'warning')

    finishProfile()
    await first
    expect(mocks.ossDownloadRaw.mock.calls).toEqual([['first']])
    expect(packingId.value).toBeNull()

    await handleDownloadRaw('second')
    expect(mocks.showToast).toHaveBeenLastCalledWith('datasets.download.limited', 'warning')
  })

  it('frees the slot without a cooldown when the profile is incomplete or the request fails', async () => {
    const { handleDownloadRaw, packingId } = await setup({ ...COMPLETE, region: ' ' })
    await handleDownloadRaw('first')
    expect(mocks.ossDownloadRaw).not.toHaveBeenCalled()
    expect(packingId.value).toBeNull()

    mocks.auth.user = COMPLETE
    const retry = await setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.ossDownloadRaw.mockRejectedValueOnce(new Error('offline'))
    await retry.handleDownloadRaw('first')
    await retry.handleDownloadRaw('first')
    expect(mocks.ossDownloadRaw).toHaveBeenCalledTimes(2)
    expect(mocks.showToast).toHaveBeenLastCalledWith('datasets.download.started', 'success')
  })
})
