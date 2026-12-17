import { describe, expect, it } from 'vitest'
import { BlockAssembler } from '../assembler'
import { describeServerToolResult, hasDeliverableContent, serverToolQuery } from '../content'
import type { AssistantPart, StreamChunk } from '../types'
import { parseEvent } from '../../session/schema'

const result: AssistantPart = {
  type: 'server-tool-result',
  callId: 'srv_1',
  name: 'web_search',
  sources: [{ url: 'https://example.org/a', title: 'A', snippet: '  two\n lines ' }],
}

describe('server tool parts', () => {
  it('assembles a server call from input deltas when the stream has no block-end', () => {
    const assembler = new BlockAssembler()
    const chunks: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'server-tool-call' },
      {
        type: 'server-tool-call-delta',
        index: 0,
        id: 'srv_1',
        name: 'web_search',
        inputDelta: '{"query":',
      },
      {
        type: 'server-tool-call-delta',
        index: 0,
        id: 'srv_1',
        name: 'web_search',
        inputDelta: '"maldi"}',
      },
    ]
    for (const chunk of chunks) assembler.push(chunk)
    expect(assembler.blocks()).toEqual([
      { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"maldi"}' },
    ])
  })

  it('keeps finished searches when interrupted, but drops unanswered calls and client calls', () => {
    const assembler = new BlockAssembler()
    const blocks: AssistantPart[] = [
      { type: 'reasoning', text: 'plan' },
      { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"a"}' },
      result,
      { type: 'server-tool-call', id: 'srv_2', name: 'web_search', input: '{"query":"b"}' },
      { type: 'tool-call', id: 'call_1', name: 'get_page', arguments: '{}' },
      { type: 'text', text: 'partial' },
    ]
    blocks.forEach((block, index) => assembler.push({ type: 'block-end', index, block }))
    expect(assembler.interruptedBlocks()).toEqual([blocks[0], blocks[1], result, blocks[5]])
  })

  it('omits unclosed server-tool-result blocks during streaming and drops unanswered server calls on max-tokens', () => {
    const assembler = new BlockAssembler()
    assembler.push({ type: 'block-start', index: 0, blockType: 'server-tool-call' })
    assembler.push({
      type: 'block-end',
      index: 0,
      block: { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"a"}' },
    })
    assembler.push({ type: 'block-start', index: 1, blockType: 'server-tool-result' })
    expect(assembler.blocks()).toEqual([
      { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"a"}' },
    ])
    assembler.push({ type: 'block-end', index: 1, block: result })
    assembler.push({
      type: 'block-end',
      index: 2,
      block: { type: 'server-tool-call', id: 'srv_2', name: 'web_search', input: '{"query":' },
    })
    assembler.push({
      type: 'finish',
      reason: { kind: 'max-tokens' },
      replayState: {
        response: { kind: 'anthropic-messages', version: 1, model: 'm' },
        blocks: [
          { type: 'server-tool-call', raw: { id: 'srv_1' } },
          { type: 'server-tool-result', raw: { tool_use_id: 'srv_1' } },
          { type: 'server-tool-call', raw: { id: 'srv_2' } },
        ],
      },
    })
    expect(assembler.blocks()).toEqual([
      { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"a"}' },
      result,
    ])
    expect(assembler.replayState?.blocks).toHaveLength(2)
  })

  it('treats a reply with only searches as deliverable, so a paused turn is stored', () => {
    expect(hasDeliverableContent([{ type: 'reasoning', text: 'x' }])).toBe(false)
    expect(
      hasDeliverableContent([
        { type: 'server-tool-call', id: 's', name: 'web_search', input: '{}' },
      ]),
    ).toBe(true)
    expect(hasDeliverableContent([result])).toBe(true)
  })

  it('describes results as text with query, links and snippets', () => {
    expect(serverToolQuery('{"query":"maldi"}')).toBe('maldi')
    expect(serverToolQuery('{"query":')).toBe('')
    expect(serverToolQuery('{"search_query":"glm","location":"us"}')).toBe('glm')
    expect(describeServerToolResult(result, 'maldi')).toBe(
      '[web_search "maldi" results]\n1. [A](https://example.org/a)\n   two lines',
    )
    expect(
      describeServerToolResult({ ...result, sources: undefined, errorCode: 'unavailable' }, 'q'),
    ).toBe('[web_search "q" failed: unavailable]')
    expect(describeServerToolResult({ ...result, sources: [] })).toBe('[web_search: no results]')
  })

  it('stores server parts, citations and search counts in the session log', () => {
    const message = {
      role: 'assistant',
      parts: [
        { type: 'server-tool-call', id: 'srv_1', name: 'web_search', input: '{"query":"a"}' },
        result,
        { type: 'text', text: 'x', citations: [{ url: 'https://example.org/a', citedText: 'c' }] },
      ],
    }
    const event = parseEvent({ type: 'message', turnId: 't', message, seq: 1, id: 'e', time: 0 })
    expect(event).toMatchObject({ message })
    expect(
      parseEvent({
        type: 'attempt/end',
        turnId: 't',
        attemptId: 'a',
        status: 'committed',
        usage: { inputTokens: 1, outputTokens: 1, webSearchRequests: 3 },
        seq: 2,
        id: 'f',
        time: 0,
      }),
    ).toMatchObject({ usage: { webSearchRequests: 3 } })
  })
})
