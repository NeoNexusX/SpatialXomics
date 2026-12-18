/**
 * ctx.attachments 服务：聊天图片的保存、还原和展示地址。
 * 图片字节存在会话存储里，消息只保留引用。地址按存储缓存，会话关闭时释放。
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { blobDataUrl, MAX_IMAGE_BYTES } from '../../utils/imageFile'
import type { ChatMessage, ImageAttachment, ToolImage } from '../llm'
import type { ImageSlot } from './context'
import type { SessionStorage } from '../session-persistence'

export * from './context'
export { blobDataUrl }

declare module '@deepseek-ai/cordis' {
  interface Context {
    attachments: Attachments
  }
}

/** 长边超过这个值的工具图先缩小。图片多时服务商会限制单张尺寸 */
export const MAX_IMAGE_SIDE = 3000
/** 请求用的 base64 缓存上限，够放下一次请求的全部图片 */
const ENCODED_CACHE_CHARS = 48 * 1024 * 1024

export function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

function dataUrlBytes(base64: string): Uint8Array<ArrayBuffer> {
  const data = atob(base64)
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  return bytes
}

/** Upload metadata. The label is the original file name. */
export interface ImageMeta {
  label?: string
  width?: number
  height?: number
}

export async function saveImage(
  storage: SessionStorage,
  dataUrl: string,
  meta: ImageMeta = {},
): Promise<ImageAttachment> {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/.exec(dataUrl)
  if (!match) throw new Error('Unsupported image attachment')
  const bytes = dataUrlBytes(match[2]!)
  const mime = match[1]!
  const id = await storage.putArtifact(new Blob([bytes], { type: mime }))
  const ref: ImageAttachment = { id, mime, bytes: bytes.byteLength }
  if (meta.label) ref.label = meta.label
  if (meta.width && meta.height) Object.assign(ref, { width: meta.width, height: meta.height })
  return ref
}

/** 浏览器里才能缩放；测试环境没有画布时原样返回 */
async function fitDataUrl(dataUrl: string, mime: ToolImage['mime'], scale: number) {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined')
    return undefined
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const bitmap = await createImageBitmap(new Blob([dataUrlBytes(base64)], { type: mime }))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  try {
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  } finally {
    bitmap.close()
  }
  const blob = await canvas.convertToBlob({ type: mime, quality: 0.9 })
  return { dataUrl: await blobDataUrl(blob), width, height }
}

async function fitToolImage(image: ToolImage): Promise<ToolImage> {
  const scale = MAX_IMAGE_SIDE / Math.max(image.width, image.height)
  if (!(scale < 1)) return image
  const fitted = await fitDataUrl(image.dataUrl, image.mime, scale)
  if (!fitted) return image
  const clean = image.cleanDataUrl && (await fitDataUrl(image.cleanDataUrl, image.mime, scale))
  return { ...image, ...fitted, ...(clean ? { cleanDataUrl: clean.dataUrl } : {}) }
}

// Check the base64 envelope, decoded size and file signature without decoding
// a multi-megabyte payload twice before it reaches storage.
function validateImageData(url: string, mime: ToolImage['mime'], index: number) {
  const prefix = `data:${mime};base64,`
  if ((mime !== 'image/png' && mime !== 'image/jpeg') || !url.startsWith(prefix))
    throw new Error(`Invalid tool image #${index + 1} MIME`)
  const encoded = url.slice(prefix.length)
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0
  const length = encoded.length - padding
  if (
    length % 4 === 1 ||
    (padding && encoded.length % 4 !== 0) ||
    Math.floor((length * 3) / 4) > MAX_IMAGE_BYTES ||
    /[^a-z0-9+/]/i.test(encoded.slice(0, length)) ||
    !atob(encoded.slice(0, 12)).startsWith(
      mime === 'image/png' ? '\x89PNG\r\n\x1a\n' : '\xff\xd8\xff',
    )
  )
    throw new Error(`Invalid tool image #${index + 1} file or size`)
}

export function validateToolImages(images: ToolImage[]): void {
  if (images.length < 1 || images.length > 4)
    throw new Error('Tools must return 1–4 image attachments')
  for (const [index, image] of images.entries()) {
    validateImageData(image.dataUrl, image.mime, index)
    if (image.cleanDataUrl !== undefined) validateImageData(image.cleanDataUrl, image.mime, index)
    if (
      !Number.isSafeInteger(image.width) ||
      !Number.isSafeInteger(image.height) ||
      image.width <= 0 ||
      image.height <= 0
    )
      throw new Error(`Invalid tool image #${index + 1} dimensions`)
  }
}

export async function discardAttachments(storage: SessionStorage, refs: ImageAttachment[]) {
  const ids = refs.flatMap((ref) => (ref.cleanId ? [ref.id, ref.cleanId] : [ref.id]))
  await Promise.allSettled(ids.map((id) => storage.deleteArtifact(id)))
}

interface UrlCache {
  loading: Map<string, Promise<string>>
  urls: Map<string, string>
}

/** 请求用的 base64，按最近使用淘汰。图片不可变，同一个 id 的字节永远一样 */
interface EncodedCache {
  entries: Map<string, string>
  chars: number
}

export class Attachments extends Service {
  private caches = new WeakMap<SessionStorage, UrlCache>()
  private encoded = new WeakMap<SessionStorage, EncodedCache>()

  constructor(ctx: Context) {
    super(ctx, 'attachments')
  }

  save(storage: SessionStorage, dataUrl: string, meta?: ImageMeta): Promise<ImageAttachment> {
    return saveImage(storage, dataUrl, meta)
  }

  async saveTools(
    storage: SessionStorage,
    images: ToolImage[],
    signal: AbortSignal,
  ): Promise<ImageAttachment[]> {
    if (!images.length) return []
    signal.throwIfAborted()
    const fitted = await Promise.all(images.map(fitToolImage))
    validateToolImages(fitted)
    const saved: ImageAttachment[] = []
    try {
      for (const image of fitted) {
        signal.throwIfAborted()
        const { width, height, label, overview, view } = image
        const attachment = await this.save(storage, image.dataUrl, { label, width, height })
        if (overview) attachment.overview = true
        if (view !== undefined) attachment.view = view
        saved.push(attachment)
        this.remember(storage, attachment.id, image.dataUrl)
        if (image.cleanDataUrl) {
          signal.throwIfAborted()
          attachment.cleanId = (await this.save(storage, image.cleanDataUrl)).id
        }
      }
      signal.throwIfAborted()
      return saved
    } catch (error) {
      await discardAttachments(storage, saved)
      throw error
    }
  }

  /**
   * 把选中位置的图片换成请求要发的 dataURL。读不到的图片不让整个请求失败，
   * 交给调用方记成卸载
   */
  async hydrate(
    storage: SessionStorage,
    messages: ChatMessage[],
    slots: ReadonlyMap<number, readonly ImageSlot[]>,
  ) {
    const missing: { seq: number; index: number }[] = []
    // Recalling the same artifact keeps every slot, but shares the in-flight read.
    const reads = new Map<string, Promise<string>>()
    const hydrated = await Promise.all(
      messages.map(async (message, position) => {
        const batch = slots.get(position)
        if (!batch?.length || message.role === 'assistant') return message
        const images = await Promise.all(
          batch.map(async (slot) => {
            try {
              const { id } = slot.ref
              const read = reads.get(id) ?? this.encode(storage, slot.ref)
              reads.set(id, read)
              return await read
            } catch {
              missing.push({ seq: slot.seq, index: slot.index })
              return undefined
            }
          }),
        )
        return { ...message, images: images.filter((url): url is string => !!url) }
      }),
    )
    return { messages: hydrated, missing }
  }

  private async encode(storage: SessionStorage, ref: ImageAttachment): Promise<string> {
    const cached = this.recall(storage, ref.id)
    if (cached) return cached
    const blob = await storage.getArtifact(ref.id)
    if (!blob.size) throw new Error('Empty image artifact')
    const url = await blobDataUrl(new Blob([blob], { type: ref.mime }))
    this.remember(storage, ref.id, url)
    return url
  }

  private recall(storage: SessionStorage, id: string): string | undefined {
    const cache = this.encoded.get(storage)
    const url = cache?.entries.get(id)
    if (url === undefined) return undefined
    cache!.entries.delete(id)
    cache!.entries.set(id, url)
    return url
  }

  private remember(storage: SessionStorage, id: string, url: string): void {
    let cache = this.encoded.get(storage)
    if (!cache) {
      cache = { entries: new Map(), chars: 0 }
      this.encoded.set(storage, cache)
    }
    if (cache.entries.has(id)) return
    cache.entries.set(id, url)
    cache.chars += url.length
    for (const [key, value] of cache.entries) {
      if (cache.chars <= ENCODED_CACHE_CHARS || key === id) break
      cache.entries.delete(key)
      cache.chars -= value.length
    }
  }

  /** 已经加载好的展示地址 */
  urlOf(storage: SessionStorage, id: string): string | undefined {
    return this.caches.get(storage)?.urls.get(id)
  }

  /** 这张图片已经开始加载，或者已经加载好了 */
  requested(storage: SessionStorage, id: string): boolean {
    return this.caches.get(storage)?.loading.has(id) ?? false
  }

  load(storage: SessionStorage, id: string): Promise<string> {
    let cache = this.caches.get(storage)
    if (!cache) {
      cache = { loading: new Map(), urls: new Map() }
      this.caches.set(storage, cache)
    }
    const cached = cache.loading.get(id)
    if (cached) return cached
    const owner = cache
    const loading = storage.getArtifact(id).then(async (blob) => {
      const url =
        typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(blob)
          : await blobDataUrl(blob)
      if (this.caches.get(storage) !== owner) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url)
        throw new Error('Conversation changed')
      }
      owner.urls.set(id, url)
      return url
    })
    owner.loading.set(id, loading)
    return loading
  }

  /** 会话关闭后释放它的展示地址，迟到的加载结果也会被丢弃 */
  release(storage: SessionStorage): void {
    this.encoded.delete(storage)
    const cache = this.caches.get(storage)
    if (!cache) return
    for (const url of cache.urls.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    this.caches.delete(storage)
  }
}
