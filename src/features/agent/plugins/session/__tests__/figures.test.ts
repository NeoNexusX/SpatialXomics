import { describe, expect, it } from 'vitest'
import { figureHandle, resolveFigureIndex, sessionFigures } from '../figures'
import type { ImageAttachment } from '../../llm'
import type { Session } from '../session'

const ref = (id: string, label = id): ImageAttachment => ({ id, mime: 'image/png', bytes: 1, label })
const A = 'aaaaaaaa-1111-4111-8111-111111111111'
const B = 'aaaaaaaa-2222-4222-8222-222222222222'
const C = 'cccccccc-3333-4333-8333-333333333333'
const figures = [ref(A, 'Heme [M-H]-'), ref(B, 'Heme [M+Cl]-'), ref(C)]

describe('session figure handles', () => {
  it('lists tool attachments in event order, deduplicated by id, keeping recalled uploads out', () => {
    const session = {
      events: [
        { type: 'message', message: { role: 'user', content: 'hi', attachments: [ref(C)] } },
        { type: 'message', message: { role: 'tool', attachments: [ref(A), ref(B)] } },
        { type: 'step/end' },
        { type: 'message', message: { role: 'tool', attachments: [ref(A), ref(C)] } },
      ],
    } as unknown as Session
    // A tool result carrying C recalled the upload. It keeps its upload handle.
    expect(sessionFigures(session).map((figure) => figure.id)).toEqual([A, B])
  })

  it('numbers handles from 1 in list order and resolves them back', () => {
    expect(figures.map((_, index) => figureHandle(index))).toEqual(['fig-1', 'fig-2', 'fig-3'])
    expect(resolveFigureIndex('fig-1', figures)).toBe(0)
    expect(resolveFigureIndex('FIG-3', figures)).toBe(2)
    expect(resolveFigureIndex('fig-4', figures)).toBeUndefined()
    expect(resolveFigureIndex('fig-0', figures)).toBeUndefined()
    expect(resolveFigureIndex('fig-', figures)).toBeUndefined()
  })

  it('still accepts an exact UUID but not one outside the conversation', () => {
    expect(resolveFigureIndex(B, figures)).toBe(1)
    expect(resolveFigureIndex('dddddddd-4444-4444-8444-444444444444', figures)).toBeUndefined()
  })

  it('resolves a truncated UUID prefix only when it is unambiguous', () => {
    // 模型抄长 id 截成前 8 位：A、B 共享前缀，不能猜
    expect(resolveFigureIndex('aaaaaaaa', figures)).toBeUndefined()
    expect(resolveFigureIndex('aaaaaaaa-1111', figures)).toBe(0)
    expect(resolveFigureIndex('CCCCCCCC', figures)).toBe(2)
    // 7 位太短，不算引用
    expect(resolveFigureIndex('ccccccc', figures)).toBeUndefined()
    expect(resolveFigureIndex('not-a-handle', figures)).toBeUndefined()
    expect(resolveFigureIndex('   cccccccc  ', figures)).toBe(2)
  })
})
