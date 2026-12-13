import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  registerContextProviders,
  unregisterContextProviders,
} from '@/features/agent/bridge/analysisContext'
import { SystemPrompt } from '../../system-prompt'
import { ToolRuntime } from '../../tools'
import { apply } from '../index'

afterEach(() => unregisterContextProviders())

async function makeContext(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  apply(ctx)
  return ctx
}

function call(name: string, args: unknown = {}) {
  return { callId: `${name}-1`, name, arguments: args, signal: new AbortController().signal }
}

describe('get_kmeans availability wording', () => {
  it('points to the result page when the page has no analysis context at all', async () => {
    const ctx = await makeContext()
    try {
      const result = await ctx.tools.execute(call('get_kmeans', { withImage: false }))
      expect(result.content).toContain('KMeans clustering is not available in the current page context')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('asks the user to run KMeans when the page is fine but has no result yet', async () => {
    registerContextProviders({ kmeans: () => null })
    const ctx = await makeContext()
    try {
      const result = await ctx.tools.execute(call('get_kmeans', { withImage: false }))
      expect(result.content).toBe(
        'KMeans clustering is unavailable because it has not been computed on this page yet. ' +
          'Ask the user to enable UMAP / KMeans and run KMeans clustering, then call this again.',
      )
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

describe('get_pixel_spectrum cold read', () => {
  it('waits long enough for the first load and tells the model to call again on timeout', async () => {
    const ctx = await makeContext()
    try {
      const tool = ctx.tools.list().find((item) => item.name === 'get_pixel_spectrum')!
      expect(tool.timeoutMs).toBe(180_000)
      expect(tool.timeoutHint).toContain('Call get_pixel_spectrum again with the same arguments')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
