import { describe, expect, it } from 'vitest'
import type { AssistantPart } from '../../llm'
import type { SessionEvent } from '../../session'
import { transcriptProjection, withLiveTranscript } from '../index'

let seq = 0
const event = (value: Record<string, unknown>) =>
  ({ seq: seq++, id: `e${seq}`, time: 0, ...value }) as unknown as SessionEvent

const turnStart = event({
  type: 'turn/start',
  turnId: 't',
  user: { role: 'user', content: 'q' },
  binding: { datasetId: 'd', generation: 1, page: {} },
  baseSurface: [],
})
const assistant = (parts: AssistantPart[]) =>
  event({ type: 'message', turnId: 't', message: { role: 'assistant', parts } })

const CALL: AssistantPart = {
  type: 'server-tool-call',
  id: 'srv_1',
  name: 'web_search',
  input: '{"query":"maldi"}',
}
const RESULT: AssistantPart = {
  type: 'server-tool-result',
  callId: 'srv_1',
  name: 'web_search',
  sources: [{ url: 'https://example.org/a', title: 'A' }],
}

function replyOf(events: SessionEvent[]) {
  const state = transcriptProjection.init()
  for (const item of events) transcriptProjection.apply(state, item)
  return transcriptProjection.view(state).find((item) => item.role === 'assistant')!
}

describe('search steps in the transcript', () => {
  it('settles the step from a result that arrives in a later reply', () => {
    const reply = replyOf([
      turnStart,
      assistant([CALL, { type: 'tool-call', id: 'c1', name: 'get_page', arguments: '{}' }]),
      assistant([RESULT, { type: 'text', text: 'answer' }]),
    ])
    expect(reply.parts).toEqual([
      {
        type: 'search',
        id: expect.any(String),
        callId: 'srv_1',
        name: 'web_search',
        query: 'maldi',
        state: 'done',
        sources: [{ url: 'https://example.org/a', title: 'A' }],
      },
      expect.objectContaining({ type: 'tool', name: 'get_page' }),
      { type: 'text', text: 'answer' },
    ])
  })

  it('shows failures and stops steps that never got a result', () => {
    const failed = replyOf([
      turnStart,
      assistant([CALL, { ...RESULT, sources: undefined, errorCode: 'max_uses_exceeded' }]),
    ])
    expect(failed.parts![0]).toMatchObject({ state: 'error', errorCode: 'max_uses_exceeded' })
    const stopped = replyOf([
      turnStart,
      assistant([CALL]),
      event({ type: 'turn/end', turnId: 't', reason: 'interrupted' }),
    ])
    expect(stopped.parts![0]).toMatchObject({ type: 'search', state: 'stopped' })
  })

  it('updates the live step without changing the committed transcript', () => {
    const state = transcriptProjection.init()
    for (const item of [turnStart, assistant([CALL])]) transcriptProjection.apply(state, item)
    const committed = transcriptProjection.view(state)
    const live = withLiveTranscript(committed, { turnId: 't', attemptId: 'a', parts: [RESULT] })
    expect(live.find((item) => item.id === 't')!.parts![0]).toMatchObject({ state: 'done' })
    expect(committed.find((item) => item.id === 't')!.parts![0]).toMatchObject({
      state: 'running',
    })
  })

  it('carries structured citations on text', () => {
    const citations = [{ url: 'https://example.org/a', title: 'A', citedText: 'quote' }]
    const reply = replyOf([turnStart, assistant([{ type: 'text', text: 'x', citations }])])
    expect(reply.parts).toEqual([{ type: 'text', text: 'x', citations }])
  })
})
