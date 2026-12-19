import { describe, expect, it, vi } from 'vitest'
import { createMemoryStorage } from '../../session-persistence'
import { Attachments, validateToolImages } from '../index'
import { Context } from '@deepseek-ai/cordis'
import type { ToolImage } from '../../llm'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg=='

function makeImage(label: string): ToolImage {
  return { dataUrl: png, mime: 'image/png', width: 1, height: 1, label }
}

describe('session figure attachments', () => {
  it('saves drafts like any other image, keeps a clean companion out of the list and removes both variants on failed saves', async () => {
    const ctx = new Context()
    const attachments = new Attachments(ctx)
    const storage = createMemoryStorage()
    const signal = new AbortController().signal
    const marked = { ...makeImage('A'), overview: true, cleanDataUrl: png }
    const refs = await attachments.saveTools(storage, [makeImage('inspect'), marked], signal)
    expect(refs).toHaveLength(2)
    const [draft, ref] = refs as [(typeof refs)[0], (typeof refs)[0]]
    expect(draft).toMatchObject({ label: 'inspect', width: 1, height: 1 })
    expect(ref).toMatchObject({ overview: true, cleanId: expect.any(String) })
    expect(ref.id).not.toBe(ref.cleanId)
    const original = await storage.listArtifacts()
    expect(new Set(original)).toEqual(new Set([draft.id, ref.id, ref.cleanId]))
    const save = attachments.save.bind(attachments)
    vi.spyOn(attachments, 'save')
      .mockImplementationOnce(save)
      .mockImplementationOnce(save)
      .mockImplementationOnce(save)
      .mockRejectedValueOnce(new Error('no space'))
    await expect(attachments.saveTools(storage, [marked, marked], signal)).rejects.toThrow(
      /no space/,
    )
    expect(await storage.listArtifacts()).toEqual(original)
    await storage.close()
    await ctx.fiber.dispose()
  })
  it('saves tool image references with labels and resolves only artifacts in the session', async () => {
    const ctx = new Context()
    const attachments = new Attachments(ctx)
    const storage = createMemoryStorage()
    const refs = await attachments.saveTools(
      storage,
      [makeImage('m/z 100')],
      new AbortController().signal,
    )
    expect(refs[0]?.label).toBe('m/z 100')
    const url = await attachments.load(storage, refs[0]!.id)
    expect(url).toMatch(/^(blob:|data:image\/png;base64,)/)
    await expect(storage.getArtifact('unknown-artifact-id')).rejects.toThrow()
    attachments.release(storage)
    await storage.close()
    await ctx.fiber.dispose()
  })
})

it('rejects corrupt base64 after the PNG header and checks decoded size', () => {
  const image = makeImage('map')
  expect(() => validateToolImages([{ ...image, dataUrl: png.slice(0, -5) + '!aaaa' }])).toThrow(
    /size/,
  )
  expect(() =>
    validateToolImages([{ ...image, dataUrl: png.slice(0, 38) + 'a'.repeat(2800000) }]),
  ).toThrow(/size/)
  expect(() =>
    validateToolImages([{ ...image, cleanDataUrl: 'data:image/png;base64,aaaa' }]),
  ).toThrow(/size/)
  expect(() => validateToolImages([image])).not.toThrow()
})

it('sends a just-saved tool image from memory, reads older ones and keeps slot order', async () => {
  const ctx = new Context()
  const attachments = new Attachments(ctx)
  const storage = createMemoryStorage()
  const [fresh] = await attachments.saveTools(
    storage,
    [makeImage('fresh')],
    new AbortController().signal,
  )
  const older = await attachments.save(storage, 'data:image/png;base64,eA==')
  const read = vi.spyOn(storage, 'getArtifact')
  const { messages, missing } = await attachments.hydrate(
    storage,
    [{ role: 'user', content: 'Continue' }],
    new Map([
      [
        0,
        [
          { seq: 1, index: 0, ref: fresh! },
          { seq: 1, index: 1, ref: older },
        ],
      ],
    ]),
  )
  expect(messages[0]).toMatchObject({ images: [png, 'data:image/png;base64,eA=='] })
  expect(missing).toEqual([])
  expect(read.mock.calls).toEqual([[older.id]])
  attachments.release(storage)
  await storage.close()
  await ctx.fiber.dispose()
})

it('reads each artifact once per request even if recalled at several positions', async () => {
  const ctx = new Context()
  const attachments = new Attachments(ctx)
  const storage = createMemoryStorage()
  const ref = await attachments.save(storage, png)
  const read = vi.spyOn(storage, 'getArtifact')
  const msg = { role: 'user', content: 'inspect' } as const
  const { messages } = await attachments.hydrate(
    storage,
    [msg, msg],
    new Map([
      [0, [{ seq: 1, index: 0, ref }]],
      [1, [{ seq: 2, index: 0, ref }]],
    ]),
  )
  expect(messages).toMatchObject([{ images: [png] }, { images: [png] }])
  expect(read).toHaveBeenCalledTimes(1)
  await ctx.fiber.dispose()
})

it('reports an unreadable image instead of failing the whole request', async () => {
  const ctx = new Context()
  const attachments = new Attachments(ctx)
  const storage = createMemoryStorage()
  const ref = { id: 'gone', mime: 'image/png', bytes: 1 }
  const { messages, missing } = await attachments.hydrate(
    storage,
    [{ role: 'user', content: 'look' }],
    new Map([[0, [{ seq: 3, index: 0, ref }]]]),
  )
  expect(missing).toEqual([{ seq: 3, index: 0 }])
  expect(messages[0]).toMatchObject({ images: [] })
  await storage.close()
  await ctx.fiber.dispose()
})
