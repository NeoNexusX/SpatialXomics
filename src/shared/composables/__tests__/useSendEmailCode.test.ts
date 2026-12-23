import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const mocks = vi.hoisted(() => ({ sendEmailCode: vi.fn(), showToast: vi.fn() }))

vi.mock('@/shared/auth/authApi', () => ({ sendEmailCode: mocks.sendEmailCode }))
vi.mock('@/shared/composables/useToast', () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}))
vi.mock('@/shared/config/runtimeConfig', () => ({
  getConfig: () => ({ verification: { countdownSeconds: 60, maxAttempts: 2 } }),
}))
vi.mock('@/i18n', () => ({ t: (key: string) => key }))

import { useSendEmailCode } from '../useSendEmailCode'

const scopes: ReturnType<typeof effectScope>[] = []

function createSender() {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() =>
    useSendEmailCode({
      sessionKey: 'code_attempts',
      purpose: 'register',
      successMessage: () => 'sent',
    }),
  )!
}

describe('useSendEmailCode', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    sessionStorage.clear()
  })

  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop())
    vi.useRealTimers()
  })

  it('counts down after a successful send', async () => {
    const sender = createSender()
    await expect(sender.send('a@b.c')).resolves.toBe(true)
    expect(mocks.sendEmailCode).toHaveBeenCalledWith('a@b.c', 'register')
    expect(sender.isCounting).toBe(true)

    vi.advanceTimersByTime(59_000)
    expect(sender.secondsLeft).toBe(1)
    vi.advanceTimersByTime(1_000)
    expect(sender.isCounting).toBe(false)
  })

  it('stops at the session limit, including after a reload', async () => {
    const sender = createSender()
    await sender.send('a@b.c')
    await sender.send('a@b.c')
    expect(sender.isExhausted).toBe(true)

    const reloaded = createSender()
    await expect(reloaded.send('a@b.c')).resolves.toBe(false)
    expect(mocks.sendEmailCode).toHaveBeenCalledTimes(2)
    expect(mocks.showToast).toHaveBeenLastCalledWith('auth.code.exhausted', 'error')
  })

  it('reports a failed send without using up an attempt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.sendEmailCode.mockRejectedValueOnce(new Error('SMTP down'))
    const sender = createSender()
    await expect(sender.send('a@b.c')).resolves.toBe(false)
    expect(mocks.showToast).toHaveBeenCalledWith('SMTP down', 'error')
    expect(sender).toMatchObject({ sending: false, isCounting: false, isExhausted: false })
  })
})
