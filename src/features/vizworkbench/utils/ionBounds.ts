/** Half-open matrix edges. Black or low signal is not proof of a missing pixel. */
export interface IonBounds {
  left: number
  top: number
  width: number
  height: number
}

export function acquiredBounds(
  cols: number,
  rows: number,
  acquired?: Uint8Array | null,
  roi?: Uint8Array | null,
): IonBounds {
  if (!acquired && !roi) return { left: 0, top: 0, width: cols, height: rows }
  const size = cols * rows
  if ((acquired && acquired.length !== size) || (roi && roi.length !== size))
    throw new Error('Mask and image dimensions differ')
  let left = cols,
    top = rows,
    right = -1,
    bottom = -1
  for (let i = 0; i < size; i++) {
    if ((acquired && !acquired[i]) || (roi && !roi[i])) continue
    const x = i % cols,
      y = Math.floor(i / cols)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = y
  }
  if (right < 0) throw new Error('No acquired pixels in this view')
  return { left, top, width: right - left + 1, height: bottom - top + 1 }
}
