import type { Context } from '@deepseek-ai/cordis'
import { ZARR_STORE } from '@/shared/config/defaults'
import { datasetBinding } from '../../bridge/datasetBinding'
import { defineTool } from '../tools'
import { argumentHint, IonViewArgumentError, parameters, parseAction, type Action } from './actions'
import { savedSource } from './stored'

export const name = 'tool-ion-view'
export const inject = ['tools']

const description = `Inspect, mark and export ion/TIC images without changing the page. source and actions are required. Replace examples with verified source, coordinates and measured m/z values.
Inspect the acquired grid/ROI {"source":"current","actions":[{"type":"trim"},{"type":"capture"}]}
Mark an overview and export detail {"source":"fig-1","actions":[{"type":"mark","box":[100,200,700,800],"label":"A"},{"type":"export"},{"type":"export","target":"A"}]}
Compare one area on shared p99 {"source":"fig-1","actions":[{"type":"export","box":[100,200,700,800],"mzs":[500,600]}]}
Use export for final figures and capture for drafts. Both can crop without moving the frame. Use box for coordinates OR target for a shape already marked on this source. Omit both for the current frame. Omit padding for 8% around a crop.
Only use crop to change the frame for later steps. It preserves the region's aspect ratio. fit_region zooms within the frame. Both need box or target. Coordinates run 0–1000 from top left on the current frame. Locate again after moving before adding an arrow with point [x,y].
reset restores the whole grid and clears marks. With no output action the last frame is captured. Reuse a draft or marked fig-N as source. Embed only final exports, once each.`

export function apply(ctx: Context) {
  ctx.tools.register(
    defineTool({
      name: 'operate_ion_view',
      category: 'page',
      timeoutMs: ZARR_STORE.ionToolTimeoutMs,
      description,
      parameters,
      additionalProperties: false,
      argumentHint,
      async execute({ source, panel, actions: inputs }, { signal, session, turnPage }) {
        const targetSource = source.trim()
        if (!targetSource)
          throw new IonViewArgumentError('Use source "current", "viewport" or an ion fig-N.')
        const actions = inputs.map(parseAction)
        const { generation, ready } = datasetBinding()
        const check = () => {
          signal.throwIfAborted()
          if (!ready || generation !== datasetBinding().generation)
            throw new Error('Dataset changed or is not ready')
        }
        check()
        let count = 0
        for (const action of actions)
          if (action.type === 'capture') count++
          else if (action.type === 'export') count += action.mzs?.length ?? 1
        if (count > 4)
          throw new IonViewArgumentError(
            `Requested ${count} images. Keep at most 4 per call. Each m/z counts as one.`,
          )
        const steps: Action[] = count ? actions : [...actions, { type: 'capture' }]
        const live = targetSource === 'current' || targetSource === 'viewport'
        if (live && panel !== undefined)
          throw new IonViewArgumentError('Remove panel. Only montage figures need it.')
        if (panel !== undefined && panel < 1)
          throw new IonViewArgumentError('Use a panel number starting at 1.')
        // Saved views live in the session log, so fig-N sources survive reloads.
        const previous = live ? undefined : savedSource(session, targetSource, panel)
        const { runIonView } = await import('./execute')
        return runIonView({ turnPage, source: targetSource, steps, previous, signal, check })
      },
      output: {
        render: (_, result) => result.summaries.join('\n'),
        images: (_, result) => result.images,
      },
    }),
  )
}
