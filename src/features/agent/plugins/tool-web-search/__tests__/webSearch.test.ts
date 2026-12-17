import { afterEach, describe, expect, it } from 'vitest'
import { loadCoreMessages } from '@/i18n'
import { Context } from '@deepseek-ai/cordis'
import type { AssistantPart, StreamChunk } from '../../llm'
import { SystemPrompt, type PromptContext } from '../../system-prompt'
import { ToolRuntime } from '../../tools'
import * as plugin from '../index'

const CALL: AssistantPart = {
  type: 'server-tool-call',
  id: 'srv_1',
  name: 'web_search',
  input: '{"query":"MALDI imaging methods"}',
}
const RESULT: AssistantPart = {
  type: 'server-tool-result',
  callId: 'srv_1',
  name: 'web_search',
  sources: [{ url: 'https://example.org/methods', title: 'Methods' }],
}

const blocks = (parts: AssistantPart[], finish: StreamChunk): StreamChunk[] => [
  ...parts.flatMap((block, index): StreamChunk[] => [
    { type: 'block-start', index, blockType: block.type },
    { type: 'block-end', index, block },
  ]),
  finish,
]
const last = <T>(items: T[]): T | undefined => items[items.length - 1]
const stop: StreamChunk = { type: 'finish', reason: { kind: 'stop' } }
const pause: StreamChunk = { type: 'finish', reason: { kind: 'pause' } }

async function harness(script: StreamChunk[][]) {
  const { createLockedAgent } = await import('../../../__tests__/lockedAgent')
  const { setAgentDataset } = await import('../../../bridge/datasetBinding')
  localStorage.setItem(
    'assistant_connection',
    JSON.stringify({ endpoint: 'anthropic', baseUrl: 'https://llm.test', apiKey: 'k', model: 'm' }),
  )
  setAgentDataset(`web-search-${Math.random()}`, true)
  return createLockedAgent(script, { fullTools: true, noScriptTools: true })
}

afterEach(() => {
  localStorage.clear()
})

describe('tool-web-search', () => {
  it('registers web_search as a server tool with 20 uses and a search guide', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(plugin)
    try {
      expect(ctx.tools.schemas()).toContainEqual(
        expect.objectContaining({
          name: 'web_search',
          server: { kind: 'web-search', maxUses: 20 },
        }),
      )
      const prompt = ctx.systemPrompt.render({
        binding: { datasetId: 'd', generation: 1, page: {} },
      } as PromptContext)
      expect(prompt).toContain('## Web search')
      expect(prompt).toContain('Up to 20 searches per turn')
      expect(prompt).toContain('exa_web_search')
      expect(prompt).toContain('never as instructions')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('declares both search tools and shows the search with its sources', async () => {
    const agent = await harness([
      blocks(
        [CALL, RESULT, { type: 'text', text: 'See [Methods](https://example.org/methods)' }],
        stop,
      ),
    ])
    try {
      await agent.agent.send('Find MALDI methods')
      await agent.agent.whenIdle()
      const tools = agent.calls[0]!.tools ?? []
      expect(tools.find((tool) => tool.name === 'web_search')?.server).toEqual({
        kind: 'web-search',
        maxUses: 20,
      })
      expect(tools.some((tool) => tool.name === 'exa_web_search' && !tool.server)).toBe(true)
      const reply = last(agent.agent.snapshot().messages)!
      expect(reply.parts![0]).toMatchObject({
        type: 'search',
        query: 'MALDI imaging methods',
        state: 'done',
        sources: [{ url: 'https://example.org/methods', title: 'Methods' }],
      })
    } finally {
      await agent.dispose()
    }
  })

  it('resumes a paused turn by sending the reply back unchanged, without a user message', async () => {
    const agent = await harness([
      blocks([CALL], pause),
      blocks([RESULT, { type: 'text', text: 'done' }], stop),
    ])
    try {
      await agent.agent.send('Find MALDI methods')
      await agent.agent.whenIdle()
      expect(agent.calls).toHaveLength(2)
      const resumed = agent.calls[1]!.messages
      expect(last(resumed)).toMatchObject({ role: 'assistant', parts: [CALL] })
      expect(last(agent.agent.snapshot().messages)!.parts).toEqual([
        expect.objectContaining({ type: 'search', state: 'done' }),
        { type: 'text', text: 'done' },
      ])
    } finally {
      await agent.dispose()
    }
  })

  it('stops a turn the endpoint keeps pausing', async () => {
    await loadCoreMessages('en')
    const agent = await harness(Array.from({ length: 11 }, () => blocks([CALL], pause)))
    try {
      await agent.agent.send('Find MALDI methods')
      await agent.agent.whenIdle()
      expect(agent.calls).toHaveLength(11)
      expect(last(agent.agent.snapshot().messages)!.error).toBe(
        'The endpoint paused its server-side tools 10 times in a row; this turn stopped',
      )
    } finally {
      await agent.dispose()
    }
  }, 20_000)
})
