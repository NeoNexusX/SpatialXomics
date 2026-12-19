import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAgentDataset } from '../../../bridge/datasetBinding'
import {
  createLockedAgent,
  fail,
  storedEvents,
  text,
  toolCall,
  type LockedAgent,
  type ScriptStep,
} from '../../../__tests__/lockedAgent'
import { LlmCode, type GenerateOptions, type StreamChunk, type ToolImage } from '../../llm'
import { toModelMessages } from '../../llm-anthropic'
import { defineTool } from '../../tools'
import { saveImage } from '../../attachments'
import { parseEvent } from '../../session/schema'

const png = (n: number) => 'data:image/png;base64,' + btoa('\x89PNG\r\n\x1a\n' + n)
const upload = 'data:image/webp;base64,UklGRg=='
const picture = (n: number): ToolImage => ({
  mime: 'image/png',
  width: 200,
  height: 100,
  label: 'm/z ' + n,
  view: { type: 'raster', panels: [{ mz: n }] },
  dataUrl: png(n),
  cleanDataUrl: png(-n),
})
const pixels = (call: GenerateOptions) =>
  call.messages.flatMap((m) => (m.role === 'assistant' ? [] : (m.images ?? [])))
const lastMessage = ({ messages }: GenerateOptions) => messages[messages.length - 1]
const read = (figures: string[]) => toolCall('view_figures', { figures })
const draw = (start: number, count: number) => toolCall('draw', { start, count })
let h: LockedAgent

async function setup(script: ScriptStep[]) {
  h = await createLockedAgent(script, { fullTools: true })
  h.ctx.tools.register(
    defineTool({
      name: 'draw',
      description: 'Test images',
      parameters: {
        start: { type: 'integer', required: true },
        count: { type: 'integer', required: true },
      },
      execute: async ({ start, count }) =>
        Array.from({ length: count }, (_, i) => picture(start + i)),
      output: { render: () => 'Marked images', images: (_, images) => images },
    }),
  )
  await h.agent.ready()
}

async function send(prompt: string, images?: string[]) {
  expect(await h.agent.send(prompt, images)).toBe(true)
  await h.agent.whenIdle()
}
const events = async () => (await storedEvents(h)).map(parseEvent)

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(
    'assistant_connection',
    JSON.stringify({
      endpoint: 'anthropic',
      baseUrl: 'https://llm.test',
      apiKey: 'k',
      model: 'm',
    }),
  )
  setAgentDataset('dataset-a', true)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await h?.dispose()
})

const blocks = (call: GenerateOptions) =>
  toModelMessages(call.messages).flatMap(({ role, content }) =>
    content.map((block) => ({ role, block })),
  )

/** Later requests begin with exactly the blocks of the earlier one. */
function expectAppendOnly(calls: GenerateOptions[]) {
  for (let i = 1; i < calls.length; i++) {
    expect(calls[i]!.system).toEqual(calls[0]!.system)
    expect(calls[i]!.tools).toEqual(calls[0]!.tools)
    const before = blocks(calls[i - 1]!)
    expect(blocks(calls[i]!).slice(0, before.length)).toEqual(before)
  }
}

describe('conversation images', () => {
  it('rolls back earlier uploads when a later attachment prevents admission', async () => {
    await setup([])
    const storage = h.storages[0]!.storage
    const before = await storage.listArtifacts()
    expect(await h.agent.send('compare', [upload, 'invalid'])).toBe(false)
    expect(await storage.listArtifacts()).toEqual(before)
    expect(h.calls).toHaveLength(0)
  })

  it('keeps uploads needed for a failed log append and releases new tool artifacts on stop', async () => {
    await setup([draw(1, 1)])
    const storage = h.storages[0]!.storage
    vi.spyOn(storage, 'append').mockRejectedValueOnce(new Error('out of space'))
    expect(await h.agent.send('upload', [upload])).toBe(false)
    const pending = await storage.listArtifacts()
    expect(pending).toHaveLength(1)
    await h.agent.retrySave()
    const put = storage.putArtifact.bind(storage)
    vi.spyOn(storage, 'putArtifact').mockImplementation(async (blob) => {
      const id = await put(blob)
      if (blob.type === 'text/plain') h.agent.stop()
      return id
    })
    await send('draw')
    expect(await storage.listArtifacts()).toEqual(pending)
    expect(h.agent.snapshot().figures).toHaveLength(0)
  })

  it('does not put figures from a discarded answer into a regenerated checkpoint', async () => {
    await setup([draw(1, 1), text('old'), draw(2, 1), text('new'), text('summary'), text('ok')])
    await send('compare '.repeat(300))
    expect(await h.agent.regenerate()).toBe(true)
    await h.agent.whenIdle()
    await h.agent.compact()
    await send('next')
    const checkpoint = h.calls[h.calls.length - 1]!.messages[0]
    expect(checkpoint).toMatchObject({ content: expect.stringContaining('session-artifact:fig-2') })
    expect(JSON.stringify(checkpoint)).not.toContain('session-artifact:fig-1')
    expect(h.agent.snapshot().figures).toHaveLength(2)
  })

  it('skips visible images across a reopen without adding pixels or image tokens', async () => {
    await setup([
      draw(1, 2),
      text('fig-1 evidence'),
      read([' FIG-2 ', 'upload-1', 'fig-1']),
      toolCall('lookup'),
      text('done'),
    ])
    await send('compare', [upload])
    const original = h.agent.snapshot()
    expect(original.figures).toHaveLength(2)
    await h.agent.newConversation()
    await h.agent.openConversation(original.sessionId)
    await send('inspect again')
    expect(h.agent.snapshot().error).toBeNull()
    const history = [upload, png(1), png(2)]
    expect(h.calls.map(pixels)).toEqual([[upload], history, history, history, history])
    expect(lastMessage(h.calls[3]!)).toMatchObject({
      role: 'tool',
      name: 'view_figures',
      content: 'Already visible at lookup, skipped: fig-2, upload-1, fig-1',
      isError: false,
    })
    expectAppendOnly(h.calls)
    expect(h.agent.snapshot().figures).toEqual(original.figures)
    const wire = JSON.stringify(toModelMessages(h.calls[2]!.messages))
    expect(wire).toContain('![m/z 1](session-artifact:fig-1)')
    expect(wire).toContain('![m/z 2](session-artifact:fig-2)')
    expect(wire).toContain('upload-1')
    expect(wire).toContain('fig-1 evidence')
    const log = await events()
    expect(JSON.stringify(log)).not.toContain('data:image/')
    expect(log.some((e) => e.type === 'image/offload')).toBe(false)
    const inputs = log.flatMap((e) => (e.type === 'attempt/start' ? [e.request.imageContext!] : []))
    expect(inputs[3]?.images.map((item) => item.handle)).toEqual(['upload-1', 'fig-1', 'fig-2'])
    expect(inputs[3]).toEqual(inputs[2])
  })

  it('restores only missing pixels in order and recognizes them at their new position', async () => {
    const handles = ['fig-2', 'fig-3', 'upload-1', 'fig-1']
    await setup([
      draw(1, 2),
      fail(LlmCode.MALFORMED_RESPONSE, 'invalid message_start'),
      text('recovered'),
      draw(3, 1),
      text('third'),
      toolCall('list_figures'),
      read(handles),
      read(handles),
      toolCall('list_figures'),
      text('done'),
    ])
    await send('first', [upload])
    await send('draw a third figure')
    const start = h.calls.length
    const storage = h.storages[0]!.storage
    const reads = vi.spyOn(storage, 'getArtifact')
    await send('compare')
    expect(h.agent.snapshot().error).toBeNull()
    const calls = h.calls.slice(start)
    const restored = [png(3), png(2), upload, png(1)]
    expect(calls.map(pixels)).toEqual([[png(3)], [png(3)], restored, restored, restored])
    expectAppendOnly(calls)
    const [, before, first, repeat, after] = calls.map(lastMessage)
    expect(before).toMatchObject({
      name: 'list_figures',
      content: expect.stringContaining('[visible] ![m/z 3]'),
    })
    expect(before).toMatchObject({ content: expect.stringContaining('[metadata only] ![m/z 1]') })
    expect(before).toMatchObject({ content: expect.stringContaining('[metadata only] upload-1') })
    expect(first).toMatchObject({
      content:
        'Retrieved in order: fig-2, upload-1, fig-1\nAlready visible at lookup, skipped: fig-3',
      images: [png(2), upload, png(1)],
    })
    expect(repeat).toMatchObject({
      content: 'Already visible at lookup, skipped: fig-2, fig-3, upload-1, fig-1',
    })
    expect(after).toMatchObject({ content: expect.stringContaining('[visible] ![m/z 1]') })
    expect(after).toMatchObject({ content: expect.stringContaining('[visible] upload-1') })
    expect(JSON.stringify(after)).not.toContain('[metadata only]')
    const figures = h.agent.snapshot().figures!
    expect(figures).toHaveLength(3)
    // The request encoder still has all three images cached. Only explicit recalls read storage.
    expect(figures.map(({ id }) => reads.mock.calls.filter(([key]) => key === id).length)).toEqual([
      1, 1, 0,
    ])
  })

  it('restores more than twelve figures after their original messages leave the context', async () => {
    const parallel: StreamChunk[] = [1, 5, 9, 13].map((start, index) => ({
      type: 'tool-call-delta',
      index,
      id: 'd' + index,
      name: 'draw',
      argumentsDelta: JSON.stringify({ start, count: start === 13 ? 1 : 4 }),
    }))
    parallel.push({ type: 'finish', reason: { kind: 'tool-calls' } })
    const ids = Array.from({ length: 13 }, (_, i) => i + 1)
    await setup([
      parallel,
      text('report'),
      text('checkpoint'),
      read(ids.map((n) => 'fig-' + n)),
      text('done'),
    ])
    await send('13 images '.repeat(300))
    expect(h.calls.map(pixels)).toEqual([[], ids.map(png)])
    expect(h.agent.snapshot().messages.filter((m) => m.role === 'user')).toHaveLength(1)
    await h.agent.compact()
    await send('all thirteen')
    expect(h.calls[3]!.messages[0]).toMatchObject({
      content: expect.stringContaining('session-artifact:fig-13'),
    })
    expect(pixels(h.calls[3]!)).toEqual([])
    expect(pixels(h.calls[4]!)).toEqual(ids.map(png))
    expect(h.agent.snapshot().figures).toHaveLength(13)
  })

  it('allows another recall after the last visible copy has been offloaded', async () => {
    const badStream = fail(LlmCode.MALFORMED_RESPONSE, 'invalid message_start')
    await setup([
      badStream,
      text('recovered'),
      read(['upload-1']),
      badStream,
      toolCall('list_figures'),
      read(['upload-1']),
      text('done'),
    ])
    await send('original', [upload])
    await send('inspect')
    expect(h.calls.map(pixels)).toEqual([[upload], [], [], [upload], [], [], [upload]])
    expect(lastMessage(h.calls[5]!)).toMatchObject({
      content: expect.stringContaining('[metadata only] upload-1'),
    })
    expect(lastMessage(h.calls[6]!)).toMatchObject({ images: [upload] })
    expect(h.agent.snapshot().figures).toHaveLength(0)
  })

  it('only appends serialized blocks across tools, list queries and user turns', async () => {
    await setup([
      draw(1, 2),
      draw(3, 1),
      toolCall('list_figures', { source: 'draw', offset: 1, limit: 1 }),
      toolCall('list_figures', { kind: 'image', mz: 3 }),
      text('report'),
      text('done'),
    ])
    await send('compare', [upload])
    await send('follow up')
    expect(h.agent.snapshot().error).toBeNull()
    expect(h.calls).toHaveLength(6)
    expect(h.calls[0]!.system).not.toContain('## Session figures')
    expectAppendOnly(h.calls)
    expect(pixels(h.calls[5]!)).toEqual([upload, png(1), png(2), png(3)])
    const lists = h.calls[5]!.messages.filter((m) => m.role === 'tool' && m.name === 'list_figures')
    expect(lists[0]).toMatchObject({ content: expect.stringContaining('next offset 2') })
    expect(lists[0]).toMatchObject({
      content: expect.stringContaining('[visible] ![m/z 2](session-artifact:fig-2)'),
    })
    expect(lists[1]).toMatchObject({ content: expect.stringContaining('Matching images: 1') })
    expect(lists[1]).toMatchObject({ content: expect.stringContaining('session-artifact:fig-3') })
    expect(JSON.stringify(lists)).not.toContain('base64')
  })

  it('finds figures and uploads by words in their metadata', async () => {
    await setup([
      draw(1, 1),
      toolCall('list_figures', { query: 'M/Z 1' }),
      toolCall('list_figures', { query: 'kidney', kind: 'upload' }),
      text('done'),
    ])
    await send('kidney section', [upload])
    const lists = h.calls[3]!.messages.filter((m) => m.role === 'tool' && m.name === 'list_figures')
    expect(lists[0]).toMatchObject({ content: expect.stringContaining('Matching images: 1') })
    expect(lists[0]).toMatchObject({ content: expect.stringContaining('session-artifact:fig-1') })
    expect(lists[1]).toMatchObject({
      content: expect.stringContaining('[visible] upload-1 (turn 1) · asked "kidney section"'),
    })
  })

  it('uses visible pixels without opening the saved file again', async () => {
    await setup([draw(1, 1), text('done'), read(['fig-1']), text('visible')])
    await send('make a figure')
    const storage = h.storages[0]!.storage
    const id = h.agent.snapshot().figures![0]!.id
    await storage.deleteArtifact(id)
    const reads = vi.spyOn(storage, 'getArtifact')
    await send('inspect again')
    expect(reads).not.toHaveBeenCalledWith(id)
    expect(h.calls.slice(2).map(pixels)).toEqual([[png(1)], [png(1)]])
    expect(lastMessage(h.calls[3]!)).toMatchObject({
      isError: false,
      content: 'Already visible at lookup, skipped: fig-1',
    })
  })

  it('reports a missing file when the image is no longer visible', async () => {
    await setup([draw(1, 1), text('done'), read(['fig-1']), text('unavailable')])
    await send('make a figure')
    const storage = h.storages[0]!.storage
    const id = h.agent.snapshot().figures![0]!.id
    await storage.deleteArtifact(id)
    h.ctx.attachments.release(storage)
    await send('inspect missing')
    expect(h.calls.slice(2).map(pixels)).toEqual([[], []])
    expect(JSON.stringify(h.calls[3]!.messages)).toContain('Saved image fig-1 is unavailable')
    const failed = (await events()).find(
      (e) => e.type === 'message' && e.message.role === 'tool' && e.message.isError,
    )
    expect(failed).toBeDefined()
    expect(failed).not.toHaveProperty('archiveId')
    expect(h.agent.snapshot().error).toBeNull()
  })

  it.each([
    ['fig-999'],
    ['upload-0'],
    ['view-1-2'],
    ['fig-1', 'fig-1'],
    ['../file'],
    Array(13).fill('fig-1'),
  ])('rejects invalid handles %s', async (...handles: string[]) => {
    await setup([read(handles), text('done')])
    await send('view')
    expect(h.calls[1]!.messages.find((m) => m.role === 'tool')).toMatchObject({ isError: true })
    expect(pixels(h.calls[1]!)).toEqual([])
  })
})

describe('image limits and recovery', () => {
  it('updates image pressure as soon as a manual compaction removes pixels', async () => {
    await setup([text('ok'), text('summary')])
    await send('look', [upload, upload])
    const before = h.agent.snapshot().pressure!.inputTokens
    await h.agent.compact()
    expect(h.agent.snapshot().pressure!.inputTokens).toBeLessThan(before - 2800)
  })

  it('offloads the oldest images in batches once a request exceeds the limit', async () => {
    await setup([text('first'), text('second')])
    // Keep test blobs tiny while simulating three 8 MiB uploads.
    vi.spyOn(h.ctx.attachments, 'save').mockImplementation(async (storage, url, meta) => ({
      ...(await saveImage(storage, url, meta)),
      bytes: 8 * 1024 * 1024,
    }))
    await send('large images', [png(1), png(2), png(3)])
    await send('again')
    expect(h.calls.map(pixels)).toEqual([[png(3)], [png(3)]])
    expectAppendOnly(h.calls)
    const offloads = (await events()).filter((e) => e.type === 'image/offload')
    expect(offloads).toHaveLength(1)
    expect(offloads[0]).toMatchObject({ reason: 'limit', targets: [{ index: 0 }, { index: 1 }] })
    expect(JSON.stringify(h.calls[0]!.messages)).toContain('upload-1 (turn 1) · metadata only here')
  })

  it('keeps identical pixels for ordinary retries and the next user turn', async () => {
    await setup([draw(1, 2), fail(LlmCode.SERVER, 'busy'), text('done'), text('next')])
    await send('mark')
    await send('next')
    expect(h.calls.map(pixels)).toEqual([[], [png(1), png(2)], [png(1), png(2)], [png(1), png(2)]])
  })

  it("swaps only this turn's images for metadata after retries fail, then retries once", async () => {
    const busy = fail(LlmCode.SERVER, 'busy')
    await setup([draw(1, 1), text('first'), draw(2, 1), busy, busy, busy, text('recovered')])
    await send('mark')
    await send('mark another')
    expect(h.agent.snapshot().error).toBeNull()
    expect(h.calls.map(pixels)).toEqual([
      [],
      [png(1)],
      [png(1)],
      [png(1), png(2)],
      [png(1), png(2)],
      [png(1), png(2)],
      [png(1)],
    ])
    const log = await events()
    const offloads = log.filter((e) => e.type === 'image/offload')
    expect(offloads).toHaveLength(1)
    expect(offloads[0]).toMatchObject({ reason: 'error', targets: [{ index: 0 }] })
    expect(log.some((e) => e.type === 'compaction/start')).toBe(false)
    expect(JSON.stringify(h.calls[6]!.messages)).toContain('metadata only here')
  })

  it('stops after one image recovery when the failure persists', async () => {
    const busy = fail(LlmCode.SERVER, 'busy')
    await setup([draw(1, 1), busy, busy, busy, busy])
    await send('mark')
    expect(h.agent.snapshot().error).toBeTruthy()
    expect(h.calls.map(pixels)).toEqual([[], [png(1)], [png(1)], [png(1)], []])
  })

  it('reports quota failures without touching images', async () => {
    await setup([draw(1, 1), fail(LlmCode.QUOTA, 'no credit')])
    await send('mark')
    expect(h.agent.snapshot().error).toBeTruthy()
    expect(h.calls).toHaveLength(2)
    expect((await events()).some((e) => e.type === 'image/offload')).toBe(false)
  })

  it('offloads images left before the next turn when compacting manually', async () => {
    await setup([draw(1, 1), fail(LlmCode.QUOTA, 'no credit'), text('Summary.'), text('ok')])
    await send('mark '.repeat(300))
    await h.agent.compact()
    await send('next')
    expect(pixels(h.calls[2]!)).toEqual([])
    expect(pixels(h.calls[3]!)).toEqual([])
    const offloads = (await events()).filter((e) => e.type === 'image/offload')
    expect(offloads).toEqual([expect.objectContaining({ reason: 'compaction' })])
    expect(JSON.stringify(h.calls[3]!.messages)).toContain('metadata only here')
  })

  it('sends an unreadable image as its metadata line instead of failing', async () => {
    await setup([draw(1, 1), text('done'), text('next')])
    await send('make a figure')
    const storage = h.storages[0]!.storage
    await storage.deleteArtifact(h.agent.snapshot().figures![0]!.id)
    h.ctx.attachments.release(storage)
    await send('again')
    expect(h.agent.snapshot().error).toBeNull()
    expect(pixels(h.calls[2]!)).toEqual([])
    const offloads = (await events()).filter((e) => e.type === 'image/offload')
    expect(offloads).toEqual([expect.objectContaining({ reason: 'missing' })])
  })

  it("retries a malformed stream once without this turn's uploads", async () => {
    await setup([fail(LlmCode.MALFORMED_RESPONSE, 'invalid message_start'), text('answer')])
    await send('question', [png(1), png(2)])
    expect(h.agent.snapshot().error).toBeNull()
    expect(h.calls.map(pixels)).toEqual([[png(1), png(2)], []])
  })
})
