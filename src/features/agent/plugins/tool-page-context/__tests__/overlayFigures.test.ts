import { afterEach, expect, it, vi } from 'vitest'
import { createLockedAgent, text } from '../../../__tests__/lockedAgent'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '../../../bridge/analysisContext'
import { setAgentDataset } from '../../../bridge/datasetBinding'
import { figureMarkdown } from '../../session'

afterEach(() => {
  unregisterContextProviders()
  localStorage.clear()
  vi.restoreAllMocks()
})

it('keeps the selected KMeans colors, legend and exact citation separate from UMAP', async () => {
  setAgentDataset('overlay-test', true)
  localStorage.setItem(
    'assistant_connection',
    JSON.stringify({
      endpoint: 'anthropic',
      baseUrl: 'https://llm.test',
      apiKey: 'fake',
      model: 'm',
    }),
  )
  const grid = { width: 3, height: 1 }
  registerContextProviders({
    kmeans: () => ({
      k: 2,
      clusterSizes: [1, 1],
      selectedIds: [1],
      view: {
        clusters: [
          { id: 0, count: 1, color: [31, 119, 180] },
          { id: 1, count: 1, color: [174, 199, 232] },
        ],
        visible: false,
        computing: false,
        labelsAvailable: true,
        labels: () => Int32Array.of(0, 1, -1),
        rgb: () => Uint8Array.of(31, 119, 180, 174, 199, 232, 0, 0, 0),
        dims: () => grid,
      },
    }),
    umap: () => ({
      ready: true,
      computing: false,
      visible: true,
      error: null,
      grid,
      rgb: () => Uint8Array.of(0, 0, 0, 80, 90, 100, 10, 20, 30),
      occupancyMask: () => Uint8Array.of(1, 1, 0),
    }),
  })
  // Exercise the real renderer up to the canvas boundary in jsdom.
  const rasters: number[][] = []
  const legend: string[] = []
  const ctx = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: ({ data }: ImageData) => rasters.push([...data]),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    fillText: (label: string) => legend.push(label),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==',
  )
  const harness = await createLockedAgent(
    [
      [
        { type: 'tool-call-delta', index: 0, id: 'u', name: 'get_umap', argumentsDelta: '{}' },
        {
          type: 'tool-call-delta',
          index: 1,
          id: 's',
          name: 'get_kmeans',
          argumentsDelta: '{"withImage":false}',
        },
        { type: 'tool-call-delta', index: 2, id: 'k', name: 'get_kmeans', argumentsDelta: '{}' },
        { type: 'finish', reason: { kind: 'tool-calls' } },
      ],
      text('done'),
    ],
    { fullTools: true, noScriptTools: true },
  )
  try {
    const submitted = harness.agent.send('Compare KMeans and UMAP')
    // Remove both live overlays before the first model response.
    unregisterContextProviders()
    await submitted
    await harness.agent.whenIdle()
    expect(rasters).toEqual([
      [0, 0, 0, 255, 80, 90, 100, 255, 0, 0, 0, 0],
      [0, 0, 0, 0, 174, 199, 232, 255, 0, 0, 0, 0],
    ])
    expect(legend).toEqual(['#1 (1 px)'])
    const request = harness.calls[1]!
    const results = request.messages.flatMap((m) =>
      m.role === 'tool' ? [JSON.parse(m.content)] : [],
    )
    const figures = harness.agent.snapshot().figures!
    expect(figures.map((f) => f.sourceTool)).toEqual(['get_umap', 'get_kmeans'])
    expect(results[1]).toMatchObject({ imageAttached: false })
    expect(results[1]).not.toHaveProperty('figure')
    expect(results[2].figure).toContain('KMeans overlay (k=2)')
    expect([results[0].figure, results[2].figure]).toEqual(figures.map(figureMarkdown))
    for (const ref of figures.map(figureMarkdown)) {
      expect(request.system).not.toContain(ref)
      expect(request.messages.some((m) => m.role === 'tool' && m.imageNote?.includes(ref))).toBe(
        true,
      )
    }
  } finally {
    await harness.dispose()
  }
})
