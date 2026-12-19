import {
  compileValueSchema,
  hasOwn,
  isPlainObject,
  ToolArgsError,
  validateJsonSchemaIssues,
  type InferValue,
  type JsonSchemaIssue,
  type ParameterSchemaSpec,
} from '../tools'

const number = { type: 'number' } as const
const point = { type: 'array', items: number, minItems: 2, maxItems: 2 } as const
const points = {
  type: 'array',
  items: point,
  minItems: 2,
  maxItems: 64,
  description: 'Polygon vertices (3–64) or arrow [tail,tip]',
} as const
const region = {
  box: {
    type: 'array',
    items: number,
    minItems: 4,
    maxItems: 4,
    description:
      'mark, crop, fit_region, capture or export. [left,top,right,bottom] in 0–1000. Use distinct edges.',
  },
  target: {
    type: 'string',
    description: 'Reuse a marked shape by label, e.g. "A". Omit box when using target.',
  },
  padding: {
    ...number,
    description:
      'Optional fraction per side, 0–1. Omit for 0.08 on crops, 0.15 on fit_region, 0 on trim.',
  },
} as const
const style = {
  label: { type: 'string', description: 'Unique mark, arrow or label text, up to 40 characters' },
  lineWidth: { ...number, description: 'Stroke width at 640 px, 1–8' },
  dashed: { type: 'boolean' },
  color: { type: 'string', description: '#RRGGBB' },
} as const
const output = {
  width: {
    type: 'integer',
    description: 'Longest side in pixels, 256–1536, default 1024 for export or 512 for capture',
  },
  name: { type: 'string', description: 'Caption for export or capture, up to 80 characters' },
  includeMarks: { type: 'boolean', description: 'Default true' },
} as const
const tolerance = { ...number, description: 'Positive half-window in Da for mz or mzs' } as const
const comparison = {
  mzs: {
    type: 'array',
    items: number,
    minItems: 1,
    maxItems: 4,
    description: 'export only. One image per raw m/z, same crop and marks, shared p99.',
  },
  tolerance,
} as const
const display = {
  colormap: { type: 'string', enum: ['viridis', 'inferno', 'magma', 'hot', 'gray'] },
  gamma: { ...number, description: '0.1–5' },
  scale: { type: 'string', enum: ['linear', 'log'] },
  range: { ...point, description: '[min,max] intensities' },
} as const

function action<const T extends string, const P extends ParameterSchemaSpec>(type: T, props: P) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { type: { type: 'string', const: type, required: true }, ...props },
  } as const
}

// Keep the discriminated union for execution, without repeating every field and
// its instructions in the model's schema for each possible action.
const requiredNumber = { ...number, required: true } as const
const requiredPoint = { ...point, required: true } as const
const variants = [
  action('export', { ...region, ...output, ...comparison }),
  action('capture', { ...region, ...output }),
  action('crop', region),
  action('mark', {
    ...style,
    shape: { type: 'string', enum: ['rectangle', 'ellipse'], required: true },
    box: { ...region.box, required: true },
  }),
  action('mark', {
    ...style,
    shape: { type: 'string', const: 'polygon', required: true },
    points: { ...points, minItems: 3, required: true },
  }),
  action('arrow', { ...style, point: requiredPoint }),
  action('arrow', { ...style, pixel: requiredPoint }),
  action('arrow', { ...style, points: { ...points, maxItems: 2, required: true } }),
  action('label', { ...style, label: { ...style.label, required: true }, point: requiredPoint }),
  action('trim', { padding: region.padding }),
  action('select_ion', { mz: requiredNumber, tolerance }),
  action('fit_region', region),
  action('zoom', { factor: requiredNumber, center: point }),
  action('pan', { dx: requiredNumber, dy: requiredNumber }),
  action('set_display', display),
  action('clear_marks', {}),
  action('reset', {}),
] as const
const strictAction = compileValueSchema({ oneOf: variants })
export type Action = InferValue<(typeof variants)[number]>

const operation = {
  type: 'object',
  additionalProperties: false,
  properties: {
    type: {
      type: 'string',
      enum: [...new Set(variants.map((v) => v.properties.type.const))],
      required: true,
    },
    ...region,
    ...comparison,
    ...output,
    shape: {
      type: 'string',
      enum: ['rectangle', 'ellipse', 'polygon'],
      description: 'mark defaults to rectangle with box or polygon with points.',
    },
    point: { ...point, description: 'Arrow tip or label position [x,y]' },
    pixel: { ...point, description: 'Arrow tip as zero-based [column,row] on the original matrix' },
    points,
    ...style,
    mz: { ...number, description: 'select_ion only. Switch to a raw ion without page layers.' },
    factor: { ...number, description: 'Absolute zoom 1–40' },
    center: point,
    dx: { ...number, description: 'Pan right in frame units' },
    dy: { ...number, description: 'Pan down in frame units' },
    ...display,
  },
} as const

export const parameters = {
  source: {
    type: 'string',
    required: true,
    description:
      'Required. Ion fig-N (including a draft), "current" (visible matrix at question time), or "viewport" (same screen including margins).',
  },
  panel: {
    type: 'integer',
    description: 'Montage fig-N only. Use the panel number starting at 1.',
  },
  actions: {
    type: 'array',
    description:
      '1–24 ordered actions, max 4 images. Put all fields except source and panel inside actions. Use label + point for text, factor for zoom, dx + dy for pan. Style marks with color, dashed, lineWidth. Use set_display for colormap, gamma, scale or range. Use width, name and includeMarks on capture/export.',
    items: operation,
    minItems: 1,
    maxItems: 24,
    required: true,
  },
} as const

type Input = InferValue<typeof operation>

export class IonViewArgumentError extends ToolArgsError {
  constructor(message: string) {
    super([message], message)
  }
}

// Short repairs for the first malformed field. Preserve the index even when
// validation stops before we have a typed action.
const fieldHints: Partial<Record<keyof Input, string>> = {
  box: 'Use [left,top,right,bottom], four numbers in 0–1000.',
  target: 'Use a marked shape label like "A". For coordinates use box.',
  padding: 'Omit padding or use 0–1 (0.08 for 8%).',
  point: 'Use [x,y] in 0–1000.',
  pixel: 'Use zero-based [column,row] on the original matrix.',
  center: 'Use [x,y] in 0–1000.',
  points: 'Use [x,y] pairs, 2 for an arrow or 3–64 for a polygon.',
  mz: 'Use one positive m/z number.',
  mzs: 'Use an array of 1–4 positive m/z numbers.',
  tolerance: 'Use a positive number in Da.',
  range: 'Use [min,max] with min < max.',
  width: 'Use an integer from 256 to 1536.',
}

export function argumentHint({ path, message }: JsonSchemaIssue, args: unknown): string {
  if (!path)
    return 'Pass source and 1–24 actions, e.g. {"source":"current","actions":[{"type":"capture"}]}.'
  if (path === 'source') return 'Use source "current", "viewport" or an ion fig-N.'
  if (path === 'actions')
    return 'Use 1–24 actions, e.g. {"source":"current","actions":[{"type":"capture"}]}.'
  if (path === 'panel')
    return 'Use a panel number starting at 1 for a montage. Otherwise omit panel.'
  const match = /^actions\[(\d+)\](?:\.(.+))?$/.exec(path)
  if (!match) {
    if (path === 'mzs') return 'Move mzs into an export action.'
    if (path === 'box' || path === 'target')
      return `Move ${path} into a crop, capture or export action.`
    if (hasOwn(operation.properties, path))
      return `Move ${path} inside the relevant actions[] item.`
    return `Remove ${JSON.stringify(path)}. Top-level fields are source, panel and actions.`
  }
  const index = Number(match[1])
  const item = isPlainObject(args) && Array.isArray(args.actions) ? args.actions[index] : undefined
  const field = match[2]?.split('[')[0]
  if (!field) return `${path} must be an object, e.g. {"type":"capture"}.`
  const type = isPlainObject(item) ? item.type : undefined
  if (field === 'type') {
    if (type === undefined && isPlainObject(item) && hasOwn(item, 'action'))
      return `${path} is missing. Rename "action" to "type".`
    if (type === undefined) return `${path} is required, e.g. {"type":"capture"}.`
    return `${path} must be one of ${operation.properties.type.enum.join(', ')}.`
  }
  const where = typeof type === 'string' ? `${path} (${type})` : path
  if (field === 'source' || field === 'panel') return `${where} — move ${field} outside actions.`
  if (field === 'bbox' || field === 'bounds') return `${where} — use box [left,top,right,bottom].`
  if (field === 'region') return `${where} — use box for coordinates or target for a label.`
  if (!hasOwn(operation.properties, field)) return `${where} — remove this unsupported field.`
  const hint = fieldHints[field as keyof Input]
  return hint ? `${where} — ${hint}` : message
}

export function parseAction(input: Input, index: number): Action {
  const path = `actions[${index}]`
  const fail = (message: string): never => {
    throw new IonViewArgumentError(`${path} (${input.type}): ${message}`)
  }
  const action =
    input.type === 'mark' && input.shape === undefined
      ? { ...input, shape: input.points ? 'polygon' : 'rectangle' }
      : input
  const [issue] = validateJsonSchemaIssues(strictAction, action, path)
  if (!issue) {
    if (input.mz !== undefined && input.mz <= 0) fail('Use a positive number for mz.')
    if (input.tolerance !== undefined && input.tolerance <= 0)
      fail('Use a positive tolerance in Da or omit it.')
    return action as Action
  }

  // Tell the model where a misplaced field belongs, using the same rules as execution.
  for (const key of Object.keys(input)) {
    const allowed = new Set(
      variants.filter((v) => hasOwn(v.properties, key)).map((v) => v.properties.type.const),
    )
    if (allowed.has(input.type)) continue
    if (key === 'box' || key === 'target') fail(`Move ${key} to crop, capture or export.`)
    if (key === 'mzs') fail('Move mzs to export with the same box or target.')
    if (key === 'mz' && input.type === 'export')
      fail(input.mzs ? 'Remove mz and keep mzs.' : `Replace mz with "mzs":[${input.mz}].`)
    if (key === 'label' && (input.type === 'crop' || input.type === 'fit_region'))
      fail('Use target for a marked region, e.g. "target":"A".')
    fail(`Move ${key} to ${[...allowed].join(' or ')}.`)
  }
  if (input.type === 'mark') {
    if (input.box && input.points) fail('Keep only box or points.')
    if (action.shape === 'polygon') fail('A polygon needs points with 3–64 [x,y] pairs.')
    fail('Use box [left,top,right,bottom] for a rectangle or ellipse.')
  }
  if (input.type === 'arrow') fail('Use one arrow tip field — point, pixel or points [tail,tip].')
  const missing = issue.path.slice(path.length + 1)
  return fail(`Add ${missing}.`)
}
