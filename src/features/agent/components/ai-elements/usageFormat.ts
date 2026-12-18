import { cacheRatio, type UsageSummary } from '../../plugins/llm'

export const countText = (count?: number) => (count === undefined ? '—' : count.toLocaleString())

function percentText(ratio?: number): string {
  return ratio === undefined
    ? '—'
    : ratio.toLocaleString(undefined, {
        style: 'percent',
        maximumFractionDigits: 2,
      })
}

export function rateText(usage: UsageSummary) {
  const ratio = cacheRatio(usage)
  const partial = usage.cacheReports < usage.requests
  return (partial && ratio !== undefined ? '≈ ' : '') + percentText(ratio)
}
