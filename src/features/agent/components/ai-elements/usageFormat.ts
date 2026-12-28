import { i18n } from '@/i18n'
import { formatNumber } from '@/shared/utils/format'
import { cacheRatio, type UsageSummary } from '../../plugins/llm'

export const countText = (count?: number) => (count === undefined ? '—' : formatNumber(count))

function percentText(ratio?: number): string {
  return ratio === undefined
    ? '—'
    : ratio.toLocaleString(i18n.global.locale.value, {
        style: 'percent',
        maximumFractionDigits: 2,
      })
}

export function rateText(usage: UsageSummary) {
  const ratio = cacheRatio(usage)
  const partial = usage.cacheReports < usage.requests
  return (partial && ratio !== undefined ? '≈ ' : '') + percentText(ratio)
}
