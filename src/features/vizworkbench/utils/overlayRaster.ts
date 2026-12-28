import { canvas2d } from '@/shared/utils/canvas'
import { isSelected, type Selection } from './selection'

/** 选中簇覆盖的像素（1 = 是）；负标签是背景，永远不算 */
export function clusterMask(labels: Int32Array, selected: Selection<number>): Uint8Array {
  const mask = new Uint8Array(labels.length)
  for (let i = 0; i < labels.length; i++) {
    const id = labels[i]!
    if (id >= 0 && isSelected(selected, id)) mask[i] = 1
  }
  return mask
}

/** RGB 栅格 → RGBA，mask 以外全透明。前景只看 mask：黑色也可能是有效像素 */
export function overlayPixels(rgb: Uint8Array, mask: Uint8Array, alpha = 255): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(mask.length * 4)
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    rgba[i * 4] = rgb[i * 3]!
    rgba[i * 4 + 1] = rgb[i * 3 + 1]!
    rgba[i * 4 + 2] = rgb[i * 3 + 2]!
    rgba[i * 4 + 3] = alpha
  }
  return rgba
}

/** 把 RGBA 栅格画成放大 scale 倍的画布（最近邻，像素边缘保持清晰） */
export function overlayCanvas(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
): HTMLCanvasElement {
  const source = canvas2d(width, height)
  const image = source.ctx.createImageData(width, height)
  image.data.set(rgba)
  source.ctx.putImageData(image, 0, 0)
  const { canvas, ctx } = canvas2d(width * scale, height * scale)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(source.canvas, 0, 0, canvas.width, canvas.height)
  return canvas
}
