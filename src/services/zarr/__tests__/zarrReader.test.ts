import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acquireZarrReader, releaseZarrReader, ZarrReader, type NumericData } from '../zarrReader'
import { ClusteringZarrStore } from '../../clustering/clusteringZarrStore'
import type { WorkerMessage } from '../workers/jobs'
import { OffsetsIndex } from '../offsetsIndex'
import { ZarrFixture } from './zarrFixture'

/** 测试里的数组都是 number 类型（没有 int64） */
const numbers = (data: NumericData) => Array.from(data as ArrayLike<number>)

describe('ZarrReader', () => {
  let fixture: ZarrFixture
  let reader: ZarrReader

  beforeEach(async () => {
    fixture = new ZarrFixture()
    await fixture.group('', { kind: 'root' })
    await fixture.array(
      'values',
      'float32',
      [10],
      [4],
      Float32Array.from({ length: 10 }, (_, i) => i),
    )
    await fixture.array(
      'grid',
      'uint32',
      [5, 3],
      [2, 1],
      Uint32Array.from({ length: 15 }, (_, i) => i + 1),
    )
    fixture.install()
    reader = new ZarrReader(fixture.url)
  })

  afterEach(() => {
    reader.dispose()
    vi.unstubAllGlobals()
  })

  it('sends a spatial index once per worker and re-sends it after cancellation', async () => {
    const messages: WorkerMessage[] = []
    const terminate = vi.fn()
    class FakeWorker {
      onmessage: ((event: { data: { result: Float32Array } }) => void) | null = null
      terminate = terminate
      postMessage(message: WorkerMessage) {
        messages.push(message)
        queueMicrotask(() => this.onmessage?.({ data: { result: new Float32Array(2) } }))
      }
    }
    vi.stubGlobal('Worker', FakeWorker)
    const job = {
      kind: 'map',
      values: Float32Array.of(1, 2),
      size: 2,
      cells: Int32Array.of(1, 0),
    } as const
    await reader.workers.run(job)
    await reader.workers.run(job)
    expect(messages[0]).toHaveProperty('cells', job.cells)
    expect(messages[1]).not.toHaveProperty('cells')
    const changed = { ...job, cells: Int32Array.of(0, 1) }
    await reader.workers.run(changed)
    expect(messages[2]).toHaveProperty('cells', changed.cells)
    const controller = new AbortController()
    const pending = reader.workers.run(changed, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(terminate).toHaveBeenCalledOnce()
    await reader.workers.run(changed)
    expect(messages[4]).toHaveProperty('cells', changed.cells)
    reader.dispose()
    expect(terminate).toHaveBeenCalledTimes(2)
  })

  it('cancels only the departing consumer until the last one leaves', async () => {
    const arr = await reader.requireArray('values')
    const signals: AbortSignal[] = []
    const pending = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          const signal = init.signal!
          signals.push(signal)
          signal.addEventListener('abort', () => reject(signal.reason))
        }),
    )
    vi.stubGlobal('fetch', pending)
    const first = new AbortController()
    const second = new AbortController()
    const a = reader.readChunk(arr, [0], { signal: first.signal })
    const b = reader.readChunk(arr, [0], { signal: second.signal })
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(1))
    first.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
    expect(signals[0]!.aborted).toBe(false)
    second.abort()
    await expect(b).rejects.toMatchObject({ name: 'AbortError' })
    expect(signals[0]!.aborted).toBe(true)
    expect(pending).toHaveBeenCalledTimes(1)
  })

  it('reuses completed strict chunks when retrying a partial whole-array failure', async () => {
    const arr = await reader.requireArray('values', { strict: true })
    const serve = globalThis.fetch
    let fail!: (response: Response) => void
    const blocked = new Promise<Response>((resolve) => {
      fail = resolve
    })
    vi.stubGlobal('fetch', (url: string) => (url.endsWith('/c/1') ? blocked : serve(url)))
    const onProgress = vi.fn()
    const partial = reader.readAll(arr, { onProgress })
    await vi.waitFor(() => expect(onProgress).toHaveBeenCalledWith('/values', 2, 3))
    fail(new Response(null, { status: 403 }))
    await expect(partial).rejects.toMatchObject({ code: 'forbidden' })
    vi.stubGlobal('fetch', serve)
    const before = fixture.requested.length
    expect(numbers((await reader.readAll(arr)).data)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(fixture.requested.slice(before)).toEqual(['values/c/1'])
  })

  it('opens groups and arrays once and reports missing nodes as null', async () => {
    expect((await reader.group(''))?.attrs).toEqual({ kind: 'root' })
    const arr = await reader.array('values')
    expect(arr?.shape).toEqual([10])
    expect(await reader.array('values')).toBe(arr)
    expect(await reader.array('nothing')).toBeNull()
    expect(await reader.group('nothing')).toBeNull()
    expect(fixture.requests('values/zarr.json')).toHaveLength(1)
  })

  it('reads 1D ranges across chunk boundaries, including the padded last chunk', async () => {
    const arr = (await reader.array('values'))!
    expect(numbers(await reader.readRange(arr, 3, 9))).toEqual([3, 4, 5, 6, 7, 8])
    expect(numbers(await reader.readRange(arr, 8, 10))).toEqual([8, 9])
    expect(numbers(await reader.readRange(arr, 5, 5))).toEqual([])
    await expect(reader.readRange(arr, 4, 11)).rejects.toThrow(RangeError)
  })

  it.each(['zstd', 'numcodecs.zstd'])('decodes a real %s frame', async (name) => {
    const path = '/values/zarr.json'
    const metadata = JSON.parse(new TextDecoder().decode(fixture.objects.get(path)))
    metadata.codecs.push({ name, configuration: { level: 3 } })
    fixture.objects.set(path, new TextEncoder().encode(JSON.stringify(metadata)))
    // zstdCompressSync(new Float32Array([0, 1, 2, 3])) on a little-endian host
    fixture.objects.set(
      '/values/c/0',
      Uint8Array.of(
        40,
        181,
        47,
        253,
        32,
        16,
        129,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        128,
        63,
        0,
        0,
        0,
        64,
        0,
        0,
        64,
        64,
      ),
    )
    const arr = await reader.requireArray('values')
    expect(numbers(await reader.readRange(arr, 0, 4))).toEqual([0, 1, 2, 3])
  })

  it('caches decoded chunks and shares a chunk that is already being fetched', async () => {
    const arr = (await reader.array('values'))!
    await Promise.all([reader.readRange(arr, 0, 3), reader.readRange(arr, 1, 2)])
    await reader.readRange(arr, 2, 4)
    expect(fixture.requests('values/c/')).toEqual(['values/c/0'])
  })

  it('does not keep chunks read with cache: false', async () => {
    const arr = (await reader.array('values'))!
    await reader.readChunk(arr, [1], { cache: false })
    await reader.readChunk(arr, [1])
    expect(fixture.requests('values/c/1')).toHaveLength(2)
  })

  it('reads whole N-D arrays once, in C order', async () => {
    const arr = (await reader.array('grid', { strict: true }))!
    const whole = await reader.readAll(arr)
    expect(whole.shape).toEqual([5, 3])
    expect(numbers(whole.data)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1))
    await reader.readAll(arr)
    expect(fixture.requests('grid/c/')).toHaveLength(9)
  })

  it('fills missing data chunks but fails on missing chunks of strict arrays', async () => {
    fixture.remove('values/c/1')
    fixture.remove('grid/c/2/0')
    const data = (await reader.array('values'))!
    expect(numbers(await reader.readRange(data, 3, 6))).toEqual([3, 0, 0])
    const strict = (await reader.array('grid', { strict: true }))!
    await expect(reader.readAll(strict)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('isolates strict reads from cached and pending fill values for the same path', async () => {
    fixture.remove('values/c/1')
    const data = await reader.requireArray('values')
    const strict = await reader.requireArray('values', { strict: true })
    const filled = reader.readChunk(data, [1])
    await expect(reader.readChunk(strict, [1])).rejects.toMatchObject({ code: 'not_found' })
    await filled
    await expect(reader.readChunk(strict, [1])).rejects.toMatchObject({ code: 'not_found' })
    await reader.readAll(data)
    await expect(reader.readAll(strict)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('rejects descending offsets even when the next chunk arrives first', async () => {
    await fixture.array('offsets', 'uint32', [4], [2], Uint32Array.of(0, 5, 3, 8))
    const arr = await reader.requireArray('offsets', { strict: true })
    const offsets = new OffsetsIndex(reader, arr, 8)
    expect(await offsets.bounds(2)).toEqual([3, 8])
    await expect(offsets.bounds(1)).rejects.toThrow(/corrupt offsets/)
  })

  it('honors cancellation on cached reads and on the final scan callback', async () => {
    const arr = await reader.requireArray('values')
    await reader.readChunk(arr, [0])
    const controller = new AbortController()
    const signal = controller.signal
    await expect(
      reader.scanChunks([arr], [0], () => controller.abort(), { signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(reader.readRange(arr, 0, 1, { signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it('scans chunks in the given order with bounded prefetch and stops on abort', async () => {
    const arr = (await reader.array('values'))!
    const seen: number[] = []
    await reader.scanChunks(
      [arr],
      [2, 0, 1],
      (chunk, data) => seen.push(chunk, numbers(data[0]!)[0]!),
      {
        window: 2,
      },
    )
    expect(seen).toEqual([2, 8, 0, 0, 1, 4])

    const controller = new AbortController()
    const scan = reader.scanChunks([arr], [0, 1, 2], () => controller.abort(), {
      signal: controller.signal,
      window: 1,
    })
    await expect(scan).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('stops a pending UMAP probe without cancelling the shared main reader', async () => {
    const main = acquireZarrReader(fixture.url)
    const overlay = new ClusteringZarrStore(fixture.url)
    const serve = globalThis.fetch
    let probe: AbortSignal | undefined
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (!url.includes('/analysis/umap/')) return serve(url, init)
      return new Promise<Response>((_, reject) => {
        probe = init.signal!
        probe.addEventListener('abort', () => reject(init.signal!.reason))
      })
    })
    try {
      const pending = overlay.init()
      expect((await main.group(''))?.attrs).toEqual({ kind: 'root' })
      overlay.dispose()
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      expect(probe?.aborted).toBe(true)
      expect(main.disposed).toBe(false)
      expect((await main.requireArray('values')).shape).toEqual([10])
      expect(fixture.requests('zarr.json')).toHaveLength(1)
    } finally {
      overlay.dispose()
      releaseZarrReader(main)
    }
  })

  it('discovers UMAP generated after a missing group or array probe without closing the run', async () => {
    await fixture.group('', { spatial_shape: [1, 1] })
    const main = acquireZarrReader(fixture.url)
    const probe = async () => {
      const store = new ClusteringZarrStore(fixture.url)
      try {
        await store.init()
        return await store.loadUmap()
      } finally {
        store.dispose()
      }
    }
    try {
      await expect(probe()).rejects.toThrow(/group not found/)
      await fixture.group('analysis/umap', {})
      await expect(probe()).rejects.toThrow(/missing coordinates/)
      await fixture.array(
        'analysis/umap/coordinates',
        'uint32',
        [1, 2],
        [1, 2],
        Uint32Array.of(0, 0),
      )
      await fixture.array(
        'analysis/umap/scaled_embedding',
        'float32',
        [1, 3],
        [1, 3],
        Float32Array.of(1, 0.5, 0),
      )
      expect((await probe()).image.data).toEqual(Uint8Array.of(255, 128, 0))
      expect(fixture.requests('zarr.json')).toHaveLength(1)
    } finally {
      releaseZarrReader(main)
    }
  })

  it('shares one reader per URL until the last user releases it', async () => {
    const a = acquireZarrReader(fixture.url)
    const b = acquireZarrReader(fixture.url.slice(0, -1))
    expect(b).toBe(a)
    releaseZarrReader(a)
    expect(a.disposed).toBe(false)
    releaseZarrReader(b)
    expect(a.disposed).toBe(true)
    const c = acquireZarrReader(fixture.url)
    expect(c).not.toBe(a)
    releaseZarrReader(c)
  })
})
