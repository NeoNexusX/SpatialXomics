/**
 * 会话里工具附过的图：一份按事件顺序、按 id 去重的列表。
 *
 * 工具结果、list_figures 和界面共用同一份顺序，
 * agent/runtime 将图号交给界面解析 `session-artifact:` 引用。顺序一旦两边不一致，
 * 模型写的句柄就会指向别的图，所以只在这里推导，别处不要各自再算。
 */
import type { Session } from './session'
import type { ImageAttachment } from '../llm'

/** Provenance comes from the tool event, including for conversations saved before this field existed. */
export interface SessionFigure extends ImageAttachment {
  sourceTool?: string
  parent?: string
  turnId?: string
}

/** Keep both namespaces in one pass. Regeneration and recall reuse the first handle. */
function collectImages(session: Session) {
  const seen = new Set<string>()
  const figures: SessionFigure[] = []
  const uploads: { ref: ImageAttachment; question: string; turn?: number }[] = []
  const parents = new Map<string, string>()
  const turns = new Map<string, number>()
  for (const event of session.events) {
    if (event.type === 'turn/start') turns.set(event.turnId, turns.size + 1)
    if (event.type === 'tool/start' && event.name === 'operate_ion_view') {
      const source = (event.input as { source?: unknown } | null)?.source
      if (typeof source === 'string' && /^fig-\d+$/i.test(source.trim()))
        parents.set(event.callKey, source.trim().toLowerCase())
    }
    if (event.type !== 'message' || event.message.role === 'assistant') continue
    const { message, turnId, callKey } = event
    for (const ref of message.attachments ?? []) {
      if (seen.has(ref.id)) continue
      seen.add(ref.id)
      if (message.role === 'user') {
        uploads.push({
          ref,
          question: message.content,
          turn: turnId ? turns.get(turnId) : undefined,
        })
      } else {
        const parent = callKey && parents.get(callKey)
        figures.push({ ...ref, ...(parent ? { parent } : {}), sourceTool: message.name, turnId })
      }
    }
  }
  return { figures, uploads, turns }
}

export function sessionFigures(session: Session): SessionFigure[] {
  return collectImages(session).figures
}

/** 模型在报告里写的句柄前缀，后面跟会话内的序号：`session-artifact:fig-12`。 */
export const FIGURE_HANDLE_PREFIX = 'fig-'

/**
 * 给第 index（0 基）张图的句柄。序号是它在会话图片列表里的位置，同一会话内稳定，
 * 存档重开后事件顺序不变，所以句柄也不变。
 */
export function figureHandle(index: number): string {
  return `${FIGURE_HANDLE_PREFIX}${index + 1}`
}

export function figureMarkdown(ref: Pick<ImageAttachment, 'label'>, index: number): string {
  const caption = (ref.label ?? 'Tool image').replace(/[\[\]\\\r\n]/g, '')
  return `![${caption}](session-artifact:${figureHandle(index)})`
}

// 至少 8 个 hex 字符（连字符不算长度）：短于此就退回不显示，不猜
const UUID_PREFIX = /^(?=(?:[^0-9a-f]*[0-9a-f]){8})[0-9a-f-]+$/i

/**
 * 把模型写的句柄解析回图片 id。接受三种写法：
 * - `fig-N`：清单里给出的句柄，正常情况
 * - 完整 UUID：旧写法，仍然认
 * - UUID 前缀（至少 8 位）：模型抄长 id 时截断了。前缀在本会话内唯一才认，
 *   有歧义就当找不到，宁可不显示也不能显示错图。
 */
export function resolveFigureIndex(handle: string, figures: ImageAttachment[]): number | undefined {
  const value = handle.trim()
  if (/^fig-\d{1,4}$/i.test(value)) {
    const index = Number(value.slice(FIGURE_HANDLE_PREFIX.length)) - 1
    return figures[index] ? index : undefined
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    const index = figures.findIndex((figure) => figure.id === value)
    return index < 0 ? undefined : index
  }
  if (UUID_PREFIX.test(value)) {
    const matches = figures.flatMap((figure, i) =>
      figure.id.toLowerCase().startsWith(value.toLowerCase()) ? [i] : [],
    )
    return matches.length === 1 ? matches[0] : undefined
  }
  return undefined
}

export function resolveFigureHandle(
  handle: string,
  figures: ImageAttachment[],
): string | undefined {
  const index = resolveFigureIndex(handle, figures)
  return index === undefined ? undefined : figures[index]?.id
}

type SavedView = {
  panels?: { mz?: number; tolerance?: number }[]
  recipe?: {
    cols?: number
    rows?: number
    source?: { kind?: string; mz?: number; tolerance?: number }
    window?: { left?: number; top?: number; width?: number; height?: number }
    marks?: { label?: unknown }[]
  }
} | null

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

function cropText(window: NonNullable<NonNullable<SavedView>['recipe']>['window']) {
  if (!window) return undefined
  const { left, top, width, height } = window
  if (!finite(left) || !finite(top) || !finite(width) || !finite(height)) return undefined
  const span = (start: number, size: number) => `${Math.round(start)}–${Math.round(start + size)}`
  return `crop x ${span(left, width)}, y ${span(top, height)}`
}

function marksText(marks: { label?: unknown }[] = []) {
  if (!Array.isArray(marks) || !marks.length) return undefined
  const labels = marks.flatMap((mark) =>
    typeof mark?.label === 'string' && mark.label ? [JSON.stringify(mark.label)] : [],
  )
  if (!labels.length) return `${marks.length} marks`
  const more = labels.length > 6 ? ` +${labels.length - 6}` : ''
  return `marks ${labels.slice(0, 6).join(', ')}${more}`
}

/** A caption can be user-provided. Use the saved ion metadata for m/z and crop filters. */
export function describeFigure(ref: SessionFigure, index: number, turn?: number) {
  const { sourceTool, parent, width, height } = ref
  const view = ref.view as SavedView
  const recipe = view?.recipe
  const panels = Array.isArray(view?.panels) ? view.panels : []
  const channels = recipe
    ? [
        {
          mz: recipe.source?.kind === 'tic' ? 0 : recipe.source?.mz,
          tolerance: recipe.source?.tolerance,
        },
      ]
    : panels.map((panel) => ({ mz: panel?.mz, tolerance: panel?.tolerance }))
  const ions = channels.filter(
    (channel): channel is { mz: number; tolerance: number | undefined } => finite(channel.mz),
  )
  const mzs = ions.map((ion) => ion.mz)
  const marked = marksText(recipe?.marks)
  // Stripping viewport margins can also produce a window spanning the entire grid.
  const window = recipe?.window
  const crop =
    window &&
    !(
      window.left === 0 &&
      window.top === 0 &&
      window.width === recipe?.cols &&
      window.height === recipe?.rows
    )
      ? window
      : undefined
  const kind = ref.overview
    ? 'overview'
    : crop
      ? 'crop'
      : panels.length > 1
        ? 'montage'
        : marked
          ? 'marked'
          : 'image'
  const details = [
    kind,
    width && height && `${width}×${height}`,
    ions.length &&
      ions
        .map(({ mz, tolerance }) => (mz ? `m/z ${mz}${tolerance ? ` ±${tolerance}` : ''}` : 'TIC'))
        .join(', '),
    cropText(crop),
    marked,
    parent && `from ${parent}`,
    sourceTool,
    turn && `turn ${turn}`,
  ].filter(Boolean)
  return { kind, mzs, text: `${figureMarkdown(ref, index)}  (${details.join(' · ')})` }
}

/** Uploads are not Markdown figures. The label is the original file name. */
export function describeUpload(ref: ImageAttachment, handle: string, turn?: number): string {
  const details = [
    ref.label,
    ref.width && ref.height && `${ref.width}×${ref.height}`,
    turn && `turn ${turn}`,
  ].filter(Boolean)
  return details.length ? `${handle} (${details.join(' · ')})` : handle
}

export interface CatalogImage {
  handle: string
  ref: ImageAttachment
  kind: string
  mzs: number[]
  sourceTool?: string
  parent?: string
  /** 一行元信息，也是卸载后模型看到的文字 */
  text: string
  /** 上传图所在提问的开头，只用于查找 */
  question?: string
}

/** 会话里的全部图片：先是工具图 fig-N，再是上传图 upload-N */
export function imageCatalog(session: Session): CatalogImage[] {
  const { figures, uploads, turns } = collectImages(session)
  const catalog = figures.map<CatalogImage>((ref, index) => ({
    handle: figureHandle(index),
    ref,
    sourceTool: ref.sourceTool,
    parent: ref.parent,
    ...describeFigure(ref, index, ref.turnId ? turns.get(ref.turnId) : undefined),
  }))
  uploads.forEach(({ ref, question, turn }, index) => {
    const handle = `upload-${index + 1}`
    catalog.push({
      handle,
      ref,
      kind: 'upload',
      mzs: [],
      text: describeUpload(ref, handle, turn),
      question: question.replace(/\s+/g, ' ').trim().slice(0, 80),
    })
  })
  return catalog
}

export const imageKey = (seq: number, index: number) => `${seq}:${index}`

/** 已卸载的图片位置。卸载只追加，不会撤销 */
export function offloadedImages(session: Session): Set<string> {
  const keys = new Set<string>()
  for (const event of session.events)
    if (event.type === 'image/offload')
      for (const target of event.targets) keys.add(imageKey(target.seq, target.index))
  return keys
}
