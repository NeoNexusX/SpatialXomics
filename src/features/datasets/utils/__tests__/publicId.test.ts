import { describe, expect, it } from 'vitest'
import { isValidPublicId } from '../publicId'

describe('isValidPublicId', () => {
  it('accepts exactly 16 alphanumeric chars', () => {
    expect(isValidPublicId('aBcDeFgHiJkLmNoP')).toBe(true)
    expect(isValidPublicId('0123456789abcdef')).toBe(true)
  })

  it('rejects wrong length, symbols, and non-strings', () => {
    for (const bad of ['', 'aBcDeFgHiJkLmNo', 'aBcDeFgHiJkLmNoPQ', 'aBcDeFgHiJkLmNo-', 42, null]) {
      expect(isValidPublicId(bad)).toBe(false)
    }
  })
})
