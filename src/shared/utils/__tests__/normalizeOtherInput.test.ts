import { beforeAll, describe, expect, it } from 'vitest'
import { loadCoreMessages } from '@/i18n'
import { englishOnlyError, normalizeOtherInput } from '../normalizeOtherInput'

beforeAll(() => loadCoreMessages('en'))

describe('normalizeOtherInput', () => {
  it.each([
    ['（Ａｂ１），；：！？', '(Ab1),;:!?'],
    ['a、b。【c】', 'a,b.[c]'],
    ['‘x’ “y”', `'x' "y"`],
    ['a‐b‑c‒d–e—f―g−80', 'a-b-c-d-e-f-g-80'],
    ['a\u3000b\u00A0c\td', 'a b c d'],
    ['a\u200Bb\uFEFFc\u00ADd', 'abcd'],
    ['  timsTOF   fleX（MALDI-2） ', 'timsTOF fleX(MALDI-2)'],
    ['小鼠 Ca²⁺ 10× 《a》 ·', '小鼠 Ca²⁺ 10× 《a》 ·'],
  ])('%j -> %j', (raw, expected) => {
    expect(normalizeOtherInput(raw)).toBe(expected)
  })
})

describe('englishOnlyError', () => {
  it('allows printable ASCII, Greek letters, µ and °', () => {
    // 微符号 U+00B5 与希腊字母 mu U+03BC 都允许
    const text = 'α-CHCA, β-actin, Ω; 5 \u00B5m, 37 °C, \u03BCM ~!@#$%^&*()_+{}|:"<>?`[]\\;\',./'
    expect(englishOnlyError(text)).toBe('')
  })

  it('names each unsupported character once, five at most', () => {
    expect(englishOnlyError('小鼠 kidney 小 Ca²⁺')).toBe(
      'English characters only. Not supported: 小, 鼠, ², ⁺',
    )
    expect(englishOnlyError('一二三四五六')).toContain('一, 二, 三, 四, 五…')
  })
})
