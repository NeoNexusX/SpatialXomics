import { z } from 'zod'
import { datasetBinding } from '../../bridge/datasetBinding'
import { resolveFigureIndex, sessionFigures, type Session } from '../session'
import { fromRaster, type Recipe } from './view'

const bounds = z.object({
  left: z.number().nonnegative(),
  top: z.number().nonnegative(),
  width: z.number().positive(),
  height: z.number().positive(),
})
const grid = { cols: z.number().int().positive(), rows: z.number().int().positive() }
const recipe = z.object({
  ...grid,
  width: z.number().positive(),
  height: z.number().positive(),
  camera: z.object({ zoom: z.number().positive(), panX: z.number(), panY: z.number() }),
  marks: z
    .array(
      z.object({
        shape: z.enum(['rectangle', 'ellipse', 'polygon', 'arrow', 'label']),
        points: z
          .array(z.object({ x: z.number(), y: z.number() }))
          .min(1)
          .max(64),
        color: z.string(),
        lineWidth: z.number().optional(),
        dashed: z.boolean().optional(),
        label: z.string().optional(),
      }),
    )
    .max(16),
  window: bounds
    .extend({
      originalWidth: z.number().positive(),
      originalHeight: z.number().positive(),
      target: z.string().optional(),
    })
    .optional(),
  source: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('page'),
      identity: z.string(),
      label: z.string(),
      mz: z.number().nonnegative().optional(),
      tolerance: z.number().nonnegative().optional(),
    }),
    z.object({
      kind: z.literal('ion'),
      mz: z.number().positive(),
      tolerance: z.number().positive(),
      label: z.string(),
    }),
    z.object({ kind: z.literal('tic'), label: z.string() }),
  ]),
  display: z.object({
    colormap: z.string(),
    gamma: z.number(),
    intensityScale: z.string(),
    displayMin: z.number().optional(),
    displayMax: z.number().optional(),
  }),
})
const saved = z.discriminatedUnion('type', [
  z.object({ type: z.literal('recipe'), datasetId: z.string(), recipe }),
  z.object({
    type: z.literal('raster'),
    datasetId: z.string(),
    ...grid,
    bounds,
    colormap: z.string(),
    scale: z.string(),
    gamma: z.number(),
    panels: z
      .array(
        z.object({
          panel: z.number().int().positive(),
          mz: z.number().nonnegative(),
          tolerance: z.number().nonnegative(),
          range: z.tuple([z.number(), z.number()]),
        }),
      )
      .min(1),
  }),
])

/** Saved with each operate_ion_view image so it can be redrawn after a reload. */
export function savedRecipe(view: Recipe) {
  return { type: 'recipe', datasetId: datasetBinding().id, recipe: view }
}

function savedView(session: Session | undefined, handle: string): unknown {
  const figures = session ? sessionFigures(session) : []
  const index = resolveFigureIndex(handle, figures)
  const figure = index === undefined ? undefined : figures[index]
  if (!figure) throw new Error(`${handle} is not in Session figures.`)
  if (figure.view === undefined)
    throw new Error(
      `${handle} (${figure.label ?? 'image'}) has no saved ion view. Use source "current", with select_ion for another m/z.`,
    )
  return figure.view
}

/** The saved view behind a fig-N, read from the session log. */
export function savedSource(
  session: Session | undefined,
  handle: string,
  panel: number | undefined,
): Recipe {
  const parsed = saved.safeParse(savedView(session, handle))
  if (!parsed.success) throw new Error(`${handle} has an unreadable saved view. Capture again.`)
  const value = parsed.data
  if (value.datasetId !== datasetBinding().id)
    throw new Error(`${handle} was made on another dataset.`)
  const { panels } = value.type === 'raster' ? value : { panels: [] }
  if (panels.length < 2 && panel !== undefined)
    throw new Error('panel applies only to a montage fig-N.')
  if (value.type === 'recipe') return value.recipe
  const chosen = panels.length === 1 ? panels[0] : panels.find((p) => p.panel === panel)
  if (!chosen) {
    const choices = panels.map((p) => `#${p.panel}${p.mz ? ` m/z ${p.mz}` : ' TIC'}`)
    throw new Error(`${handle} is a montage. Pass panel: ${choices.join(', ')}.`)
  }
  return fromRaster(value, chosen)
}
