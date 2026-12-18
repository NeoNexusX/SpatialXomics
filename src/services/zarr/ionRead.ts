import type { ReadOptions } from './zarrReader'
import { clampMzTolerance } from '@/shared/config/defaults'
import { lowerBound, upperBound } from '@/shared/utils/bisect'
import { mzAxisRef, store, ionDims, dataModeRef } from './zarrSharedState'

/** A completed image and the exact integration window used to read it. */
export interface LoadedIonImage {
  readonly index: number
  readonly mz: number
  readonly tolerance: number
  readonly matrix: Float32Array
}

export async function readIonImage(
  index: number,
  requestedTolerance: number,
  options: ReadOptions = {},
): Promise<LoadedIonImage> {
  const requestStore = store
  const axis = mzAxisRef.value
  const dims = ionDims.value
  if (!requestStore || !axis || !dims || dataModeRef.value !== 'continuous')
    throw new Error('Ion-image dataset is unavailable')
  if (!Number.isInteger(index) || index < 0 || index >= axis.length)
    throw new RangeError('Invalid m/z index')
  const mz = axis[index]!
  const tolerance = clampMzTolerance(requestedTolerance)
  if (!Number.isFinite(mz)) throw new Error('Invalid axis m/z value')
  const start = lowerBound(axis, mz - tolerance)
  const end = upperBound(axis, mz + tolerance)
  const indices = Array.from({ length: end - start }, (_, offset) => start + offset)
  const matrix = await requestStore.getSummedIonImageByMzIndices(indices, options)
  options.signal?.throwIfAborted()
  if (store !== requestStore) throw new DOMException('Zarr session changed', 'AbortError')
  if (matrix.length !== dims.width * dims.height)
    throw new Error(
      `ion matrix size mismatch: expected ${dims.width * dims.height}, got ${matrix.length}`,
    )
  return { index, mz, tolerance, matrix }
}

/** Background consumers read their own image without changing the current selection. */
export async function loadIonMatrixByIndex(
  idx: number,
  tolerance: number,
  options: ReadOptions = {},
): Promise<Float32Array> {
  return (await readIonImage(idx, tolerance, options)).matrix
}

// ---- Binary search in m/z axis ----

export function findClosestMzIndex(target: number): number {
  const a = mzAxisRef.value
  if (!a || !a.length) return -1
  if (target <= a[0]!) return 0
  const lastIndex = a.length - 1
  if (target >= a[lastIndex]!) return lastIndex

  const lo = lowerBound(a, target)
  const prev = lo - 1
  return Math.abs(target - a[prev]!) <= Math.abs(a[lo]! - target) ? prev : lo
}
