import { expect, it } from 'vitest'
import { targetSummary } from '../index'

const ion = {
  label: 'm/z 182.0578 (axis 182.05780143646166, window 182.05770143646166–182.05790143646166 Da)',
  width: 760,
  height: 480,
}
const stats = { max: 1, mean: 0.5 }

it('prints an explicit m/z target once instead of repeating its label', () => {
  const out = targetSummary(1, undefined, ion, stats)
  expect(out).toBe(
    '#1 m/z 182.0578 (axis 182.05780143646166, window 182.05770143646166–182.05790143646166 Da); grid 760×480; stats {"max":1,"mean":0.5}',
  )
  expect(out.match(/m\/z 182\.0578/g)).toHaveLength(1)
})

it('marks annotation-rank labels as ranks so they do not read as a doubled panel index', () => {
  const out = targetSummary(2, '#3 Proline betaine [M+Na]+ | #8 Proline betaine [M+H]+', ion, stats)
  expect(out).toContain('#2 ranks #3 Proline betaine [M+Na]+ | #8 Proline betaine [M+H]+\n')
  expect(out).not.toContain('#2 #3')
  expect(out.endsWith('; grid 760×480; stats {"max":1,"mean":0.5}')).toBe(true)
})
