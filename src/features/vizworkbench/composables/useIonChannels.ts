import { computed, onScopeDispose, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { ION_CHANNEL_COLORS, MAX_ION_CHANNELS } from '@/features/vizworkbench/utils/ionChannelBlend'
import type { RGB } from '@/features/vizworkbench/utils/regionPalette'
import { zarrErrorMessage } from '@/features/vizworkbench/utils/zarrErrorMessage'
import { t } from '@/i18n'
import { useToast } from '@/shared/composables/useToast'

/** One m/z layer in the multi-ion overlay. */
export interface IonChannel {
  id: number
  /** Index into ION_CHANNEL_COLORS; free again once the channel is removed. */
  colorIndex: number
  color: RGB
  mzIndex: number
  /** The integration window when the channel was added. A retry keeps it. */
  tolerance: number
  mz: number
  matrix: Float32Array | null
  loading: boolean
  error: string | null
  visible: boolean
  /** Per-layer opacity, 0..1. */
  opacity: number
}

type LoadedIonChannel = IonChannel & { matrix: Float32Array }

export interface IonChannelDeps {
  /** The m/z the Add button and batch mode take. */
  currentMzIndex: Ref<number>
  currentMz: Ref<number>
  tolerance: Ref<number>
  isContinuous: Ref<boolean>
  ready: Ref<boolean>
  loadMatrix: (
    idx: number,
    tolerance: number,
    options: { signal: AbortSignal },
  ) => Promise<Float32Array>
}

/**
 * Multi-ion overlay: independently loaded ion images shown as additive color
 * channels. Separate from the single-image state, so a channel never disturbs
 * the base ion image, the ROI masks or the display range.
 */
export function useIonChannels(deps: IonChannelDeps) {
  const { showToast } = useToast()

  /** Turning the overlay off keeps its channels. */
  const enabled = ref(false)
  /** Batch mode: every m/z picked in the spectrum is added as a channel too. */
  const batchAddMode = ref(false)
  // shallowRef: matrices are large and only ever replaced.
  const channels = shallowRef<IonChannel[]>([])

  /** True when the overlay should actually be rendered. */
  const overlayActive = computed(() => enabled.value && channels.value.some((c) => c.matrix))
  const channelsLoading = computed(() => channels.value.some((c) => c.loading))
  /** What the canvas and the hover readout show. A new list on every change, which redraws. */
  const shownChannels = computed(() =>
    channels.value.filter((c): c is LoadedIonChannel => c.visible && c.matrix !== null),
  )
  const canAdd = computed(
    () => deps.isContinuous.value && deps.ready.value && channels.value.length < MAX_ION_CHANNELS,
  )

  // Batch mode ends once nothing more can be added.
  watch(canAdd, (value) => {
    if (!value) batchAddMode.value = false
  })

  function patch(id: number, fields: Partial<IonChannel>) {
    channels.value = channels.value.map((c) => (c.id === id ? { ...c, ...fields } : c))
  }

  let nextId = 1
  /** Each channel's latest read, aborted when the channel goes away. */
  const requests = new Map<number, AbortController>()

  async function load({ id, mzIndex, tolerance }: IonChannel) {
    const controller = new AbortController()
    const { signal } = controller
    requests.set(id, controller)
    try {
      const matrix = await deps.loadMatrix(mzIndex, tolerance, { signal })
      if (!signal.aborted) patch(id, { matrix, loading: false })
    } catch (e) {
      if (signal.aborted) return
      console.error('[useIonChannels] load failed:', e)
      const error = zarrErrorMessage(e) ?? t('vizworkbench.channels.loadFailed')
      patch(id, { loading: false, error })
    }
  }

  /** Add the current m/z. False when it already is a channel or nothing can be added. */
  function addCurrentMz(): boolean {
    const list = channels.value
    const mzIndex = deps.currentMzIndex.value
    if (!canAdd.value || list.some((c) => c.mzIndex === mzIndex)) return false
    const colorIndex = ION_CHANNEL_COLORS.findIndex((_, i) => !list.some((c) => c.colorIndex === i))
    const channel: IonChannel = {
      id: nextId++,
      colorIndex,
      color: ION_CHANNEL_COLORS[colorIndex]!,
      mzIndex,
      tolerance: deps.tolerance.value,
      mz: deps.currentMz.value,
      matrix: null,
      loading: true,
      error: null,
      visible: true,
      opacity: 1,
    }
    channels.value = [...list, channel]
    void load(channel)
    return true
  }

  /** The Add button. It is disabled while nothing can be added, so a refusal means a duplicate. */
  function addCurrentChannel() {
    if (!addCurrentMz()) showToast(t('vizworkbench.page.channelDuplicate'), 'warning')
  }

  /** Call after the user picks an m/z. In batch mode a peak that already is a channel is skipped quietly. */
  function addPickedMz() {
    if (batchAddMode.value) addCurrentMz()
  }

  function setEnabled(value: boolean) {
    enabled.value = value
    if (!value) batchAddMode.value = false
  }

  function toggleBatchAdd() {
    batchAddMode.value = enabled.value && canAdd.value && !batchAddMode.value
  }

  function toggleChannelVisible(id: number) {
    const channel = channels.value.find((c) => c.id === id)
    if (channel) patch(id, { visible: !channel.visible })
  }

  function updateChannelColor(id: number, color: RGB) {
    patch(id, { color })
  }

  function updateChannelOpacity(id: number, opacity: number) {
    patch(id, { opacity: Math.max(0, Math.min(1, opacity)) })
  }

  function retryChannel(id: number) {
    const channel = channels.value.find((c) => c.id === id)
    if (!channel || channel.loading) return
    patch(id, { loading: true, error: null })
    void load(channel)
  }

  function removeChannel(id: number) {
    requests.get(id)?.abort()
    requests.delete(id)
    channels.value = channels.value.filter((c) => c.id !== id)
  }

  function clearChannels() {
    for (const controller of requests.values()) controller.abort()
    requests.clear()
    channels.value = []
  }

  onScopeDispose(clearChannels)

  return reactive({
    enabled,
    channels,
    overlayActive,
    channelsLoading,
    canAdd,
    /** What `addCurrentMz()` would add. */
    currentMz: deps.currentMz,
    batchAddMode,
    shownChannels,
    setEnabled,
    toggleBatchAdd,
    addCurrentMz,
    addCurrentChannel,
    addPickedMz,
    removeChannel,
    toggleChannelVisible,
    updateChannelColor,
    updateChannelOpacity,
    retryChannel,
    clearChannels,
  })
}

export type IonChannelState = ReturnType<typeof useIonChannels>
