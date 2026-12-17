import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLockedAgent, toolCall, text, type LockedAgent } from '../../../__tests__/lockedAgent'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '../../../bridge/analysisContext'
import { setAgentDataset } from '../../../bridge/datasetBinding'
import { mzAxisRef, dataModeRef, ionDims } from '@/services/zarr/zarrSharedState'
import * as ionReader from '@/services/zarr/ionRead'
import * as ionRasters from '../../tool-ion-image/render'
import * as ionImage from '../../tool-ion-image'
import type { IonScene, IonViewport } from '@/features/vizworkbench/utils/ionScene'
import type { GenerateOptions, ToolImage } from '../../llm'
import { parseEvent, type Session } from '../../session'
import { currentFrame, restoreFrame, setDisplay, type Recipe } from '../view'
import { savedSource } from '../stored'
import * as rendering from '../render'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const matrix = new Float32Array([0, 1, 2, 3])
const page: IonViewport = {
  identity: 'scene-1',
  width: 500,
  height: 500,
  zoom: 2,
  panX: -250,
  panY: -250,
  scene: {
    matrix,
    matrixCols: 2,
    matrixRows: 2,
    displayMin: 0,
    displayMax: 3,
    colormap: 'viridis',
    intensityScale: 'linear',
    gamma: 1,
    overlayData: null,
    overlayWidth: 0,
    overlayHeight: 0,
    roiMask: new Uint8Array([1, 1, 0, 1]),
  },
}
const tool = 'operate_ion_view'
const capture = { type: 'capture' }
/** A capture is saved like any figure. Read its fig-N from the request's figure lines. */
const draftOf = (message: GenerateOptions['messages'][number] | undefined) =>
  message?.role === 'tool' ? message.imageNote?.match(/fig-\d+/)?.[0] : undefined
const mark = { type: 'mark', shape: 'rectangle', label: 'A', box: [350, 350, 650, 650] }
let harness: LockedAgent
let frames: Recipe[]
let scenes: IonScene[]
const dispose = vi.fn()

function runArgs(args: unknown) {
  return harness.ctx.tools.execute({
    name: tool,
    callId: 'test',
    signal: new AbortController().signal,
    arguments: args,
  })
}

function run(actions: unknown[], source = 'current') {
  return runArgs({ actions, source })
}

beforeEach(async () => {
  setAgentDataset('ion-test', true)
  localStorage.setItem(
    'assistant_connection',
    JSON.stringify({
      endpoint: 'anthropic',
      baseUrl: 'https://llm.test',
      apiKey: 'fake',
      model: 'm',
    }),
  )
  registerContextProviders({
    selectedIon: () => ({ matrix, width: 2, height: 2, mz: 885.55, tolerance: 0.01 }),
    ionViewport: () => page,
  })
  frames = []
  scenes = []
  vi.spyOn(rendering, 'createViewRenderer').mockReturnValue({
    dispose,
    async export(scene, view, size, label) {
      scenes.push(scene)
      frames.push(view as Recipe)
      return { dataUrl: png, width: size, height: size, label, mime: 'image/png' }
    },
  })
})
afterEach(async () => {
  await harness?.dispose()
  unregisterContextProviders()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('ion view', () => {
  it('publishes one action object and runs the example calls shown to the model', async () => {
    harness = await createLockedAgent([], { fullTools: true })
    const tools = harness.ctx.tools.schemas().filter((schema) => schema.name === tool)
    expect(tools).toHaveLength(1)
    const schema = tools[0]!
    expect(schema.parameters).toMatchObject({
      additionalProperties: false,
      required: ['source', 'actions'],
      properties: {
        source: { type: 'string' },
        actions: {
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['type'],
            properties: {
              type: { enum: expect.arrayContaining(['crop', 'capture', 'mark', 'export']) },
              box: { type: 'array', minItems: 4, maxItems: 4 },
            },
          },
        },
      },
    })
    vi.spyOn(ionImage, 'readIon').mockImplementation(async (mz = 100) => ({
      mz,
      tolerance: 0.01,
      label: String(mz),
      width: 2,
      height: 2,
      matrix,
    }))
    const calls = schema.description.match(/\{"source":.*\}/g) ?? []
    expect(calls).toHaveLength(3)
    await harness.dispose()
    harness = await createLockedAgent(
      [...calls.map((call, i) => toolCall(tool, JSON.parse(call), `ex-${i}`)), text('done')],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('Run examples')
    await harness.agent.whenIdle()
    expect(frames).toHaveLength(5)
    for (const call of harness.calls.slice(1)) {
      const result = call.messages[call.messages.length - 1]
      expect(result?.role === 'tool' && !result.isError).toBe(true)
    }
  })

  it('gives a short, actionable first repair for malformed input before opening a view', async () => {
    harness = await createLockedAgent([], { fullTools: true })
    const base = { source: 'current' }
    const cases = [
      [{}, 'Use source "current", "viewport" or an ion fig-N.'],
      [{ actions: [capture] }, 'Use source "current", "viewport" or an ion fig-N.'],
      [{ source: '  ', actions: [capture] }, 'Use source "current", "viewport" or an ion fig-N.'],
      [base, 'Use 1–24 actions'],
      [
        { ...base, actions: [capture], box: mark.box },
        'Move box into a crop, capture or export action.',
      ],
      [{ ...base, actions: [capture], mzs: [500] }, 'Move mzs into an export action.'],
      [{ ...base, actions: [capture], panel: 1 }, 'Remove panel.'],
      [
        { ...base, actions: [{ action: 'crop' }] },
        'actions[0].type is missing. Rename "action" to "type".',
      ],
      [
        { ...base, actions: [capture, { type: 'crop', bbox: mark.box }] },
        'actions[1].bbox (crop) — use box',
      ],
      [
        { ...base, actions: [{ type: 'export', box: [1, 2], bad: 1 }] },
        'actions[0].box (export) — Use [left,top,right,bottom]',
      ],
      [{ ...base, actions: [{ type: 'crop', target: mark.box }] }, 'For coordinates use box.'],
      [{ ...base, actions: [{ type: 'crop', label: 'A' }] }, 'Use target for a marked region'],
      [
        { ...base, actions: [{ type: 'capture', source: 'fig-1' }] },
        'move source outside actions.',
      ],
      [{ ...base, actions: [{ type: 'select_ion' }] }, 'actions[0] (select_ion): Add mz.'],
      [{ ...base, actions: [{ type: 'select_ion', mz: -5 }] }, 'Use a positive number for mz.'],
      [
        { ...base, actions: [{ type: 'export', mz: 744.54877 }] },
        'Replace mz with "mzs":[744.54877].',
      ],
      [{ ...base, actions: [{ type: 'export', mzs: [500, '600'] }] }, 'actions[0].mzs[1] (export)'],
      [
        { ...base, actions: [{ type: 'export', mzs: [500], tolerance: 0 }] },
        'positive tolerance in Da',
      ],
      [
        { ...base, actions: [{ type: 'export', name: 'test', mystery: true }] },
        'remove this unsupported field.',
      ],
      [{ ...base, actions: Array(5).fill(capture) }, 'Requested 5 images. Keep at most 4'],
    ] as const
    for (const [args, hint] of cases) {
      const result = await runArgs(args)
      expect(result.error?.code).toBe('INVALID_ARGS')
      expect(result.content).toContain(hint)
      expect(result.content).not.toMatch(/additionalProperties|invalid arguments|oneOf|;|\n/)
      expect(result.content.length).toBeLessThan(130)
    }
    expect(rendering.createViewRenderer).not.toHaveBeenCalled()
  })

  it('previews a box and compares the same area across raw ions without moving the overview', async () => {
    const mzs = [744.54877, 834.52338]
    vi.spyOn(ionImage, 'readIon').mockImplementation(async (mz = 100) => ({
      mz,
      tolerance: 0.01,
      label: String(mz),
      width: 2,
      height: 2,
      matrix: new Float32Array(4).fill(mz === mzs[0] ? 100 : 800),
    }))
    harness = await createLockedAgent([], { fullTools: true })
    const box = [0, 0, 500, 1000]
    const result = await run([
      { type: 'trim' },
      { type: 'mark', label: 'A', box },
      { type: 'capture', box, padding: 0 },
      { type: 'export', box, padding: 0, mzs },
      { type: 'export' },
    ])
    expect(result.isError).toBe(false)
    expect(frames).toHaveLength(4)
    expect(frames[0]?.window).toMatchObject({ left: 0, top: 0, width: 1, height: 2 })
    for (const [i, mz] of mzs.entries()) {
      expect(frames[i + 1]?.window).toEqual(frames[0]?.window)
      expect(frames[i + 1]?.source).toMatchObject({ mz })
      expect(frames[i + 1]?.display).toMatchObject({ displayMin: 0, displayMax: 800 })
    }
    expect(frames[3]?.window).toMatchObject({ left: 0, top: 0, width: 2, height: 2 })
    expect(frames[3]?.marks).toMatchObject([{ label: 'A', shape: 'rectangle' }])
  })

  it('explains which region argument to fix and rejects misplaced fields before rendering', async () => {
    harness = await createLockedAgent([], { fullTools: true })
    const box = mark.box
    const cases = [
      [{ type: 'crop' }, 'Missing region'],
      [{ type: 'crop', box, target: 'A' }, 'Received both box and target'],
      [{ type: 'crop', box, padding: 8 }, '0.08 for 8%'],
      [{ type: 'fit_region', target: 'B' }, '["A"]'],
      [{ type: 'export', padding: 0.1 }, 'Omit padding'],
      [{ type: 'trim', box }, 'export'],
      [{ type: 'select_ion', mz: 500, box }, 'export'],
      [{ type: 'crop', box, mzs: [500, 600] }, 'export'],
      [{ type: 'arrow', point: [500, 500], pixel: [0, 0] }, 'one arrow tip'],
      [{ type: 'arrow', pixel: [8, 2] }, 'zero-based pixel'],
      [{ type: 'set_display', range: [4, 2] }, 'min < max'],
      [{ type: 'zoom', factor: 0.5 }, 'factor 1–40'],
      [{ type: 'mark', label: 'A', box }, 'Use a new label'],
      [{ type: 'export', mzs: [500, -1] }, 'mzs[1]'],
    ] as const
    for (const [action, hint] of cases) {
      const result = await run([mark, capture, action])
      expect(result.error?.code).toBe('INVALID_ARGS')
      expect(result.content).toContain(`actions[2] (${action.type})`)
      expect(result.content).toContain(hint)
      expect(result.content).not.toContain('additionalProperties')
    }
    expect((await run([{ type: 'crop', target: 'A' }])).content).toContain(
      'Replace target with box',
    )
    expect(rendering.createViewRenderer).not.toHaveBeenCalled()
    const corrected = await run([
      mark,
      { type: 'arrow', point: [500, 500], label: 'tip' },
      { type: 'label', point: [400, 400], label: 'text' },
      { type: 'capture', target: 'A' },
      { type: 'export' },
    ])
    expect(corrected.isError).toBe(false)
    expect(corrected.content).toContain('available targets ["A"], other marks ["tip","text"]')
    expect(frames[0]?.window?.target).toBe('A')
    expect(frames[1]?.window?.target).toBeUndefined()
  })

  it('keeps the submitted ion and its ROI through a switch, then follows the next question', async () => {
    const next = new Float32Array([8, 7, 6, 5])
    harness = await createLockedAgent(
      [
        async function* () {
          registerContextProviders({
            selectedIon: () => ({ matrix: next, width: 2, height: 2, mz: 700, tolerance: 0.1 }),
            ionViewport: () => ({
              ...page,
              identity: 'scene-2',
              zoom: 1,
              panX: 0,
              panY: 0,
              scene: { ...page.scene, matrix: next, roiMask: null },
            }),
          })
          yield* toolCall('get_ion', { withImage: false })
        },
        toolCall('get_page', { withImage: false }, 'p'),
        toolCall(tool, { source: 'current', actions: [capture] }, 'a'),
        async function* (request) {
          const handle = draftOf(request.messages[request.messages.length - 1])
          yield* toolCall(
            tool,
            { source: handle ?? 'missing', actions: [mark, { type: 'export' }] },
            'b',
          )
        },
        toolCall(
          tool,
          { source: 'fig-2', actions: [{ type: 'fit_region', target: 'A' }, { type: 'export' }] },
          'c',
        ),
        toolCall(tool, { source: 'viewport', actions: [capture] }, 'd'),
        text('done'),
        toolCall(tool, { source: 'current', actions: [capture] }, 'e'),
        text('done'),
      ],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('mark the original')
    await harness.agent.whenIdle()
    for (const call of [1, 2]) {
      const messages = harness.calls[call]!.messages
      const result = messages[messages.length - 1]
      expect(result?.role === 'tool' && result.content).toContain('885.55')
      expect(result?.role === 'tool' && result.content).toContain('0.01')
    }
    expect(frames).toHaveLength(4)
    for (const scene of scenes) {
      expect(scene.matrix).toBe(matrix)
      expect(scene.roiMask).toBe(page.scene.roiMask)
    }
    expect(frames[1]?.marks[0]?.label).toBe('A')
    expect(frames[2]?.camera.zoom).toBeGreaterThan(2)
    expect(frames[3]?.camera.zoom).toBe(2)
    expect(JSON.stringify(await harness.storages[0]!.storage.read())).not.toContain('"matrix":')
    await harness.agent.send('use my new selection')
    await harness.agent.whenIdle()
    expect(scenes[4]?.matrix).toBe(next)
    expect(frames[4]?.source).toMatchObject({ mz: 700, tolerance: 0.1 })
  })

  it('preserves the original m/z and window on regeneration and rejects a reloaded dataset', async () => {
    const read = vi.spyOn(ionImage, 'readIon').mockResolvedValue({
      width: 2,
      height: 2,
      matrix,
      mz: 885.55,
      tolerance: 0.01,
      label: 'raw',
    })
    harness = await createLockedAgent(
      [text('first'), toolCall(tool, { source: 'current', actions: [capture] }), text('again')],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('original')
    await harness.agent.whenIdle()
    registerContextProviders({
      selectedIon: () => ({ matrix, width: 2, height: 2, mz: 885.55, tolerance: 0.15 }),
    })
    await harness.agent.regenerate()
    await harness.agent.whenIdle()
    expect(read).toHaveBeenCalledWith(885.55, 0.01, expect.any(AbortSignal))
    expect(frames[0]?.source).toMatchObject({ mz: 885.55, tolerance: 0.01 })
    const binding = harness.ctx.analysisBinding.capture()
    setAgentDataset('ion-test', true)
    expect(() => harness.ctx.analysisBinding.assert(binding, tool)).toThrow(/dataset changed/)
  })

  it('round trips session figure handles through the real agent and saves drafts as figures', async () => {
    harness = await createLockedAgent(
      [
        toolCall(tool, { source: 'current', actions: [capture] }),
        async function* (request) {
          const handle = draftOf(request.messages[request.messages.length - 1])
          yield* toolCall(
            tool,
            {
              source: handle ?? 'missing',
              actions: [
                mark,
                { type: 'export', name: 'overview' },
                { type: 'fit_region', target: 'A' },
                { type: 'export', name: 'detail', width: 640, includeMarks: false },
              ],
            },
            'c2',
          )
        },
        toolCall(
          tool,
          {
            source: 'fig-2',
            actions: [
              { type: 'set_display', gamma: 2 },
              { type: 'fit_region', target: 'A' },
              { type: 'export' },
            ],
          },
          'c3',
        ),
        text('ok'),
      ],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('Show the selected area')
    await harness.agent.whenIdle()
    const figures = harness.agent.snapshot().figures
    expect(figures).toHaveLength(4)
    const observed = harness.calls[1]?.messages.find((m) => m.role === 'tool')
    expect(observed).toMatchObject({ images: [png] })
    expect(observed).not.toHaveProperty('attachments')
    const retained = harness.calls[2]?.messages.find((m) => m.role === 'tool')
    expect(retained).toEqual(observed)
    expect(figures?.[1]?.parent).toBe('fig-1')
    expect(figures?.[3]?.parent).toBe('fig-2')
    expect(JSON.stringify(await harness.storages[0]!.storage.read())).not.toContain(png)
    for (const scene of scenes) {
      expect(scene.matrix).toBe(matrix)
      expect(scene.roiMask).toBe(page.scene.roiMask)
    }
    expect(figures?.[3]?.label).toContain('885.55 ± 0.01 Da')
    expect(figures?.[0]).toMatchObject({ width: 512 })
    expect(figures?.[0]).not.toHaveProperty('overview')
    expect(figures?.[1]).toMatchObject({ label: 'overview', width: 1024, overview: true })
    expect(figures?.[2]).toMatchObject({ label: 'detail', width: 640 })
    expect(frames.map((frame) => frame.marks.length)).toEqual([0, 1, 0, 1])
    expect(frames[1]?.camera.zoom).toBe(2)
    expect(frames[2]?.camera.zoom).toBeGreaterThan(2)
    expect(frames[3]?.camera).toEqual(frames[2]?.camera)
    expect(frames[3]?.display.gamma).toBe(2)
    expect(frames[3]).not.toHaveProperty('scene')
    expect(page.scene.gamma).toBe(1)
    expect(page.zoom).toBe(2)
    expect(dispose).toHaveBeenCalledTimes(3)
  })

  it('reuses the actual m/z, tolerance, bounds and joint p99 of an individual batch figure', async () => {
    const axis = mzAxisRef.value,
      mode = dataModeRef.value,
      dims = ionDims.value
    try {
      mzAxisRef.value = new Float64Array([478.2907, 790.5337])
      dataModeRef.value = 'continuous'
      ionDims.value = { width: 2, height: 2 }
      registerContextProviders({ acquiredMask: () => new Uint8Array([0, 1, 0, 1]) })
      const read = vi
        .spyOn(ionReader, 'readIonImage')
        .mockImplementation(async (index, tolerance) => ({
          index,
          tolerance,
          mz: mzAxisRef.value![index]!,
          matrix: new Float32Array(4).fill(index ? 800 : 100),
        }))
      const render = vi.spyOn(ionRasters, 'renderIonImages').mockImplementation((images) => ({
        images: images.map(({ label }) => ({
          label,
          dataUrl: png,
          mime: 'image/png',
          width: 320,
          height: 640,
        })),
        description: 'batch',
      }))
      harness = await createLockedAgent(
        [
          toolCall('get_ion_image_by_mzs', { mzs: [478.29, 790.53], tolerance: 0.02 }),
          toolCall(tool, { source: 'fig-1', actions: [mark, { type: 'export' }] }, 'c2'),
          text('done'),
        ],
        { fullTools: true, noScriptTools: true },
      )
      await harness.agent.send('Locate A in the first ion')
      await harness.agent.whenIdle()
      expect(render).toHaveBeenCalledOnce()
      expect(read.mock.calls.map(([index, tolerance]) => [index, tolerance])).toEqual([
        [0, 0.02],
        [1, 0.02],
        [0, 0.02],
      ])
      expect(frames[0]).toMatchObject({
        source: { kind: 'ion', mz: 478.2907, tolerance: 0.02 },
        display: { displayMin: 0, displayMax: 800, colormap: 'viridis' },
        window: { left: 1, top: 0, width: 1, height: 2 },
      })
      expect(harness.agent.snapshot().figures?.[2]?.label).toContain('478.2907')
    } finally {
      mzAxisRef.value = axis
      dataModeRef.value = mode
      ionDims.value = dims
    }
  })

  it('keeps one coordinate frame and shared scale across ions, numbering drafts with the figures', async () => {
    vi.spyOn(ionImage, 'readIon').mockImplementation(async (mz = 100) => ({
      mz,
      tolerance: 0.01,
      label: String(mz),
      width: 2,
      height: 2,
      matrix: new Float32Array(4).fill(mz),
    }))
    harness = await createLockedAgent(
      [
        toolCall(tool, {
          source: 'current',
          actions: [
            { type: 'trim' },
            capture,
            { ...mark, box: [0, 0, 500, 1000] },
            { type: 'export', mzs: [100, 500], target: 'A', padding: 0 },
          ],
        }),
        toolCall(tool, { source: 'fig-3', actions: [capture] }, 'c2'),
        text('done'),
      ],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('Compare the same area')
    await harness.agent.whenIdle()
    const figures = harness.agent.snapshot().figures
    expect(figures).toHaveLength(4)
    expect(figures?.[2]?.label).toContain('500 ± 0.01')
    expect(harness.calls[1]?.messages.find((m) => m.role === 'tool')?.images).toHaveLength(3)
    const nextResults = harness.calls[2]!.messages.filter((m) => m.role === 'tool')
    expect(nextResults[0]).toEqual(harness.calls[1]?.messages.find((m) => m.role === 'tool'))
    expect(nextResults[0]?.imageNote).toContain('[Attached below in order: fig-1, fig-2, fig-3]')
    expect(nextResults[1]?.images).toHaveLength(1)
    expect(frames).toHaveLength(4)
    for (const frame of frames.slice(1)) {
      expect(frame.window).toMatchObject({ left: 0, top: 0, width: 1, height: 2, target: 'A' })
      expect(frame.display).toMatchObject({ displayMin: 0, displayMax: 500 })
    }
    expect(frames[3]?.source).toEqual(frames[2]?.source)
  })

  it('discards late PNG data on stop', async () => {
    let finish!: (image: ToolImage) => void
    const pending = new Promise<ToolImage>((resolve) => {
      finish = resolve
    })
    const encode = vi.fn(() => pending)
    vi.mocked(rendering.createViewRenderer).mockReturnValue({
      dispose,
      export: encode,
    })
    harness = await createLockedAgent(
      [toolCall(tool, { source: 'current', actions: [mark, capture] })],
      {
        fullTools: true,
      },
    )
    await harness.agent.send('Capture')
    await vi.waitFor(() => expect(encode).toHaveBeenCalled())
    harness.agent.stop()
    finish({ dataUrl: png, width: 500, height: 500, mime: 'image/png' })
    await harness.agent.whenIdle()
    expect(harness.agent.snapshot().figures).toEqual([])
    expect(dispose).toHaveBeenCalled()
  })

  it('switches to the matched raw ion, drops page layers and re-reads the source on continuation', async () => {
    const raw = new Float32Array([2, 3, 4, 1])
    const read = vi.spyOn(ionImage, 'readIon').mockResolvedValue({
      width: 2,
      height: 2,
      matrix: raw,
      mz: 455.501,
      tolerance: 0.02,
      label: 'matched',
    })
    harness = await createLockedAgent(
      [
        toolCall(tool, {
          source: 'current',
          actions: [mark, { type: 'select_ion', mz: 455.5, tolerance: 0.02 }, { type: 'export' }],
        }),
        toolCall(tool, { source: 'fig-1', actions: [{ type: 'fit_region', target: 'A' }] }, 'next'),
        text('done'),
      ],
      { fullTools: true },
    )
    await harness.agent.send('Select and mark')
    await harness.agent.whenIdle()
    expect(read).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenLastCalledWith(455.501, 0.02, expect.any(AbortSignal))
    expect(harness.agent.snapshot().figures?.[0]?.label).toContain('455.501 ± 0.02 Da')
    expect(frames[1]?.marks).toEqual(frames[0]?.marks)
    expect(scenes[1]?.matrix).toBe(raw)
    expect(scenes[1]?.roiMask).toBeUndefined()
    expect(scenes[1]?.displayMax).toBeUndefined()
  })

  it('reopens drafts and figures from the log after the conversation is reopened', async () => {
    const read = vi.spyOn(ionImage, 'readIon').mockResolvedValue({
      width: 2,
      height: 2,
      matrix: new Float32Array([2, 3, 4, 1]),
      mz: 455.501,
      tolerance: 0.02,
      label: 'matched',
    })
    harness = await createLockedAgent(
      [
        toolCall(tool, {
          source: 'current',
          actions: [
            { type: 'select_ion', mz: 455.5, tolerance: 0.02 },
            mark,
            capture,
            { type: 'export' },
          ],
        }),
        text('first'),
        async function* (request) {
          const handle = draftOf(request.messages.find((m) => m.role === 'tool'))
          yield* toolCall(
            tool,
            {
              source: handle ?? 'missing',
              actions: [{ type: 'fit_region', target: 'A' }, capture],
            },
            'c2',
          )
        },
        toolCall(
          tool,
          { source: 'fig-1', actions: [{ type: 'fit_region', target: 'A' }, { type: 'export' }] },
          'c3',
        ),
        text('second'),
      ],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('Mark A')
    await harness.agent.whenIdle()
    const storage = harness.storages[0]!.storage
    await harness.agent.newConversation()
    await harness.agent.openConversation(storage.id)
    await harness.agent.send('Zoom into A again')
    await harness.agent.whenIdle()
    const results = (await storage.read())
      .flatMap((batch) => batch.events.map(parseEvent))
      .flatMap((event) =>
        event.type === 'message' && event.message.role === 'tool' ? [event.message] : [],
      )
    expect(results.map((message) => message.isError)).toEqual([false, false, false])
    expect(results[0]).toMatchObject({
      attachments: [
        { view: { type: 'recipe', datasetId: 'ion-test' } },
        { view: { type: 'recipe', datasetId: 'ion-test' } },
      ],
    })
    expect(results[0]).not.toHaveProperty('views')
    expect(read).toHaveBeenCalledTimes(3)
    for (const frame of frames.slice(2)) {
      expect(frame.source).toMatchObject({ kind: 'ion', mz: 455.501, tolerance: 0.02 })
      expect(frame.marks).toEqual(frames[0]?.marks)
      expect(frame.camera.zoom).toBeGreaterThan(1)
    }
    expect(harness.agent.snapshot().figures).toHaveLength(4)
  })

  it('reopens one montage panel on the shared grid and scale', async () => {
    const axis = mzAxisRef.value,
      mode = dataModeRef.value,
      dims = ionDims.value
    try {
      mzAxisRef.value = new Float64Array([100, 200, 300, 400, 500])
      dataModeRef.value = 'continuous'
      ionDims.value = { width: 2, height: 2 }
      registerContextProviders({ acquiredMask: () => new Uint8Array([0, 1, 0, 1]) })
      vi.spyOn(ionReader, 'readIonImage').mockImplementation(async (index, tolerance) => ({
        index,
        tolerance,
        mz: mzAxisRef.value![index]!,
        matrix: new Float32Array(4).fill((index + 1) * 100),
      }))
      const render = vi
        .spyOn(ionRasters, 'renderIonImages')
        .mockImplementation((images, options) => ({
          images: (options.layout === 'montage' ? images.slice(0, 1) : images).map(({ label }) => ({
            label,
            dataUrl: png,
            mime: 'image/png',
            width: 320,
            height: 640,
          })),
          description: 'batch',
        }))
      harness = await createLockedAgent(
        [
          toolCall('get_ion_image_by_mzs', { mzs: [100, 200, 300, 400, 500], tolerance: 0.02 }),
          toolCall(tool, { source: 'fig-1', actions: [{ type: 'export' }] }, 'c2'),
          toolCall(tool, { source: 'fig-1', panel: 3, actions: [{ type: 'export' }] }, 'c3'),
          text('done'),
        ],
        { fullTools: true, noScriptTools: true },
      )
      await harness.agent.send('Show the third panel')
      await harness.agent.whenIdle()
      expect(render.mock.calls[0]?.[1].layout).toBe('montage')
      const refused = harness.calls[2]?.messages.find((m) => m.role === 'tool' && m.isError)
      expect(refused?.role === 'tool' && refused.content).toContain(
        'fig-1 is a montage. Pass panel: #1 m/z 100, #2 m/z 200, #3 m/z 300',
      )
      expect(frames).toHaveLength(1)
      expect(frames[0]).toMatchObject({
        source: { kind: 'ion', mz: 300, tolerance: 0.02 },
        display: { displayMin: 0, displayMax: 500, colormap: 'viridis' },
        window: { left: 1, top: 0, width: 1, height: 2 },
      })
    } finally {
      mzAxisRef.value = axis
      dataModeRef.value = mode
      ionDims.value = dims
    }
  })

  it('reopens a get_ion image as its raw ion on the whole grid', async () => {
    vi.spyOn(ionRasters, 'renderIonImages').mockImplementation((images) => ({
      images: images.map(({ label }) => ({
        label,
        dataUrl: png,
        mime: 'image/png',
        width: 320,
        height: 320,
      })),
      description: 'page',
    }))
    const read = vi.spyOn(ionImage, 'readIon').mockResolvedValue({
      width: 2,
      height: 2,
      matrix,
      mz: 885.55,
      tolerance: 0.01,
      label: 'raw',
    })
    harness = await createLockedAgent(
      [
        toolCall('get_ion', {}),
        toolCall(tool, { source: 'fig-1', actions: [{ type: 'export' }] }, 'c2'),
        text('done'),
      ],
      { fullTools: true, noScriptTools: true },
    )
    await harness.agent.send('Zoom the selected ion')
    await harness.agent.whenIdle()
    expect(read).toHaveBeenCalledWith(885.55, 0.01, expect.any(AbortSignal))
    expect(frames[0]).toMatchObject({
      source: { kind: 'ion', mz: 885.55, tolerance: 0.01 },
      display: { displayMin: 1, displayMax: 3 },
      window: { left: 0, top: 0, width: 2, height: 2 },
    })
  })

  it('names the reason when a saved source cannot be reopened', () => {
    const raster = (datasetId: string, ...mzs: number[]) => ({
      type: 'raster',
      datasetId,
      cols: 2,
      rows: 2,
      bounds: { left: 0, top: 0, width: 2, height: 2 },
      colormap: 'viridis',
      scale: 'linear',
      gamma: 1,
      panels: mzs.map((mz, i) => ({ panel: i + 1, mz, tolerance: mz && 0.01, range: [0, 1] })),
    })
    const figure = (id: string, view?: unknown) => ({
      type: 'message',
      message: {
        role: 'tool',
        content: '',
        attachments: [{ id, mime: 'image/png', bytes: 1, label: 'KMeans', view }],
      },
    })
    const session = {
      events: [
        figure('a'),
        figure('b', raster('ion-test', 100, 200)),
        figure('c', raster('other', 100)),
        figure('d', { type: 'raster' }),
        figure('e', raster('ion-test', 0)),
      ],
    } as unknown as Session
    const open = (handle: string, panel?: number) => () => savedSource(session, handle, panel)
    expect(open('fig-9')).toThrow('fig-9 is not in Session figures.')
    expect(open('fig-1')).toThrow('fig-1 (KMeans) has no saved ion view')
    expect(open('fig-2')).toThrow('fig-2 is a montage. Pass panel: #1 m/z 100, #2 m/z 200.')
    expect(open('fig-2', 2)().source).toMatchObject({ kind: 'ion', mz: 200 })
    expect(open('fig-3')).toThrow('fig-3 was made on another dataset.')
    expect(open('fig-4')).toThrow('fig-4 has an unreadable saved view.')
    expect(open('fig-5', 1)).toThrow('panel applies only to a montage fig-N.')
    expect(open('fig-5')().source).toEqual({ kind: 'tic', label: 'TIC' })
    expect(open('view-3-0-1')).toThrow('view-3-0-1 is not in Session figures.')
  })

  it('reports the failing action, normalized bounds, and empty dimensions before encoding', async () => {
    registerContextProviders({
      ionViewport: () => ({ ...page, width: 1024, height: 252, zoom: 1, panX: 0, panY: 0 }),
    })
    harness = await createLockedAgent([], { fullTools: true })
    const margin = { ...mark, box: [10, 250, 200, 650] }
    const failed = await run([capture, margin], 'viewport')
    expect(failed.error?.code).toBe('INVALID_ARGS')
    expect(failed.content).toContain('actions[1] (mark)')
    expect(failed.content).toContain('[BOX_OUTSIDE]')
    expect(failed.content).toContain('[10,250,200,650]')
    expect(failed.content).toContain('grid [386.719')
    expect((await run([{ type: 'crop', box: [250, 300, 250, 600] }])).content).toContain(
      'zero width',
    )
    expect((await run([{ type: 'export', box: [0, 50, 800, 50] }])).content).toContain(
      'zero height',
    )
    expect((await run([{ ...mark, box: [3, 4] }])).content).toContain('actions[0].box')
    expect((await run([{ type: 'arrow', point: [4] }])).content).toContain('actions[0].point')
    expect((await run([{ type: 'unknown' }])).content).toContain('actions[0].type')
    expect(frames).toHaveLength(0)
    const current = await run([margin, capture])
    expect(current.isError).toBe(false)
    expect(current.content).toContain('[0,0,1000,1000]')
    expect(frames[0]?.marks[0]?.points[0]?.x).toBeCloseTo(0.02)
    expect((await run([{ ...mark, box: [20, 200, 500, 660] }, capture], 'viewport')).isError).toBe(
      false,
    )
    expect(frames[1]?.marks[0]?.points[0]?.x).toBe(0)
  })

  it('only computes full annotation signatures for guards that depend on rank order', async () => {
    const order = vi.fn(() => 1)
    registerContextProviders({
      annotations: () => ({ count: 5, rows: () => [], orderSignature: order }),
    })
    harness = await createLockedAgent([], { fullTools: true })
    const binding = harness.ctx.analysisBinding.capture()
    order.mockClear()
    for (const name of [
      undefined,
      'get_pixel_spectrum',
      'get_kmeans',
      'get_ion',
      tool,
      'get_dataset',
      'list_files',
      'pubmed_search',
    ])
      harness.ctx.analysisBinding.assert(binding, name)
    expect(order).not.toHaveBeenCalled()
    order.mockReturnValue(2)
    expect(() => harness.ctx.analysisBinding.assert(binding, 'get_ion_image_by_ranks')).toThrow(
      /ranks changed/,
    )
  })

  it('rejects expired views, invalid action arguments and oversize batches before exporting', async () => {
    harness = await createLockedAgent([], { fullTools: true })
    for (const args of [
      { actions: [capture] },
      { source: 'fig-1', actions: [capture] },
      { source: 'current', actions: [] },
      { source: 'current', actions: [{ type: 'zoom', dx: 3 }] },
      { source: 'current', actions: [{ type: 'set_display', range: [3, 0] }] },
      { source: 'current', actions: Array(5).fill(capture) },
    ]) {
      const result = await harness.ctx.tools.execute({
        name: tool,
        callId: 't',
        signal: new AbortController().signal,
        arguments: args,
      })
      expect(result.isError).toBe(true)
    }
    expect(frames).toEqual([])
  })
  it('rejects changed layers and keeps TIC and composites distinct from a single ion', async () => {
    const original = currentFrame()
    expect(original.view.source).toMatchObject({ kind: 'page', mz: 885.55, tolerance: 0.01 })
    registerContextProviders({ ionViewport: () => ({ ...page, identity: 'scene-2' }) })
    await expect(restoreFrame(original.view, new AbortController().signal)).rejects.toThrow(
      /layers changed/,
    )
    registerContextProviders({
      selectedIon: () => ({ matrix, width: 2, height: 2, mz: 0, tolerance: 0 }),
    })
    expect(currentFrame().view.source.label).toMatch(/^TIC/)
    const channels = [{ mz: 412.3, matrix, color: { r: 255, g: 0, b: 0 }, opacity: 1 }]
    registerContextProviders({
      ionViewport: () => ({ ...page, scene: { ...page.scene, channelsMode: true, channels } }),
    })
    const composite = currentFrame()
    expect(composite.view.source.label).toContain('composite m/z 412.3')
    expect(() => setDisplay(composite, { type: 'set_display', gamma: 2 })).toThrow(/composite/)
  })
})
