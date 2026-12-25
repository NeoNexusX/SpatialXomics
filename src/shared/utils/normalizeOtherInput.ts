/**
 * 自填文本（下拉选 Other、元数据标签等）的统一规则：只收英文（可打印 ASCII）、希腊字母、µ 和 °。
 * 能确定对应关系的字符（全角字符、中文标点、弯引号、破折号、特殊空格）先换成 ASCII，不算错误。
 */

import { t } from '@/i18n'

/** 提示里最多列出几个不支持的字符 */
const MAX_LISTED_CHARS = 5

const DISALLOWED_RE = /[^\x20-\x7E\u0391-\u03A9\u03B1-\u03C9\u00B5\u00B0]/gu

/** 输入框原文 → 提交值：换掉能确定对应的字符，去首尾空格并合并连续空格 */
export function normalizeOtherInput(raw: string): string {
  return raw
    .replace(/\p{Cf}/gu, '') // 零宽字符等不可见字符
    .replace(/[\uFF01-\uFF5E]/g, (c) => c.normalize('NFKC')) // 全角 → 半角
    .replace(/、/g, ',')
    .replace(/。/g, '.')
    .replace(/【/g, '[')
    .replace(/】/g, ']')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-') // 连字符、破折号、减号
    .replace(/\s+/g, ' ')
    .trim()
}

export function hasDisallowedChars(text: string): boolean {
  return text.search(DISALLOWED_RE) !== -1
}

/** 含不支持的字符时返回提示，合规返回 '' */
export function englishOnlyError(text: string): string {
  const chars = [...new Set(text.match(DISALLOWED_RE))]
  if (!chars.length) return ''
  const listed = chars.slice(0, MAX_LISTED_CHARS).join(t('common.format.listSeparator'))
  return t('common.input.englishOnly', {
    chars: chars.length > MAX_LISTED_CHARS ? `${listed}…` : listed,
  })
}
