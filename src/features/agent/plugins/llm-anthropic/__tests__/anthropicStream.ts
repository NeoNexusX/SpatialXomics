/** 适配器测试共用的连接和 SSE 假响应 */

import type { ResolvedConnection } from '../../connection'

export const CONNECTION: ResolvedConnection = {
  endpoint: 'anthropic',
  baseUrl: 'https://llm.test/v1',
  apiKey: 'sk-test',
  model: 'some-model',
  source: 'user',
}

export type SseEvent = Record<string, unknown>

export function sseResponse(events: SseEvent[]): Response {
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

export const messageStart: SseEvent = {
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'some-model',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 0 },
  },
}

/** usage 是 output_tokens 之外的用量字段 */
export const messageEnd = (stopReason: string, usage: object = {}): SseEvent[] => [
  {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 1, ...usage },
  },
  { type: 'message_stop' },
]
