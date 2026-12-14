import { afterEach, describe, expect, it, vi } from 'vitest'
import { createZarrFetchStore, setZarrConcurrency, ZarrFetchError } from '../zarrFetch'

const ROOT = 'https://cdn.test/processed/run_abc_1.zarr/'

/** 依次返回给定的状态码；'network' 模拟 fetch 抛 TypeError（断网 / CORS 被拒）。最后一项一直重复 */
function mockFetch(...steps: Array<number | 'network'>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const step = steps.length > 1 ? steps.shift()! : steps[0]!
    if (step === 'network') throw new TypeError('Failed to fetch')
    return new Response(step === 200 ? new Uint8Array([1, 2, 3]) : 'error', { status: step })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** 每个请求挂起，直到测试调用 release；记录同时在途的最大请求数 */
function mockPendingFetch() {
  const pending: { url: string; release: () => void }[] = []
  let running = 0
  let maxRunning = 0
  const fetchMock = vi.fn(
    (url: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        running++
        maxRunning = Math.max(maxRunning, running)
        init?.signal?.addEventListener('abort', () => {
          running--
          reject(init.signal!.reason)
        })
        pending.push({
          url,
          release: () => {
            running--
            resolve(new Response(new Uint8Array([url.length % 256])))
          },
        })
      }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, pending, maxRunning: () => maxRunning }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createZarrFetchStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    setZarrConcurrency(128)
  })

  it('joins the root URL with the key and sends no credentials', async () => {
    const fetchMock = mockFetch(200)
    // 根 URL 缺尾斜杠、key 带前导斜杠，都应被规整
    const store = createZarrFetchStore(ROOT.slice(0, -1))
    const bytes = await store.get('/ion_image/intensity/c/0')

    expect(Array.from(bytes!)).toEqual([1, 2, 3])
    expect(fetchMock).toHaveBeenCalledWith(`${ROOT}ion_image/intensity/c/0`, {
      credentials: 'omit',
      cache: 'default',
      signal: expect.any(AbortSignal),
    })
  })

  it('revalidates zarr.json metadata instead of trusting the HTTP cache', async () => {
    const fetchMock = mockFetch(200)
    await createZarrFetchStore(ROOT).get('/analysis/umap/zarr.json')

    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ cache: 'no-cache' })
  })

  it('hands a 404 to zarrita as absent unless the caller wants an error', async () => {
    mockFetch(404)
    const store = createZarrFetchStore(ROOT)
    expect(await store.get('/spectra/intensity/c/9')).toBeUndefined()
    await expect(store.get('/spectra/offsets/c/9', { missing: 'error' })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    })
  })

  it.each([
    [403, 'forbidden'],
    [400, 'http'],
  ] as const)('maps HTTP %i to %s without retrying', async (status, code) => {
    const fetchMock = mockFetch(status)
    const error = await createZarrFetchStore(ROOT)
      .get('/stats/tic/zarr.json')
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ZarrFetchError)
    expect(error).toMatchObject({ code, status, url: `${ROOT}stats/tic/zarr.json` })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries transient failures (5xx, network) before succeeding', async () => {
    vi.useFakeTimers()
    const fetchMock = mockFetch(503, 'network', 200)
    const pending = createZarrFetchStore(ROOT).get('/spectra/intensity/c/7')
    await vi.runAllTimersAsync()

    expect((await pending)!.byteLength).toBe(3)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('aborts a stalled download and retries without holding the queue slot', async () => {
    vi.useFakeTimers()
    const { pending, fetchMock } = mockPendingFetch()
    const read = createZarrFetchStore(ROOT).get('/spectra/intensity/c/7')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(true)
    pending[1]!.release()
    expect((await read)!.byteLength).toBe(1)
  })

  it('gives up after two retries and reports the last failure', async () => {
    vi.useFakeTimers()
    const fetchMock = mockFetch('network')
    const pending = createZarrFetchStore(ROOT)
      .get('/zarr.json')
      .catch((e: unknown) => e)
    await vi.runAllTimersAsync()

    expect(await pending).toMatchObject({ code: 'network' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('never has more requests in flight than the page-wide limit', async () => {
    setZarrConcurrency(2)
    const { pending, maxRunning } = mockPendingFetch()
    const store = createZarrFetchStore(ROOT)
    const reads = Array.from({ length: 6 }, (_, i) => store.get(`/spectra/offsets/c/${i}`))

    for (let done = 0; done < 6; done++) {
      await settle()
      expect(pending.length).toBeLessThanOrEqual(done + 2)
      pending[done]!.release()
    }
    await Promise.all(reads)
    expect(maxRunning()).toBe(2)
  })

  it('serves interactive reads before queued background reads', async () => {
    setZarrConcurrency(1)
    const { pending } = mockPendingFetch()
    const store = createZarrFetchStore(ROOT)
    const first = store.get('/spectra/intensity/c/0')
    const scan = store.get('/spectra/intensity/c/1', { priority: 'background' })
    const click = store.get('/spectra/intensity/c/2', { priority: 'interactive' })

    await settle()
    pending[0]!.release()
    await first
    await settle()
    expect(pending[1]!.url).toBe(`${ROOT}spectra/intensity/c/2`)
    pending[1]!.release()
    await settle()
    pending[2]!.release()
    await Promise.all([scan, click])
  })

  it('drops a queued request when its signal aborts, without fetching it', async () => {
    setZarrConcurrency(1)
    const { fetchMock, pending } = mockPendingFetch()
    const store = createZarrFetchStore(ROOT)
    const first = store.get('/spectra/intensity/c/0')
    const controller = new AbortController()
    const queued = store.get('/spectra/intensity/c/1', { signal: controller.signal })

    controller.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
    pending[0]!.release()
    await first
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('averages the compressed size of chunks per array, ignoring metadata', async () => {
    mockFetch(200)
    const store = createZarrFetchStore(ROOT)
    expect(store.averageChunkBytes('spectra/mz')).toBeNull()
    await store.get('/spectra/mz/zarr.json')
    await store.get('/spectra/mz/c/0')
    await store.get('/spectra/mz/c/1')
    expect(store.averageChunkBytes('spectra/mz')).toBe(3)
    expect(store.averageChunkBytes('/spectra/mz')).toBe(3)
  })
})
