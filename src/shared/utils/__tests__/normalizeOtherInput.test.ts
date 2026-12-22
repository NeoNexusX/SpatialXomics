import { beforeAll, describe, expect, it } from 'vitest'
import { loadCoreMessages } from '@/i18n'
import {
  describeDisallowedChars,
  englishOnlyError,
  findDisallowedChars,
  normalizeOtherInput,
  toAsciiEquivalents,
  validateOtherInput,
} from '../normalizeOtherInput'

beforeAll(() => loadCoreMessages('en'))

describe('toAsciiEquivalents', () => {
  it('maps full-width forms, Chinese punctuation, curly quotes and dashes one to one', () => {
    expect(toAsciiEquivalents('（Ａｂ１），；：！？')).toBe('(Ab1),;:!?')
    expect(toAsciiEquivalents('a、b。【c】')).toBe('a,b.[c]')
    expect(toAsciiEquivalents('‘x’ “y”')).toBe(`'x' "y"`)
    expect(toAsciiEquivalents('a‐b‑c‒d–e—f―g−80')).toBe('a-b-c-d-e-f-g-80')
  })

  it('turns special spaces into plain spaces and drops zero-width characters', () => {
    expect(toAsciiEquivalents('a\u3000b\u00A0c\td')).toBe('a b c d')
    expect(toAsciiEquivalents('a\u200Bb\uFEFF')).toBe('ab')
  })

  it('leaves characters without a clear ASCII match untouched', () => {
    expect(toAsciiEquivalents('小鼠 Ca²⁺ 10× 《a》 ·')).toBe('小鼠 Ca²⁺ 10× 《a》 ·')
  })
})

describe('findDisallowedChars', () => {
  it('allows printable ASCII, Greek letters, µ and °', () => {
    // 微符号 U+00B5 与希腊字母 mu U+03BC 都允许
    const text = 'α-CHCA, β-actin, Ω; 5 \u00B5m, 37 °C, \u03BCM ~!@#$%^&*()_+{}|:"<>?`[]\\;\',./'
    expect(findDisallowedChars(text)).toEqual([])
  })

  it('lists other characters once, in order of appearance', () => {
    expect(findDisallowedChars('小鼠 kidney 小')).toEqual(['小', '鼠'])
    expect(findDisallowedChars('Sjögren Ca²⁺ 😀')).toEqual(['ö', '²', '⁺', '😀'])
  })
})

describe('messages', () => {
  it('names at most five characters', () => {
    expect(describeDisallowedChars('Mouse')).toBe('')
    expect(englishOnlyError('乳腺')).toBe('English characters only. Not supported: 乳, 腺')
    expect(describeDisallowedChars('一二三四五六')).toBe('一, 二, 三, 四, 五…')
  })
})

describe('normalizeOtherInput / validateOtherInput', () => {
  it('keeps the case as typed and only tidies spaces and punctuation', () => {
    expect(normalizeOtherInput('  timsTOF   fleX（MALDI-2） ')).toBe('timsTOF fleX(MALDI-2)')
  })

  it('reports length before characters, and passes valid or empty text', () => {
    expect(validateOtherInput('')).toBe('')
    expect(validateOtherInput('DHB (2,5-Dihydroxybenzoic acid)')).toBe('')
    expect(validateOtherInput('a'.repeat(51))).toBe('Please keep the value under 50 characters.')
    expect(validateOtherInput('肝脏')).toBe('English characters only. Not supported: 肝, 脏')
  })
})
