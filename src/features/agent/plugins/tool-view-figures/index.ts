import type { Context } from '@deepseek-ai/cordis'
import { visibleImageIds } from '../attachments'
import { imageCatalog } from '../session'
import { defineTool } from '../tools'

const CATALOG_CHARS = 12000
export const name = 'tool-view-figures'
export const inject = ['tools']

export function apply(ctx: Context) {
  ctx.tools.register(
    defineTool({
      name: 'list_figures',
      maxResultChars: CATALOG_CHARS,
      description:
        'Find images in this conversation without loading pixels: tool figures with exact Markdown references (fig-N) and user uploads (upload-N). ' +
        'Each entry shows visibility at lookup time. Reuse [visible] images. Use view_figures only for [metadata only] images you need to inspect. Pagination uses zero-based offsets.',
      parameters: {
        query: {
          type: 'string',
          description:
            'Words that must all appear in the caption or metadata, e.g. "cortex PubChem".',
        },
        mz: { type: 'number', description: 'Match saved m/z (0 for TIC), within 0.0001 Da.' },
        kind: {
          type: 'string',
          enum: ['image', 'overview', 'marked', 'crop', 'montage', 'upload'],
        },
        source: { type: 'string', description: 'Source tool name or parent fig-N.' },
        offset: { type: 'integer', description: 'Number of matches to skip. Default 0.' },
        limit: { type: 'integer', description: 'Page size, 1 to 50. Default 20.' },
      },
      async execute({ query, mz, kind, source, offset = 0, limit = 20 }, { session }) {
        if (!session) throw new Error('No active conversation.')
        if (offset < 0 || limit < 1 || limit > 50)
          throw new Error('Use a nonnegative offset and a limit of 1 to 50.')
        const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
        const visible = visibleImageIds(session)
        const matches = imageCatalog(session).flatMap((image) => {
          if (source && image.sourceTool !== source && image.parent !== source) return []
          if (kind && kind !== image.kind) return []
          if (mz !== undefined && !image.mzs.some((value) => Math.abs(mz - value) <= 0.0001))
            return []
          const line = image.question ? `${image.text} · asked "${image.question}"` : image.text
          const text = line.toLowerCase()
          if (!words.every((word) => text.includes(word))) return []
          const status = visible.has(image.ref.id) ? '[visible]' : '[metadata only]'
          return [`${status} ${line}`]
        })
        // Keep references whole even when a page of montage captions is long.
        const page: string[] = []
        let available = CATALOG_CHARS - 100
        for (const line of matches.slice(offset, offset + limit)) {
          if (page.length && line.length + 1 > available) break
          page.push(line)
          available -= line.length + 1
        }
        const end = offset + page.length
        const next = end < matches.length ? `, next offset ${end}` : ''
        return [`Matching images: ${matches.length}${next}`, ...page].join('\n')
      },
      output: { render: (_, result) => result },
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'view_figures',
      description:
        'Restore only saved images missing from the current context, including their annotations, in the requested order. ' +
        'Use fig-N for a session figure or upload-N for a user image. Images already visible are listed in text and skipped. ' +
        'Check list_figures if unsure. To crop or edit an ion image, use operate_ion_view.',
      parameters: {
        figures: {
          type: 'array',
          items: { type: 'string' },
          required: true,
          minItems: 1,
          description: 'Distinct handles in display order, e.g. ["fig-3", "fig-1"].',
        },
      },
      async execute({ figures }, { session, signal }) {
        if (!session) throw new Error('No active conversation.')
        const byHandle = new Map(imageCatalog(session).map(({ handle, ref }) => [handle, ref]))
        const handles = figures.map((handle) => handle.trim().toLowerCase())
        if (new Set(handles).size !== handles.length) throw new Error('Use each image handle once.')
        const visible = visibleImageIds(session)
        const skipped: string[] = []
        const missing = handles.flatMap((handle) => {
          const ref = byHandle.get(handle)
          if (!ref)
            throw new Error(`Unknown image "${handle}". Use a saved fig-N or upload-N handle.`)
          if (visible.has(ref.id)) {
            skipped.push(handle)
            return []
          }
          return [{ handle, ref }]
        })
        const recalled = await Promise.all(
          missing.map(async ({ handle, ref }) => {
            try {
              const blob = await session.storage.getArtifact(ref.id)
              signal.throwIfAborted()
              if (!blob.size || !/^image\/(png|jpeg|webp)$/.test(ref.mime)) throw new Error()
              return { handle, ref: { ...ref, bytes: blob.size } }
            } catch {
              signal.throwIfAborted()
              throw new Error(
                `Saved image ${handle} is unavailable. Ask for a new copy or regenerate it.`,
              )
            }
          }),
        )
        return { recalled, skipped }
      },
      output: {
        render: (_, { recalled, skipped }) => {
          const lines: string[] = []
          if (recalled.length)
            lines.push('Retrieved in order: ' + recalled.map(({ handle }) => handle).join(', '))
          if (skipped.length)
            lines.push('Already visible at lookup, skipped: ' + skipped.join(', '))
          return lines.join('\n')
        },
        recalled: ({ recalled }) => recalled.map(({ ref }) => ref),
      },
    }),
  )
}
