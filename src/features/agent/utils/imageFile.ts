/** 聊天附件的图片处理：读成 dataURL，过大的先等比缩小，体积过大的重新压缩 */

const MAX_IMAGE_DIMENSION = 1568
/** 单张图片的体积上限（解码后） */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const JPEG_QUALITIES = [0.85, 0.75, 0.6]

/** 只收模型普遍接受的位图格式；gif/bmp/tiff 压缩链路不认、直传又几乎必被拒 */
export function isSupportedImage(file: File): boolean {
  return /^image\/(png|jpe?g|webp)$/i.test(file.type)
}

export interface UploadedImage {
  dataUrl: string
  name: string
  width: number
  height: number
}

export function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function fileToImage(file: File): Promise<UploadedImage> {
  const original = (await blobDataUrl(file)).replace(/^data:image\/jpg;/i, 'data:image/jpeg;')
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('image decode failed'))
    el.src = original
  })
  const longest = Math.max(image.width, image.height)
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / longest)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  if (scale === 1 && file.size <= MAX_IMAGE_BYTES)
    return { dataUrl: original, name: file.name, width, height }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  // 先铺白底再画：canvas 默认全透明，PNG 透明区域经 JPEG 编码会变纯黑，
  // 截图带透明底时模型收到的会是一张黑卡
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  for (const quality of JPEG_QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    )
    if (blob?.size && blob.size <= MAX_IMAGE_BYTES)
      return { dataUrl: await blobDataUrl(blob), name: file.name, width, height }
  }
  throw new Error('Image exceeds the upload size limit')
}
