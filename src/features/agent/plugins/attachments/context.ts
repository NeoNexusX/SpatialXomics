import type { ChatMessage, ImageAttachment } from '../llm'
import {
  imageCatalog,
  imageKey,
  offloadedImages,
  type RequestSnapshot,
  type Session,
} from '../session'
import { estimateImage, estimateText } from '../token-meter'

/** 每次请求最多附带的图片：张数，以及 base64 编码后的总字节 */
export const MAX_REQUEST_IMAGES = 100
export const MAX_REQUEST_IMAGE_BYTES = 20 * 1024 * 1024
/** 超限时一次卸载的量，先到者为准。一次多卸一些，缓存失效的次数就少 */
export const OFFLOAD_BATCH_IMAGES = 20
export const OFFLOAD_BATCH_BYTES = 10 * 1024 * 1024

/** Images are addressed by message position, never by a reusable tool call id. */
export interface ImageSlot {
  seq: number
  index: number
  ref: ImageAttachment
}

export interface RequestImage {
  seq: number
  index: number
  handle: string
  bytes: number
}

export const encodedBytes = (ref: ImageAttachment) => 4 * Math.ceil(ref.bytes / 3)

/**
 * Every image stays at its original position until it is offloaded. An
 * offloaded image keeps its metadata line, so the history the model sees only
 * changes when the log records an offload. Stored messages are never mutated.
 * Without pixels (summaries, region selection) every image is a text line.
 */
export function projectImages(
  session: Session,
  nodes: number[],
  { pixels = false }: { pixels?: boolean } = {},
) {
  const byId = new Map(imageCatalog(session).map((image) => [image.ref.id, image]))
  const offloaded = pixels ? offloadedImages(session) : undefined
  const imageContext: NonNullable<RequestSnapshot['imageContext']> = {
    images: [],
    tokens: 0,
    encodedBytes: 0,
  }
  const images: RequestImage[] = []
  const slots = new Map<number, ImageSlot[]>()
  const messages = session.deriveMessages(nodes).map((message, position): ChatMessage => {
    if (message.role === 'assistant' || !message.attachments?.length) return message
    const { attachments, ...copy } = message
    const seq = nodes[position]!
    const lines: string[] = []
    const attached: ImageSlot[] = []
    const handles: string[] = []
    attachments.forEach((ref, index) => {
      const entry = byId.get(ref.id)
      const handle = entry?.handle ?? `image ${index + 1}`
      const text = entry?.text ?? handle
      if (!pixels) {
        lines.push(`- ${text}`)
        return
      }
      if (offloaded?.has(imageKey(seq, index))) {
        // A later result can carry the same image. Keep this prefix valid after recall.
        lines.push(`- ${text} · metadata only here`)
        return
      }
      lines.push(`- ${text}`)
      attached.push({ seq, index, ref })
      handles.push(handle)
      const bytes = encodedBytes(ref)
      images.push({ seq, index, handle, bytes })
      imageContext.images.push({ seq, index, handle })
      imageContext.encodedBytes += bytes
      imageContext.tokens += estimateImage(ref)
    })
    const title = message.role === 'user' ? '[Uploaded images]' : '[Figures]'
    const order = handles.length ? `\n[Attached below in order: ${handles.join(', ')}]` : ''
    const imageNote = `\n${title}\n${lines.join('\n')}${order}`
    imageContext.tokens += estimateText(imageNote)
    if (attached.length) slots.set(position, attached)
    return { ...copy, imageNote }
  })
  return { messages, imageContext, images, slots }
}

/** 超过上限时从最早的图开始卸载，一批一批来，直到回到上限以内；最新的图优先保留 */
export function planOffload(images: readonly RequestImage[]): { seq: number; index: number }[] {
  let count = images.length
  let bytes = images.reduce((sum, image) => sum + image.bytes, 0)
  const targets: { seq: number; index: number }[] = []
  let next = 0
  while ((count > MAX_REQUEST_IMAGES || bytes > MAX_REQUEST_IMAGE_BYTES) && next < images.length) {
    let batchImages = 0
    let batchBytes = 0
    while (
      next < images.length &&
      batchImages < OFFLOAD_BATCH_IMAGES &&
      batchBytes < OFFLOAD_BATCH_BYTES
    ) {
      const image = images[next++]!
      targets.push({ seq: image.seq, index: image.index })
      batchImages++
      batchBytes += image.bytes
      count--
      bytes -= image.bytes
    }
  }
  return targets
}

function attachedSlots(session: Session, nodes: readonly number[]): ImageSlot[] {
  const offloaded = offloadedImages(session)
  return nodes.flatMap((seq) => {
    const event = session.events[seq]
    if (event?.type !== 'message' || event.message.role === 'assistant') return []
    return (event.message.attachments ?? []).flatMap((ref, index) =>
      offloaded.has(imageKey(seq, index)) ? [] : [{ seq, index, ref }],
    )
  })
}

/** 卸载按位置记录。当前上下文里任一位置仍带有同一张图，它就可见。 */
export function visibleImageIds(session: Session): Set<string> {
  return new Set(attachedSlots(session, session.nodes).map(({ ref }) => ref.id))
}

/** 压缩和错误恢复只把位置写入卸载事件。 */
export function attachedImages(session: Session, nodes: readonly number[]) {
  return attachedSlots(session, nodes).map(({ seq, index }) => ({ seq, index }))
}
