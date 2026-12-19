import { Demand } from '../sharedRequest'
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
    setZarrConcurrency(64)
  })

  it('reserves capacity for interaction and promotes a queued shared background read', async () => {
    setZarrConcurrency(2, 1)
    const { pending, maxRunning } = mockPendingFetch()
    const store = createZarrFetchStore(ROOT)
    const demand = new Demand('background')
    const a = store.get('/a', { priority: 'background' })
    const b = store.get('/b', { demand })
    const c = store.get('/c', { priority: 'interactive' })
    await settle()
    expect(pending.map((p) => p.url)).toEqual([ROOT + 'a', ROOT + 'c'])
    demand.promote('critical')
    pending[1]!.release()
    await settle()
    expect(pending.map((p) => p.url)).toEqual([ROOT + 'a', ROOT + 'c', ROOT + 'b'])
    pending[2]!.release()
    pending[0]!.release()
    await Promise.all([a, b, c])
    expect(maxRunning()).toBe(2)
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

  it('retries a 200 response whose body fails mid-stream without publishing partial bytes', async () => {
    vi.useFakeTimers()
    const fetchMock = mockFetch(200)
    let sent = false
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          pull(controller) {
            if (sent) controller.error(new TypeError('ERR_HTTP2_PROTOCOL_ERROR'))
            else controller.enqueue(Uint8Array.of(9))
            sent = true
          },
        }),
      ),
    )
    const pending = createZarrFetchStore(ROOT).get('/stats/tic/c/0')
    await vi.runAllTimersAsync()
    expect(await pending).toEqual(Uint8Array.of(1, 2, 3))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('allows slow mean spectrum metadata and data to arrive on the first attempt', async () => {
    vi.useFakeTimers()
    const { pending, fetchMock } = mockPendingFetch()
    const store = createZarrFetchStore(ROOT)
    for (const key of ['/stats/mean_spectrum/zarr.json', '/stats/mean_spectrum/c/0'] as const) {
      const read = store.get(key, { priority: 'background' })
      await vi.advanceTimersByTimeAsync(31_728)
      expect(fetchMock.mock.lastCall![1]!.signal!.aborted).toBe(false)
      pending[pending.length - 1]!.release()
      expect((await read)!.byteLength).toBe(1)
    }
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['/stats/mean_spectrum/zarr.json', 'background', 'metadataTimeoutMs', 20_000],
    ['/analysis/umap/zarr.json', 'background', 'metadataTimeoutMs', 20_000],
    ['/stats/mean_spectrum/c/0', 'background', 'meanSpectrumTimeoutMs', 38_000],
    ['/analysis/umap/coordinates/c/0/0', 'background', 'umapTimeoutMs', 39_000],
    ['/axes/mz/c/0', 'critical', 'interactiveTimeoutMs', 42_000],
    ['/ion_image/intensity/c/1', 'interactive', 'interactiveTimeoutMs', 42_000],
    ['/spectra/intensity/c/7', 'background', 'backgroundTimeoutMs', 45_000],
  ] as const)('uses the configured idle deadline for %s', async (path, priority, key, ms) => {
    vi.useFakeTimers()
    const { fetchMock } = mockPendingFetch()
    const store = createZarrFetchStore(ROOT, {
      metadataTimeoutMs: 5000, // legacy configuration should respect the 20 s floor
      meanSpectrumTimeoutMs: 38_000,
      umapTimeoutMs: 39_000,
      interactiveTimeoutMs: 42_000,
      maxRetries: 0,
    })
    const result = store.get(path, { priority }).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(true)
    expect(await result).toMatchObject({
      code: 'timeout',
      attempts: 1,
      cause: { name: 'TimeoutError', message: expect.stringContaining(`${key}=${ms}`) },
    })
  })

  it('aborts a stalled download and retries without holding the queue slot', async () => {
    vi.useFakeTimers()
    const { pending, fetchMock } = mockPendingFetch()
    const read = createZarrFetchStore(ROOT).get('/spectra/intensity/c/7')
    await vi.advanceTimersByTimeAsync(34_999)
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1_001)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(true)
    pending[1]!.release()
    expect((await read)!.byteLength).toBe(1)
  })

  it('reports a stalled metadata request as a timeout after the last retry', async () => {
    vi.useFakeTimers()
    const { fetchMock } = mockPendingFetch()
    const result = createZarrFetchStore(ROOT)
      .get('/spectra/offsets/zarr.json')
      .catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(34_999)
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(false)
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(await result).toMatchObject({
      code: 'timeout',
      attempts: 3,
      cause: { message: expect.stringContaining('metadataTimeoutMs=35000') },
      url: ROOT + 'spectra/offsets/zarr.json',
    })
  })

  it('preserves HTTP 200 and the browser exception when the body cannot be read', async () => {
    vi.useFakeTimers()
    const cause = new TypeError('Failed to fetch')
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.error(cause)
              },
            }),
          ),
      ),
    )
    const result = createZarrFetchStore(ROOT)
      .get('/stats/tic/c/0')
      .catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    expect(await result).toMatchObject({ code: 'incomplete', status: 200, attempts: 3, cause })
  })

  it('does not report an externally cancelled download as a timeout', async () => {
    const { fetchMock } = mockPendingFetch()
    const controller = new AbortController()
    const read = createZarrFetchStore(ROOT).get('/spectra/offsets/zarr.json', {
      signal: controller.signal,
    })
    await settle()
    controller.abort()
    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives up after two retries and reports the last failure', async () => {
    vi.useFakeTimers()
    const fetchMock = mockFetch('network')
    const pending = createZarrFetchStore(ROOT)
      .get('/zarr.json')
      .catch((e: unknown) => e)
    await vi.runAllTimersAsync()

    expect(await pending).toMatchObject({
      code: 'network',
      attempts: 3,
      cause: expect.any(TypeError),
    })
    expect(String(await pending)).not.toContain('CORS')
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
