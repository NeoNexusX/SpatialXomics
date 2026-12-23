import { i18n } from '@/i18n'

/**
 * 日期 / 数字按界面语言（不是浏览器语言）格式化，空值返回空串，占位符由各自的模板决定。
 *
 * 不负责解析：后端那种不带时区后缀的 UTC 时间戳要先过 shared/utils/date.ts 的
 * parseUtcDate()，否则会差 8 小时。
 */
function currentLocale(): string {
  return i18n.global.locale.value
}

type DateInput = Date | string | number | null | undefined

type DateFormat = 'toLocaleDateString' | 'toLocaleString' | 'toLocaleTimeString'

function formatLocalDate(
  value: DateInput,
  method: DateFormat,
  options?: Intl.DateTimeFormatOptions,
): string {
  if (value == null || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date[method](currentLocale(), options)
}

/** options 用来换写法，比如 { month: 'short', day: 'numeric' } 得到「11月3日」/「Nov 3」 */
export function formatDate(value?: DateInput, options?: Intl.DateTimeFormatOptions): string {
  return formatLocalDate(value, 'toLocaleDateString', options)
}

export function formatDateTime(value?: DateInput): string {
  return formatLocalDate(value, 'toLocaleString')
}

export function formatTime(value?: DateInput): string {
  return formatLocalDate(value, 'toLocaleTimeString')
}

/** 数字千分位 */
export function formatNumber(value?: number | null): string {
  return (value ?? 0).toLocaleString(currentLocale())
}

export function formatBytes(bytes?: number): string {
  if (bytes == null || Number.isNaN(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toFixed(1)} ${units[i]}`
}

/** 像素尺寸「50 × 50 μm」；只有一边时另一边写 —，两边都没有返回空串 */
export function formatPixelSize(x?: number | null, y?: number | null): string {
  return x == null && y == null ? '' : `${x ?? '—'} × ${y ?? '—'} μm`
}
