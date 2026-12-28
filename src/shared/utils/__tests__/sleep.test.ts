import { afterEach, expect, it, vi } from 'vitest'
import { sleep } from '../sleep'

afterEach(() => {
  vi.useRealTimers()
})

it('resolves after the delay and stops listening for cancellation', async () => {
  vi.useFakeTimers()
  const { signal } = new AbortController()
  const remove = vi.spyOn(signal, 'removeEventListener')
  const done = sleep(1000, signal)
  await vi.advanceTimersByTimeAsync(1000)
  await expect(done).resolves.toBeUndefined()
  expect(remove).toHaveBeenCalledOnce()
})

it('rejects with the abort reason, before or during the wait', async () => {
  const controller = new AbortController()
  const waiting = sleep(60_000, controller.signal)
  controller.abort('cancelled')
  await expect(waiting).rejects.toBe('cancelled')
  await expect(sleep(60_000, controller.signal)).rejects.toBe('cancelled')
})
