import { afterEach, describe, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/shared/config/storageKeys'
import { readModelPreferences, resolveGeneration, saveModelPreferences } from '../modelLimits'
import { parseModelListing } from '../modelListing'

const endpoint = {
  endpoint: 'anthropic',
  baseUrl: 'https://llm.test/v1',
  apiKey: 'test',
  source: 'user',
} as const

describe('per-model generation settings', () => {
  afterEach(() => localStorage.removeItem(STORAGE_KEYS.agentModelLimits))

  it('uses a 1M window in the absence of model metadata, with separate output limits', () => {
    expect(resolveGeneration({}, {})).toMatchObject({
      contextWindow: 1_048_576,
      maxTokens: 65_536,
      effort: 'high',
      outputLimit: 393_216,
      error: '',
    })
    expect(resolveGeneration({}, { effort: 'max' }).maxTokens).toBe(131_072)
    expect(resolveGeneration({}, { maxTokens: 393_216 })).toMatchObject({
      maxTokens: 393_216,
      error: '',
    })
    expect(resolveGeneration({}, { maxTokens: 393_217 }).error).toBeTruthy()
  })

  it('uses declared limits for automatic settings and rejects invalid explicit values', () => {
    const model = {
      context: { contextWindow: 128_000 },
      maxOutputTokens: 16_384,
      efforts: ['low', 'high'] as const,
    }
    expect(resolveGeneration(model, {})).toMatchObject({
      contextWindow: 128_000,
      maxTokens: 16_384,
      error: '',
    })
    expect(resolveGeneration(model, { contextWindow: 64_000, maxTokens: 16_384 })).toMatchObject({
      contextWindow: 64_000,
      maxTokens: 16_384,
      error: '',
    })
    expect(resolveGeneration(model, { contextWindow: 128_001 }).error).toBeTruthy()
    expect(resolveGeneration(model, { maxTokens: 16_385 }).error).toBeTruthy()
    expect(resolveGeneration(model, { effort: 'max' }).error).toBeTruthy()
    expect(resolveGeneration({}, { contextWindow: 32768, maxTokens: 32767 }).error).toBeTruthy()
    // 模型只支持 low 时自动回退到 low，且上下文输入过小时不产出负的输出额度
    expect(resolveGeneration({ efforts: ['low'] }, {})).toMatchObject({ effort: 'low', error: '' })
    const typing = resolveGeneration({}, { contextWindow: 2 })
    expect(typing.error).toBeTruthy()
    expect(typing.outputLimit).toBeGreaterThan(0)
    expect(typing.automaticOutput).toBeGreaterThan(0)
  })

  it('recognizes declared effort levels without guessing by model name', () => {
    const models = parseModelListing({
      data: [{ id: 'm', effort: { supported_levels: ['high', 'medium', 'low'] } }, { id: 'n' }],
    })
    expect(models).toEqual([{ id: 'm', efforts: ['low', 'high'] }, { id: 'n' }])
  })

  it('honors the SDK capability flags, including an explicit lack of effort support', () => {
    const result = parseModelListing({
      data: [
        {
          id: 'limited',
          capabilities: {
            effort: {
              supported: true,
              low: { supported: true },
              high: { supported: true },
              max: { supported: false },
            },
          },
        },
        { id: 'none', capabilities: { effort: { supported: false } } },
      ],
    })
    expect(result[0]?.efforts).toEqual(['low', 'high'])
    expect(result[1]?.efforts).toEqual([])
    expect(resolveGeneration({ efforts: result[1]!.efforts }, {}).error).toBeTruthy()
  })

  it('retains old numeric overrides and resets only the requested endpoint and model', () => {
    const key = JSON.stringify(['anthropic', endpoint.baseUrl, 'm'])
    localStorage.setItem(STORAGE_KEYS.agentModelLimits, JSON.stringify({ [key]: 256_000 }))
    expect(readModelPreferences(endpoint, 'm')).toEqual({ contextWindow: 256_000 })
    saveModelPreferences(endpoint, 'other', { effort: 'low', maxTokens: 1000 })
    saveModelPreferences(endpoint, 'm', {})
    expect(readModelPreferences(endpoint, 'm')).toEqual({})
    expect(readModelPreferences(endpoint, 'other')).toEqual({ effort: 'low', maxTokens: 1000 })
    expect(
      readModelPreferences({ ...endpoint, baseUrl: 'https://elsewhere.test/v1' }, 'other'),
    ).toEqual({})
    expect(localStorage.getItem(STORAGE_KEYS.agentModelLimits)).not.toContain('apiKey')
  })
})
