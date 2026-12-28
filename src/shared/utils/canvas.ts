/** 新建一块画布和它的 2D 上下文；拿不到上下文（画布过大等）时抛错 */
export function canvas2d(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas rendering is unavailable')
  return { canvas, ctx }
}
