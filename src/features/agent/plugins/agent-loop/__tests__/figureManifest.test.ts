import { describe, expect, it } from 'vitest'
import { describeFigure, sessionFigures, type Session, type SessionFigure } from '../../session'
import {
  MAX_REQUEST_IMAGE_BYTES,
  OFFLOAD_BATCH_IMAGES,
  planOffload,
  projectImages,
} from '../../attachments'
import { type ChatMessage } from '../../llm'

const figure: SessionFigure = {
  id: 'image-x',
  bytes: 100,
  mime: 'image/png',
  label: 'A [detail]\nx',
  width: 400,
  height: 220,
  view: { recipe: { source: { mz: 555.11 }, window: {} } },
}

function sessionWith(messages: ChatMessage[], extra: object[] = []): Session {
  const events = [...messages.map((message) => ({ type: 'message', message })), ...extra]
  return {
    events,
    deriveMessages: (nodes: number[]) => nodes.map((i) => messages[i]),
  } as unknown as Session
}

describe('per-result figure references', () => {
  it('distinguishes a full-grid marked image from a crop and ignores malformed marks', () => {
    const window = { left: 0, top: 0, width: 10, height: 5 }
    const recipe = { cols: 10, rows: 5, window, marks: [{ label: 'A' }] }
    const info = describeFigure({ ...figure, view: { recipe } }, 0)
    expect(info.kind).toBe('marked')
    expect(info.text).not.toContain('crop x')
    const broken = { ...recipe, marks: 'invalid' }
    expect(describeFigure({ ...figure, view: { recipe: broken } }, 0).kind).toBe('image')
  })

  it('keeps the full handle, label and metadata without truncating older references', () => {
    const attachments = Array.from({ length: 100 }, (_, i) => ({ ...figure, id: String(i) }))
    const tool = {
      role: 'tool',
      name: 'draw',
      content: '{"ok":true}',
      toolCallId: 'c',
      attachments,
    } as const
    const session = sessionWith([tool])
    const { messages } = projectImages(session, [0])
    expect(messages[0]).toMatchObject({ content: tool.content })
    expect(JSON.stringify(messages)).toContain('![A detailx](session-artifact:fig-1)')
    expect(JSON.stringify(messages)).toContain('session-artifact:fig-100)')
    expect(messages[0]).not.toHaveProperty('attachments')
    expect(tool.attachments).toHaveLength(100)
    expect(describeFigure(sessionFigures(session)[0]!, 0)).toMatchObject({
      kind: 'crop',
      mzs: [555.11],
    })
  })

  it('preserves parent handles for derived figures', () => {
    const session = {
      events: [
        {
          type: 'tool/start',
          callKey: '3:1',
          name: 'operate_ion_view',
          input: { source: 'fig-7' },
        },
        {
          type: 'message',
          callKey: '3:1',
          message: { role: 'tool', name: 'operate_ion_view', attachments: [figure] },
        },
      ],
    } as unknown as Session
    expect(sessionFigures(session)[0]?.parent).toBe('fig-7')
  })

  it('attaches every image until the log offloads it, keeping its metadata line', () => {
    const tool: ChatMessage = {
      role: 'tool',
      name: 'draw',
      content: 'two images',
      toolCallId: 'c',
      attachments: [figure, { ...figure, id: 'image-y', label: 'B' }],
    }
    const offload = { type: 'image/offload', targets: [{ seq: 0, index: 1 }], reason: 'limit' }
    const session = sessionWith([tool], [offload])
    const { messages, slots, imageContext } = projectImages(session, [0], { pixels: true })
    expect(slots.get(0)?.map((slot) => slot.ref.id)).toEqual(['image-x'])
    expect(imageContext.images.map((image) => image.handle)).toEqual(['fig-1'])
    const note = (messages[0] as { imageNote: string }).imageNote
    expect(note).toContain('[Figures]')
    expect(note).toContain('m/z 555.11')
    expect(note).toContain('metadata only here')
    expect(note).not.toContain('view_figures')
    expect(note).toContain('[Attached below in order: fig-1]')
    const text = (projectImages(session, [0]).messages[0] as { imageNote: string }).imageNote
    expect(text).not.toContain('metadata only here')
    expect(text).not.toContain('Attached below')
  })

  it('offloads the oldest images in batches until the request fits', () => {
    const many = Array.from({ length: 105 }, (_, i) => ({
      seq: i,
      index: 0,
      handle: 'h',
      bytes: 1,
    }))
    expect(planOffload(many)).toEqual(
      many.slice(0, OFFLOAD_BATCH_IMAGES).map(({ seq, index }) => ({ seq, index })),
    )
    const heavy = (seq: number) => ({ seq, index: 0, handle: 'h', bytes: 9 * 1024 * 1024 })
    expect(planOffload([heavy(1), heavy(2), heavy(3)])).toEqual([
      { seq: 1, index: 0 },
      { seq: 2, index: 0 },
    ])
    expect(
      planOffload([{ seq: 1, index: 0, handle: 'h', bytes: MAX_REQUEST_IMAGE_BYTES }]),
    ).toEqual([])
  })
})
