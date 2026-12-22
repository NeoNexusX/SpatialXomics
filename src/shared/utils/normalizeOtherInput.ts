/**
 * 自填文本（下拉选 Other、元数据标签等）的统一规则：只收英文（可打印 ASCII）、希腊字母、µ 和 °。
 * 能确定对应关系的字符（全角字符、中文标点、弯引号、破折号、特殊空格）先换成 ASCII，不算错误。
 */

import { t } from '@/i18n'

const DEFAULT_MAX_LENGTH = 50
/** 提示里最多列出几个不支持的字符 */
const MAX_LISTED_CHARS = 5

const DISALLOWED_RE = /[^\x20-\x7E\u0391-\u03A9\u03B1-\u03C9\u00B5\u00B0]/gu

const ASCII_EQUIVALENTS: Record<string, string> = {
  '、': ',',
  '。': '.',
  '【': '[',
  '】': ']',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  // 连字符、各种破折号和减号
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\u2015': '-',
  '\u2212': '-',
}
const EQUIVALENT_RE = new RegExp(`[${Object.keys(ASCII_EQUIVALENTS).join('')}]`, 'g')

/** 换掉能确定对应的字符；除去零宽字符外都是一换一，长度不变 */
export function toAsciiEquivalents(text: string): string {
  return text
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(EQUIVALENT_RE, (c) => ASCII_EQUIVALENTS[c] ?? c)
    .replace(/\s/g, ' ')
}

/** 不在允许范围内的字符，去重后按出现顺序返回 */
export function findDisallowedChars(text: string): string[] {
  return [...new Set(text.match(DISALLOWED_RE))]
}

/** 列出不支持的字符供提示使用；全部合规时返回 '' */
export function describeDisallowedChars(text: string): string {
  const chars = findDisallowedChars(text)
  if (!chars.length) return ''
  const listed = chars.slice(0, MAX_LISTED_CHARS).join(t('common.input.charSeparator'))
  return chars.length > MAX_LISTED_CHARS ? `${listed}…` : listed
}

export function englishOnlyError(text: string): string {
  const chars = describeDisallowedChars(text)
  return chars ? t('common.input.englishOnly', { chars }) : ''
}

/** 输入框原文 → 提交值：换掉可对应的字符，去首尾空格并合并连续空格 */
export function normalizeOtherInput(raw: string): string {
  return toAsciiEquivalents(raw).trim().replace(/\s+/g, ' ')
}

export function validateOtherInput(value: string, maxLength = DEFAULT_MAX_LENGTH): string {
  const normalized = normalizeOtherInput(value)

  if (!normalized) {
    return ''
  }

  if (normalized.length > maxLength) {
    return t('common.input.otherTooLong', { max: maxLength })
  }

  return englishOnlyError(normalized)
}
