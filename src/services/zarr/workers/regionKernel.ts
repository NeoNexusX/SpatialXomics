import type { NumericData } from '../zarrReader'

export interface Bins {
  sum: Float64Array
  count: Int32Array
  last: Int32Array
}
export function bins(capacity: number): Bins {
  return {
    sum: new Float64Array(capacity),
    count: new Int32Array(capacity),
    last: new Int32Array(capacity).fill(-1),
  }
}
function grow(acc: Bins, min: number) {
  if (min <= acc.sum.length) return
  if (!Number.isSafeInteger(min)) throw new RangeError('Invalid m/z bin')
  const next = bins(2 ** Math.ceil(Math.log2(min)))
  next.sum.set(acc.sum)
  next.count.set(acc.count)
  next.last.set(acc.last)
  Object.assign(acc, next)
}

export interface RegionBatch {
  accumulators: Bins[]
  width: number
  data: NumericData[]
  sliceRow: number[]
  sliceFrom: number[]
  sliceTo: number[]
  sliceK0: number[]
  masks: number[]
}

export function accumulate({
  accumulators,
  width,
  data,
  sliceRow,
  sliceFrom,
  sliceTo,
  sliceK0,
  masks,
}: RegionBatch) {
  const axisMode = width === 0
  const regionCount = accumulators.length
  const sliceBegin = 0
  const sliceEnd = sliceRow.length
  const intensity = data[0] as Exclude<NumericData, BigInt64Array | BigUint64Array>
  const mz = data[1] as Exclude<NumericData, BigInt64Array | BigUint64Array> | undefined
  if (!axisMode) {
    // 先求这个 chunk 里会用到的最大箱号，一次扩容到位
    let maxKey = 0
    for (let s = sliceBegin; s < sliceEnd; s++) {
      for (let i = sliceFrom[s]!; i < sliceTo[s]!; i++) {
        const m = mz![i]!
        if (m > 0 && Number.isFinite(m)) {
          const key = Math.round(m / width)
          if (key > maxKey) maxKey = key
        }
      }
    }
    for (const acc of accumulators) grow(acc, maxKey + 1)
  }

  for (let s = sliceBegin; s < sliceEnd; s++) {
    const row = sliceRow[s]!
    const bits = masks[s]!
    const from = sliceFrom[s]!
    const to = sliceTo[s]!
    const k0 = sliceK0[s]! - from
    for (let i = from; i < to; i++) {
      const v = intensity[i]!
      if (v === 0 || !Number.isFinite(v)) continue
      let key: number
      if (axisMode) {
        key = k0 + i
      } else {
        const m = mz![i]!
        if (!(m > 0) || !Number.isFinite(m)) continue
        key = Math.round(m / width)
      }
      for (let r = 0; r < regionCount; r++) {
        if (!(bits & (1 << r))) continue
        const acc = accumulators[r]!
        acc.sum[key]! += v
        if (acc.last[key] !== row) {
          acc.last[key] = row
          acc.count[key]!++
        }
      }
    }
  }

  return accumulators
}
