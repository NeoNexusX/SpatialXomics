import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { loadCoreMessages, loadFeatureMessages } from '@/i18n'
import { useToast } from '@/shared/composables/useToast'
import { useIonChannels, type IonChannelDeps } from '../useIonChannels'
import { ION_CHANNEL_COLORS, MAX_ION_CHANNELS } from '../../utils/ionChannelBlend'

beforeAll(() => Promise.all([loadCoreMessages('en'), loadFeatureMessages('vizworkbench')]))

/** Build deps with a controllable loader. Resolves immediately unless a
 *  deferred promise is queued. */
function makeDeps(overrides: Partial<IonChannelDeps> = {}) {
  const currentMzIndex = ref(100)
  const currentMz = ref(445.0494)
  const tolerance = ref(0.0001)
  const isContinuous = ref(true)
  const ready = ref(true)
  const calls: number[] = []
  const pending: { idx: number; resolve: (m: Float32Array) => void; reject: (e: Error) => void }[] =
    []

  const loadMatrix = (idx: number) => {
    calls.push(idx)
    return new Promise<Float32Array>((resolve, reject) => {
      pending.push({ idx, resolve, reject })
    })
  }

  const deps: IonChannelDeps = {
    currentMzIndex,
    currentMz,
    tolerance,
    isContinuous,
    ready,
    loadMatrix,
    ...overrides,
  }
  return { deps, calls, pending }
}

let scope: EffectScope

/** The channel state as a page holds it; `scope.stop()` is leaving that page. */
function setup(deps: IonChannelDeps) {
  scope = effectScope()
  return scope.run(() => useIonChannels(deps))!
}

const m = (v = 1) => new Float32Array([v, v, v, v])

/** Let the loader's .then/.catch callbacks run. */
const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('useIonChannels', () => {
  afterEach(() => scope.stop())

  it('assigns channel colors in order', () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    for (let i = 0; i < 3; i++) {
      deps.currentMzIndex.value = 100 + i
      expect(c.addCurrentMz()).toBe(true)
      pending[i]!.resolve(m())
    }

    expect(c.channels.map((ch) => ch.colorIndex)).toEqual([0, 1, 2])
    expect(c.channels[0]!.color).toEqual(ION_CHANNEL_COLORS[0])
  })

  it('rejects more than the maximum number of channels', () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    for (let i = 0; i < MAX_ION_CHANNELS; i++) {
      deps.currentMzIndex.value = i
      expect(c.addCurrentMz()).toBe(true)
      pending[i]!.resolve(m())
    }
    deps.currentMzIndex.value = 999
    expect(c.addCurrentMz()).toBe(false)
    expect(c.canAdd).toBe(false)
    expect(c.channels).toHaveLength(MAX_ION_CHANNELS)
  })

  it('rejects a duplicate m/z index', () => {
    const { deps, pending, calls } = makeDeps()
    const c = setup(deps)

    expect(c.addCurrentMz()).toBe(true)
    pending[0]!.resolve(m())
    expect(c.addCurrentMz()).toBe(false)
    expect(calls).toEqual([100])
  })

  it('reuses a freed color slot after removal', async () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    for (let i = 0; i < 3; i++) {
      deps.currentMzIndex.value = 100 + i
      c.addCurrentMz()
      pending[i]!.resolve(m())
      await flush()
    }
    c.removeChannel(c.channels[1]!.id)
    deps.currentMzIndex.value = 500
    c.addCurrentMz()
    expect(c.channels.map((ch) => ch.colorIndex)).toEqual([0, 2, 1])
  })

  it('marks a failed load on the channel row instead of dropping it', async () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    c.addCurrentMz()
    pending[0]!.reject(new Error('boom'))
    await flush()

    expect(c.channels).toHaveLength(1)
    // 错误只保留面向用户的一句话（本地化），不泄漏底层 err.message
    expect(c.channels[0]!.error).toBeTruthy()
    expect(c.channels[0]!.error).not.toBe('boom')
    expect(c.channels[0]!.loading).toBe(false)
  })

  it('keeps the original integration window on retry and cancels it on removal', async () => {
    const { deps, pending } = makeDeps()
    const calls: { tolerance: number; signal: AbortSignal }[] = []
    const load = deps.loadMatrix
    deps.loadMatrix = (idx, tolerance, options) => {
      calls.push({ tolerance, signal: options.signal })
      return load(idx, tolerance, options)
    }
    const c = setup(deps)
    c.addCurrentMz()
    pending[0]!.reject(new Error('offline'))
    await flush()
    deps.tolerance.value = 0.5
    const id = c.channels[0]!.id
    c.retryChannel(id)
    expect(calls.map((call) => call.tolerance)).toEqual([0.0001, 0.0001])
    c.removeChannel(id)
    expect(calls[1]!.signal.aborted).toBe(true)
    pending[1]!.resolve(m())
    await flush()
    expect(c.channels).toHaveLength(0)
  })

  it('drops a load that resolves after the channel was removed', async () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    c.addCurrentMz()
    const id = c.channels[0]!.id
    c.removeChannel(id)
    pending[0]!.resolve(m())
    await flush()

    expect(c.channels).toHaveLength(0)
  })

  it.each(['cleared', 'left behind with its page'])(
    'drops in-flight loads when %s',
    async (how) => {
      const { deps, pending } = makeDeps()
      let signal!: AbortSignal
      const load = deps.loadMatrix
      deps.loadMatrix = (idx, tolerance, options) => {
        signal = options.signal
        return load(idx, tolerance, options)
      }
      const c = setup(deps)

      c.addCurrentMz()
      if (how === 'cleared') c.clearChannels()
      else scope.stop()
      expect(signal.aborted).toBe(true)
      pending[0]!.resolve(m())
      await flush()

      expect(c.channels).toEqual([])
    },
  )

  it('only shows visible, loaded channels', async () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    deps.currentMzIndex.value = 1
    c.addCurrentMz()
    pending[0]!.resolve(m())
    await flush()
    deps.currentMzIndex.value = 2
    c.addCurrentMz()
    // second channel still loading → not shown yet
    expect(c.shownChannels).toHaveLength(1)

    pending[1]!.resolve(m())
    await flush()
    expect(c.shownChannels).toHaveLength(2)

    c.toggleChannelVisible(c.channels[0]!.id)
    expect(c.shownChannels).toHaveLength(1)
  })

  it('updates a channel color and clamps its opacity', () => {
    const { deps } = makeDeps()
    const c = setup(deps)
    c.addCurrentMz()
    const id = c.channels[0]!.id

    c.updateChannelColor(id, { r: 12, g: 34, b: 56 })
    c.updateChannelOpacity(id, 2)

    expect(c.channels[0]!.color).toEqual({ r: 12, g: 34, b: 56 })
    expect(c.channels[0]!.opacity).toBe(1)
  })

  it('reports overlayActive only when enabled with a loaded channel', async () => {
    const { deps, pending } = makeDeps()
    const c = setup(deps)

    c.addCurrentMz()
    pending[0]!.resolve(m())
    await flush()
    expect(c.overlayActive).toBe(false) // enabled is still false
    c.setEnabled(true)
    expect(c.overlayActive).toBe(true)
  })

  it.each(['isContinuous', 'ready'] as const)('adds nothing while %s is false', (flag) => {
    const { deps } = makeDeps({ [flag]: ref(false) })
    const c = setup(deps)
    expect(c.canAdd).toBe(false)
    expect(c.addCurrentMz()).toBe(false)
  })

  it('adds every picked m/z in batch mode until nothing more can be added', async () => {
    const { deps } = makeDeps()
    const c = setup(deps)
    const { toasts } = useToast()
    const shown = toasts.value.length

    c.toggleBatchAdd()
    expect(c.batchAddMode).toBe(false) // the mode is off

    c.setEnabled(true)
    c.toggleBatchAdd()
    expect(c.batchAddMode).toBe(true)
    c.addPickedMz()
    c.addPickedMz() // the same peak again is skipped quietly
    expect(c.channels).toHaveLength(1)
    expect(toasts.value).toHaveLength(shown)

    for (let i = 1; i < MAX_ION_CHANNELS; i++) {
      deps.currentMzIndex.value = 100 + i
      c.addPickedMz()
    }
    await nextTick()
    expect(c.channels).toHaveLength(MAX_ION_CHANNELS)
    expect(c.batchAddMode).toBe(false)
  })

  it('leaves batch mode when the overlay is turned off', () => {
    const { deps } = makeDeps()
    const c = setup(deps)
    c.setEnabled(true)
    c.toggleBatchAdd()
    c.setEnabled(false)
    expect(c.batchAddMode).toBe(false)
    c.addPickedMz()
    expect(c.channels).toHaveLength(0)
  })

  it('says so when the Add button gets an m/z that already is a channel', () => {
    const { deps } = makeDeps()
    const c = setup(deps)
    const { toasts } = useToast()

    c.addCurrentChannel()
    expect(c.channels).toHaveLength(1)
    c.addCurrentChannel()
    expect(c.channels).toHaveLength(1)
    expect(toasts.value[toasts.value.length - 1]).toMatchObject({
      type: 'warning',
      message: 'That m/z is already a channel.',
    })
  })
})
