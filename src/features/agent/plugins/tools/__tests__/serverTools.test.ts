import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { PromptContext } from '../../system-prompt'
import { defineTool } from '../index'
import { runTool, toolContext } from '../../../__tests__/toolContext'

const SERVER = {
  name: 'web_search',
  category: 'web' as const,
  description: 'Web search run by the model endpoint',
  server: { kind: 'web-search' as const, maxUses: 20 },
}

describe('server tools in ctx.tools', () => {
  it('lists the server tool among the schemas with its server spec and empty parameters', async () => {
    const ctx = await toolContext()
    ctx.tools.registerServer(SERVER)
    expect(ctx.tools.schemas()).toEqual([
      {
        name: 'web_search',
        description: SERVER.description,
        parameters: { type: 'object', properties: {} },
        server: { kind: 'web-search', maxUses: 20 },
      },
    ])
    const prompt = ctx.systemPrompt.render({
      binding: { datasetId: 'd', generation: 1, page: {} },
    } as PromptContext)
    expect(prompt).toContain('- web_search (web, run by the model endpoint)')
  })

  it('shares one name space with client tools, because endpoints reject duplicate names', async () => {
    const ctx = await toolContext()
    ctx.tools.registerServer(SERVER)
    const client = defineTool({
      name: 'web_search',
      description: 'x',
      parameters: {},
      execute: async () => 'x',
    })
    expect(() => ctx.tools.register(client)).toThrow('already registered')
    expect(() => ctx.tools.registerServer(SERVER)).toThrow('already registered')
  })

  it("drops a plugin's tools when that plugin is unloaded, so the names are free again", async () => {
    const ctx = await toolContext()
    const client = defineTool({
      name: 'client',
      description: 'x',
      parameters: {},
      execute: async () => 'x',
    })
    const plugin = {
      inject: ['tools'],
      apply(scope: Context) {
        scope.tools.register(client)
        scope.tools.registerServer(SERVER)
      },
    }
    const fiber = await ctx.plugin(plugin)
    expect(ctx.tools.schemas()).toHaveLength(2)
    await fiber.dispose()
    expect(ctx.tools.schemas()).toEqual([])
    await ctx.plugin(plugin)
    expect(ctx.tools.schemas()).toHaveLength(2)
  })

  it('rejects a non-positive search budget', async () => {
    const ctx = await toolContext()
    expect(() =>
      ctx.tools.registerServer({ ...SERVER, server: { kind: 'web-search', maxUses: 0 } }),
    ).toThrow('maxUses must be a positive integer')
  })

  it('answers a client-style call to the server tool with an error the model can act on', async () => {
    const ctx = await toolContext()
    ctx.tools.registerServer(SERVER)
    const args = { query: 'q' }
    const result = await runTool(ctx, 'web_search', args, { allowedTools: ['web_search'] })
    expect(result).toMatchObject({ isError: true, error: { code: 'SERVER_TOOL' } })
    expect(result.content).toContain('use another tool')

    const disallowed = await runTool(ctx, 'web_search', args, { allowedTools: ['get_page'] })
    expect(disallowed).toMatchObject({ isError: true, error: { code: 'UNKNOWN_TOOL' } })
  })
})
