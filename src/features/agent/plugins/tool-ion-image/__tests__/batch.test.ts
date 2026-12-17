import { expect, it, vi } from 'vitest'
import { mapIonBatch } from '../index'

it('bounds parallelism, reuses repeated m/z values and returns requested order', async () => {
  let pending = 0,
    maximum = 0
  const read = vi.fn(async (mz: number) => {
    maximum = Math.max(maximum, ++pending)
    await new Promise((resolve) => setTimeout(resolve, mz === 2 ? 4 : 0))
    pending--
    return mz * 10
  })
  const values = await mapIonBatch([2, 1, 2, 3, 4], new AbortController().signal, read)
  expect(maximum).toBe(2)
  expect(read).toHaveBeenCalledTimes(4)
  expect(values).toEqual([20, 10, 20, 30, 40])
})

it('cancels both reads and never dispatches queued targets after stop', async () => {
  const controller = new AbortController()
  const read = vi.fn(
    (_mz: number, signal: AbortSignal) =>
      new Promise<number>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
  )
  const result = mapIonBatch([4, 5, 6], controller.signal, read)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(read).toHaveBeenCalledTimes(2)
  expect(read.mock.calls.every(([, signal]) => signal.aborted)).toBe(true)
})
