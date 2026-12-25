import { afterEach, describe, expect, it, vi } from 'vitest'
import { store, setZarrStore } from '@/services/zarr/zarrSharedState'
import { ZarrStore } from '@/services/zarr/zarrStore'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '@/features/agent/bridge/analysisContext'
import { runTool, toolContext } from '../../../__tests__/toolContext'
import * as pageContext from '../index'

afterEach(() => unregisterContextProviders())

describe('get_kmeans availability wording', () => {
  it('points to the result page when the page has no analysis context at all', async () => {
    const result = await runTool(await toolContext(pageContext), 'get_kmeans')
    expect(result.content).toContain(
      'KMeans clustering is not available in the current page context',
    )
  })

  it('asks the user to run KMeans when the page is fine but has no result yet', async () => {
    registerContextProviders({ kmeans: () => null })
    const result = await runTool(await toolContext(pageContext), 'get_kmeans')
    expect(result.content).toBe(
      'KMeans clustering had not been computed on this page when the question was asked. ' +
        'Ask the user to enable UMAP / KMeans, run KMeans clustering, then send a new question.',
    )
  })
})

describe('get_pixel_spectrum cold read', () => {
  it('waits long enough for the first load and tells the model to call again on timeout', async () => {
    const ctx = await toolContext(pageContext)
    const tool = ctx.tools.list().find((item) => item.name === 'get_pixel_spectrum')!
    expect(tool.timeoutMs).toBe(180_000)
    expect(tool.timeoutHint).toContain('Call get_pixel_spectrum again with the same arguments')
  })
})

it('forwards stop from the tool into coordinate lookup and pending pixel reads', async () => {
  const ctx = await toolContext(pageContext)
  const previous = store
  const zarr = new ZarrStore('https://fixture.test/run.zarr')
  const controller = new AbortController()
  const lookup = vi.spyOn(zarr, 'findPixelByXY').mockResolvedValue(2)
  const read = vi.spyOn(zarr, 'getPixelSpectrum').mockImplementation(
    (_index, options) =>
      new Promise((_, reject) => {
        options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), {
          once: true,
        })
      }),
  )
  try {
    setZarrStore(zarr)
    const { signal } = controller
    const result = runTool(ctx, 'get_pixel_spectrum', { x: 1, y: 2 }, { signal })
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(lookup.mock.calls[0]?.[2]?.signal).toBe(read.mock.calls[0]?.[1]?.signal)
    controller.abort()
    expect((await result).error?.code).toBe('ABORTED')
    expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  } finally {
    controller.abort()
    setZarrStore(previous)
    zarr.dispose()
  }
})
