import { afterEach, describe, expect, it, vi } from 'vitest'
import { BlockAssembler } from '../../llm'
import type {
  AssistantMessage,
  ChatMessage,
  GenerateOptions,
  StreamChunk,
  ToolSchema,
} from '../../llm'
import type { ResolvedConnection } from '../../connection'
import { AnthropicAdapter, toModelMessages } from '../index'

const CONNECTION: ResolvedConnection = {
  endpoint: 'anthropic',
  baseUrl: 'https://llm.test/v1',
  apiKey: 'sk-test',
  model: 'some-model',
  source: 'user',
}

type SseEvent = Record<string, unknown>

function sseResponse(events: SseEvent[]): Response {
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function stubFetch(...responses: Response[]) {
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(init?.body ? JSON.parse(String(init.body)) : {})
      const next = responses.shift()
      if (!next) throw new Error('unexpected request')
      return next
    }),
  )
  return bodies
}

async function run(options: Partial<GenerateOptions> = {}): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  const stream = new AnthropicAdapter().stream(
    { messages: [{ role: 'user', content: 'hi' }], ...options },
    CONNECTION,
    new AbortController().signal,
  )
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function assemble(chunks: StreamChunk[]): BlockAssembler {
  const assembler = new BlockAssembler()
  for (const chunk of chunks) assembler.push(chunk)
  return assembler
}

const messageStart: SseEvent = {
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'some-model',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 0 },
  },
}

const end = (stopReason: string, searches?: number): SseEvent[] => [
  {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: {
      output_tokens: 5,
      ...(searches ? { server_tool_use: { web_search_requests: searches } } : {}),
    },
  },
  { type: 'message_stop' },
]

/** 真实 DeepSeek 结果条目的字段，密文缩短 */
const RESULT_A = {
  type: 'web_search_result',
  title: 'SMASH Imaging',
  url: 'https://europepmc.org/article/MED/41887250',
  encrypted_content: 'enc-a',
  page_age: null,
  snippet: 'serial MALDI imaging',
  site_name: 'Europe PMC',
  site_icon: 'https://europepmc.org/favicon.ico',
}
const RESULT_B = {
  type: 'web_search_result',
  title: 'MALDI review',
  url: 'https://example.org/review',
  encrypted_content: 'enc-b',
  page_age: 'March 2, 2026',
}

const SEARCH_RESULT = {
  type: 'web_search_tool_result',
  tool_use_id: 'srv_1',
  content: [RESULT_A, RESULT_B],
}

/** DeepSeek 的形态：搜索和客户端调用一起发，结果排在客户端调用后面，停在 tool_use */
const searchBesideClientCall: SseEvent[] = [
  messageStart,
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'plan' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
  { type: 'content_block_stop', index: 0 },
  {
    type: 'content_block_start',
    index: 1,
    content_block: {
      type: 'server_tool_use',
      id: 'srv_1',
      name: 'web_search',
      input: {},
      caller: { type: 'direct' },
    },
  },
  {
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'input_json_delta', partial_json: '{"query":' },
  },
  {
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'input_json_delta', partial_json: '"maldi"}' },
  },
  { type: 'content_block_stop', index: 1 },
  {
    type: 'content_block_start',
    index: 2,
    content_block: { type: 'tool_use', id: 'call_1', name: 'get_page', input: {} },
  },
  { type: 'content_block_stop', index: 2 },
  { type: 'content_block_start', index: 3, content_block: SEARCH_RESULT },
  { type: 'content_block_stop', index: 3 },
  ...end('tool_use', 1),
]

const SEARCH_TOOL: ToolSchema = {
  name: 'web_search',
  description: 'Web search run by the model endpoint',
  parameters: { type: 'object', properties: {} },
  server: { kind: 'web-search', maxUses: 20 },
}
const PAGE_TOOL: ToolSchema = {
  name: 'get_page',
  description: 'Current page',
  parameters: { type: 'object', properties: {} },
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('web_search server tool on the wire', () => {
  it('declares web_search_20250305 with max_uses and leaves client tools unchanged', async () => {
    const bodies = stubFetch(
      sseResponse([
        messageStart,
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'ok' } },
        { type: 'content_block_stop', index: 0 },
        ...end('end_turn'),
      ]),
    )
    await run({ tools: [PAGE_TOOL, SEARCH_TOOL] })
    expect(bodies[0]!.tools).toEqual([
      {
        name: 'get_page',
        description: 'Current page',
        input_schema: { type: 'object', properties: {} },
      },
      { type: 'web_search_20250305', name: 'web_search', max_uses: 20 },
    ])
  })

  it('parses a search that ran beside a client call and keeps every block verbatim', async () => {
    stubFetch(sseResponse(searchBesideClientCall))
    const chunks = await run()
    const assembler = assemble(chunks)
    expect(assembler.finish).toEqual({ kind: 'tool-calls' })
    expect(assembler.usage?.webSearchRequests).toBe(1)
    expect(assembler.blocks()).toEqual([
      { type: 'reasoning', text: 'plan' },
      { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"maldi"}' },
      { type: 'tool-call', id: 'call_1', name: 'get_page', arguments: '{}' },
      {
        type: 'server-tool-result',
        callId: 'srv_1',
        name: 'web_search',
        sources: [
          {
            url: RESULT_A.url,
            title: RESULT_A.title,
            snippet: RESULT_A.snippet,
            siteName: RESULT_A.site_name,
          },
          { url: RESULT_B.url, title: RESULT_B.title, publishedAt: 'March 2, 2026' },
        ],
      },
    ])
    const blocks = assembler.replayState!.blocks as Record<string, unknown>[]
    expect(blocks[1]!.raw).toEqual({
      type: 'server_tool_use',
      id: 'srv_1',
      name: 'web_search',
      input: { query: 'maldi' },
      caller: { type: 'direct' },
    })
    // 不删字段：密文、snippet、site_icon 都原样留着
    expect(blocks[3]!.raw).toEqual(SEARCH_RESULT)
  })

  it('reads the Anthropic object error, the DeepSeek array error and an empty result', async () => {
    const results = [
      { content: { type: 'web_search_tool_result_error', error_code: 'too_many_requests' } },
      { content: [{ type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' }] },
      { content: [] },
    ]
    stubFetch(
      sseResponse([
        messageStart,
        ...results.flatMap((result, index) => [
          {
            type: 'content_block_start',
            index,
            content_block: {
              type: 'web_search_tool_result',
              tool_use_id: `srv_${index}`,
              ...result,
            },
          },
          { type: 'content_block_stop', index },
        ]),
        ...end('end_turn', 3),
      ]),
    )
    const parts = assemble(await run()).blocks()
    expect(parts).toEqual([
      {
        type: 'server-tool-result',
        callId: 'srv_0',
        name: 'web_search',
        errorCode: 'too_many_requests',
      },
      {
        type: 'server-tool-result',
        callId: 'srv_1',
        name: 'web_search',
        errorCode: 'max_uses_exceeded',
      },
      { type: 'server-tool-result', callId: 'srv_2', name: 'web_search', sources: [] },
    ])
  })

  it('keeps the id of a result that answers a call from an earlier response', async () => {
    stubFetch(
      sseResponse([
        messageStart,
        { type: 'content_block_start', index: 0, content_block: SEARCH_RESULT },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'server_tool_use', id: 'srv_2', name: 'web_search', input: {} },
        },
        { type: 'content_block_stop', index: 1 },
        ...end('pause_turn'),
      ]),
    )
    const assembler = assemble(await run())
    expect(assembler.blocks()[0]).toMatchObject({ type: 'server-tool-result', callId: 'srv_1' })
    expect((assembler.replayState!.blocks as Record<string, unknown>[])[0]!.raw).toEqual(
      SEARCH_RESULT,
    )
  })

  it('reports pause_turn so the loop can resume the turn', async () => {
    stubFetch(
      sseResponse([
        messageStart,
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: {} },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '{"query":"maldi"}' },
        },
        { type: 'content_block_stop', index: 0 },
        ...end('pause_turn'),
      ]),
    )
    expect(assemble(await run()).finish).toEqual({ kind: 'pause' })
  })

  it('keeps structured citations for display and replays them only to the same model', async () => {
    const citation = {
      type: 'web_search_result_location',
      url: RESULT_A.url,
      title: RESULT_A.title,
      encrypted_index: 'idx-1',
      cited_text: 'serial MALDI imaging on one section',
    }
    stubFetch(
      sseResponse([
        messageStart,
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '', citations: null },
        },
        { type: 'content_block_delta', index: 0, delta: { type: 'citations_delta', citation } },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'SMASH images both polarities.' },
        },
        { type: 'content_block_stop', index: 0 },
        ...end('end_turn'),
      ]),
    )
    const assembler = assemble(await run())
    const parts = assembler.blocks()
    expect(parts).toEqual([
      {
        type: 'text',
        text: 'SMASH images both polarities.',
        citations: [{ url: citation.url, title: citation.title, citedText: citation.cited_text }],
      },
    ])
    const reply: AssistantMessage = {
      role: 'assistant',
      parts,
      source: { endpoint: 'anthropic', model: 'some-model', replayState: assembler.replayState },
    }
    const history: ChatMessage[] = [{ role: 'user', content: 'q' }, reply]
    expect(toModelMessages(history, { model: 'some-model' })[1]!.content).toEqual([
      { type: 'text', text: 'SMASH images both polarities.', citations: [citation] },
    ])
    expect(toModelMessages(history, { model: 'other-model' })[1]!.content).toEqual([
      { type: 'text', text: 'SMASH images both polarities.' },
    ])
  })
})

describe('replaying server tool blocks', () => {
  async function searchedReply(): Promise<AssistantMessage> {
    stubFetch(sseResponse(searchBesideClientCall))
    const assembler = assemble(await run())
    return {
      role: 'assistant',
      parts: assembler.blocks(),
      source: { endpoint: 'anthropic', model: 'some-model', replayState: assembler.replayState },
    }
  }
  const pageResult: ChatMessage = {
    role: 'tool',
    toolCallId: 'call_1',
    name: 'get_page',
    content: 'page',
  }

  it('sends the blocks back unchanged and in order to the model that produced them', async () => {
    const reply = await searchedReply()
    const wire = toModelMessages([{ role: 'user', content: 'q' }, reply, pageResult], {
      model: 'some-model',
    })
    expect(wire[1]!.content).toEqual([
      { type: 'thinking', thinking: 'plan', signature: 'sig' },
      {
        type: 'server_tool_use',
        id: 'srv_1',
        name: 'web_search',
        input: { query: 'maldi' },
        caller: { type: 'direct' },
      },
      { type: 'tool_use', id: 'call_1', name: 'get_page', input: {} },
      SEARCH_RESULT,
    ])
    expect(wire[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'page' }],
    })
  })

  it('writes the results as text for another model, keeping query, titles, links and snippets', async () => {
    const reply = await searchedReply()
    const wire = toModelMessages([{ role: 'user', content: 'q' }, reply, pageResult], {
      model: 'other-model',
    })
    expect(wire[1]!.content).toEqual([
      { type: 'thinking', thinking: 'plan' },
      { type: 'tool_use', id: 'call_1', name: 'get_page', input: {} },
      {
        type: 'text',
        text:
          '[web_search "maldi" results]\n' +
          `1. [SMASH Imaging](${RESULT_A.url}) (Europe PMC)\n   serial MALDI imaging\n` +
          `2. [MALDI review](${RESULT_B.url}) (March 2, 2026)`,
      },
    ])
  })

  it('drops a call that never got a result once the turn is over, but keeps a pending one', async () => {
    const reply = await searchedReply()
    const pending: AssistantMessage = {
      ...reply,
      parts: reply.parts.filter((part) => part.type !== 'server-tool-result'),
      source: {
        ...reply.source!,
        replayState: {
          ...reply.source!.replayState!,
          blocks: reply.source!.replayState!.blocks!.slice(0, 3),
        },
      },
    }
    const open = toModelMessages([{ role: 'user', content: 'q' }, pending, pageResult], {
      model: 'some-model',
    })
    expect(open[1]!.content.map((block) => block.type)).toEqual([
      'thinking',
      'server_tool_use',
      'tool_use',
    ])
    const closed = toModelMessages(
      [{ role: 'user', content: 'q' }, pending, pageResult, { role: 'user', content: 'next' }],
      { model: 'some-model' },
    )
    expect(closed[1]!.content.map((block) => block.type)).toEqual(['thinking', 'tool_use'])
  })

  it('pairs a result that arrives in the next response with the earlier call', async () => {
    const reply = await searchedReply()
    const [thinking, call, client, result] = reply.parts
    const blocks = reply.source!.replayState!.blocks!
    const source = (indexes: number[]) => ({
      ...reply.source!,
      replayState: { ...reply.source!.replayState!, blocks: indexes.map((i) => blocks[i]!) },
    })
    const history: ChatMessage[] = [
      { role: 'user', content: 'q' },
      { role: 'assistant', parts: [thinking!, call!, client!], source: source([0, 1, 2]) },
      pageResult,
      {
        role: 'assistant',
        parts: [result!, { type: 'text', text: 'done' }],
        source: {
          ...reply.source!,
          replayState: {
            ...reply.source!.replayState!,
            blocks: [blocks[3]!, { type: 'text' }],
          },
        },
      },
    ]
    const wire = toModelMessages(history, { model: 'some-model' })
    expect(wire[1]!.content.map((block) => block.type)).toEqual([
      'thinking',
      'server_tool_use',
      'tool_use',
    ])
    expect(wire[3]!.content).toEqual([SEARCH_RESULT, { type: 'text', text: 'done' }])
  })

  it('keeps pending server calls across multiple assistant messages in an open turn', async () => {
    const reply = await searchedReply()
    const [, call, client] = reply.parts
    const blocks = reply.source!.replayState!.blocks!
    const history: ChatMessage[] = [
      { role: 'user', content: 'q' },
      {
        role: 'assistant',
        parts: [call!, client!],
        source: {
          ...reply.source!,
          replayState: { ...reply.source!.replayState!, blocks: [blocks[1]!, blocks[2]!] },
        },
      },
      pageResult,
      {
        role: 'assistant',
        parts: [{ type: 'tool-call', id: 'call_2', name: 'get_page', arguments: '{}' }],
        source: {
          ...reply.source!,
          replayState: { ...reply.source!.replayState!, blocks: [{ type: 'tool-call' }] },
        },
      },
      { role: 'tool', toolCallId: 'call_2', name: 'get_page', content: 'page2' },
    ]
    const wire = toModelMessages(history, { model: 'some-model' })
    expect(wire[1]!.content.map((block) => block.type)).toEqual(['server_tool_use', 'tool_use'])
  })
})
