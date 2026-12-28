import { describe, expect, it } from 'vitest'
import { normalizePolarity } from '../polarity'

describe('normalizePolarity', () => {
  it.each(['Positive', ' positive ', 'pos', '+', 'positive scan'])(
    'reads %j as positive',
    (value) => {
      expect(normalizePolarity(value)).toBe('positive')
    },
  )

  it.each(['Negative', 'NEG', '-'])('reads %j as negative', (value) => {
    expect(normalizePolarity(value)).toBe('negative')
  })

  it.each(['', undefined, null, 'unknown'])('returns null for %j', (value) => {
    expect(normalizePolarity(value)).toBeNull()
  })
})
