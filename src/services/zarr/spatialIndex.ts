export interface SpatialIndex {
  table: Int32Array
  acquired: Uint8Array
  pixelToCell: Int32Array
}

export function buildSpatialIndex(
  coords: Uint32Array,
  height: number,
  width: number,
  base: number,
): SpatialIndex {
  const table = new Int32Array(height * width).fill(-1)
  const acquired = new Uint8Array(table.length)
  const pixelToCell = new Int32Array(coords.length / 3).fill(-1)
  for (let p = 0; p < pixelToCell.length; p++) {
    const x = coords[3 * p]! - base
    const y = coords[3 * p + 1]! - base
    if (x < 0 || x >= width || y < 0 || y >= height) continue
    const cell = y * width + x
    pixelToCell[p] = cell
    // Picking selects the first acquired pixel. Rasterization keeps the last.
    if (table[cell] === -1) table[cell] = p
    acquired[cell] = 1
  }
  return { table, acquired, pixelToCell }
}
