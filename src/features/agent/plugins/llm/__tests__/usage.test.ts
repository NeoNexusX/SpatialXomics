import { describe, expect, it } from 'vitest'
import { cacheRatio, recordUsage, totalInputTokens } from '../usage'
import { rateText } from '../../../components/ai-elements/usageFormat'

describe('cache accounting', () => {
  it('weights by total input, including writes and excluding output', () => {
    const first = recordUsage(undefined, {
      inputTokens: 5,
      cacheReadTokens: 90,
      cacheWriteTokens: 5,
      outputTokens: 300,
    })
    const sum = recordUsage(first, { inputTokens: 900, outputTokens: 42, cacheReadTokens: 0 })
    expect(totalInputTokens(sum)).toBe(1000)
    expect(cacheRatio(sum)).toBe(0.09)
    expect(sum).toMatchObject({ requests: 2, reports: 2, cacheReports: 2 })
    expect(rateText(sum)).toBe('9%')
  })

  it('keeps absence distinct from a measured zero, even after a failed request', () => {
    const missing = recordUsage(undefined, { inputTokens: 80, outputTokens: 1 })
    expect(rateText(missing)).toBe('—')
    const recorded = recordUsage(missing, { inputTokens: 10, cacheReadTokens: 10, outputTokens: 4 })
    const interrupted = recordUsage(recorded, undefined)
    expect(interrupted).toMatchObject({ requests: 3, reports: 2, cacheReports: 1 })
    expect(rateText(interrupted)).toBe('≈ 10%')
    expect(cacheRatio({ inputTokens: 0, outputTokens: 1, cacheReadTokens: 0 })).toBeUndefined()
  })
})
