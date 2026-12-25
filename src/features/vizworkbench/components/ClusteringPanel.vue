<script setup lang="ts">
/**
 * UMAP / KMeans clustering: the opt-in task switch, the UMAP and KMeans
 * overlays with their opacity and PNG export, and the local KMeans run (k and
 * an optional ROI scope) with its cluster picker.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import SectionHelp from '@/features/vizworkbench/components/SectionHelp.vue'
import type {
  ClusteringState,
  OverlayKind,
} from '@/features/vizworkbench/composables/useOverlayData'
import type { ConfirmedROI } from '@/features/vizworkbench/composables/useROI'
import { rgbCss } from '@/features/vizworkbench/utils/regionPalette'
import { isSelected } from '@/features/vizworkbench/utils/selection'

const props = defineProps<{
  /** UMAP task status, overlays and local KMeans. */
  clustering: ClusteringState
  /** Saved ROIs a KMeans run can be restricted to. */
  rois: ConfirmedROI[]
}>()

const OVERLAYS: { kind: OverlayKind; name: string; on: string; off: string; range: string }[] = [
  {
    kind: 'umap',
    name: 'UMAP',
    on: 'bg-teal-500 text-white border-teal-500',
    off: 'bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800 hover:bg-teal-200 dark:hover:bg-teal-900',
    range: 'text-teal-500',
  },
  {
    kind: 'kmeans',
    name: 'KMeans',
    on: 'bg-rose-500 text-white border-rose-500',
    off: 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-200 dark:hover:bg-rose-900',
    range: 'text-rose-500',
  },
]
const shown = computed(() => OVERLAYS.find(({ kind }) => kind === props.clustering.shownOverlay))
const shownKmeans = computed(() =>
  shown.value?.kind === 'kmeans' ? props.clustering.kmeans : null,
)

// UMAP/KMeans overlays are opt-in: buttons stay grayed out until the user
// flips this switch. First-time enabling asks for confirmation (it starts a
// backend clustering task); re-enabling an existing task does not.
const computationEnabled = ref(false)
const showConfirm = ref(false)
const overlaysEnabled = computed(() => computationEnabled.value && props.clustering.clusteringReady)
const toggleRef = ref<HTMLInputElement | null>(null)

// KMeans is computed locally with the k from the inline stepper: the KMeans
// button computes on first use and toggles the cached result afterwards;
// choosing another k goes through the stepper's Compute button.
const K_MIN = 2
const K_MAX = 20
const K_DEFAULT = 5

/** Raw stepper value; '' while the number field is cleared. */
const kDraft = shallowRef<number | ''>(K_DEFAULT)

function clampK(k: number): number {
  return Math.min(K_MAX, Math.max(K_MIN, Math.round(k)))
}

/** The k a run would use: the draft snapped into range, or the applied k
 *  while the field is empty. */
const kTarget = computed(() => {
  const raw = kDraft.value
  return raw === '' || !Number.isFinite(raw)
    ? (props.clustering.kmeans?.k ?? K_DEFAULT)
    : clampK(raw)
})

/** ROI that the next run clusters inside; null (the default) clusters every pixel. */
const kmeansScopeId = shallowRef<string | null>(null)
const kmeansScopeRoi = computed(
  () => props.rois.find((roi) => roi.id === kmeansScopeId.value) ?? null,
)
// ROI ids restart after "Clear all", so drop the choice once its ROI object is gone.
watch(
  () => props.rois,
  (rois, previous) => {
    const chosen = previous.find((roi) => roi.id === kmeansScopeId.value)
    if (chosen && !rois.includes(chosen)) kmeansScopeId.value = null
  },
)

// Re-running the applied k and scope is disabled: the seed is fixed, so it
// would only reset the region comparison and the cluster selection.
const canRunKmeans = computed(
  () =>
    !props.clustering.kmeansComputing &&
    (kTarget.value !== props.clustering.kmeans?.k ||
      kmeansScopeRoi.value?.mask !== props.clustering.kmeans?.scope?.mask),
)

const kmeansRunClass = computed(() => {
  if (props.clustering.kmeansComputing) return 'bg-rose-400 text-white border-rose-400'
  return canRunKmeans.value
    ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-500 hover:border-rose-600'
    : 'bg-transparent text-rose-900/40 dark:text-rose-100/40 border-transparent'
})

const K_STEP_CLASS =
  'btn btn-xs btn-square join-item shadow-none bg-base-100 border-rose-200 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:text-rose-200 dark:hover:bg-rose-900/50 disabled:opacity-40'

function stepK(delta: number) {
  kDraft.value = clampK(kTarget.value + delta)
}

/** Blur / Enter: show the k that would actually run. */
function commitK() {
  kDraft.value = kTarget.value
}

function runKmeans() {
  commitK()
  if (canRunKmeans.value) props.clustering.runKmeans(kTarget.value, kmeansScopeRoi.value)
}

function onOverlayClick(kind: OverlayKind) {
  if (kind === 'kmeans' && !props.clustering.kmeans) runKmeans()
  else props.clustering.toggleOverlay(kind)
}

// Recover the enable state when the task turns out ready - either from the
// on-demand probe (a finished task already existed) or from a Refresh that
// found completion. No confirmation needed: no new compute is triggered.
watch(
  () => props.clustering.clusteringReady,
  (ready) => {
    if (ready) computationEnabled.value = true
  },
)

async function onToggleComputation(e: Event) {
  const checked = (e.target as HTMLInputElement).checked
  if (checked) {
    if (props.clustering.clusteringReady || props.clustering.clusteringComputing) {
      // The task already exists - enabling only reads data/status, so skip
      // the compute-cost confirmation.
      computationEnabled.value = true
    } else {
      // Only an explicit opt-in may probe for or create clustering data.
      if (await props.clustering.probeExisting()) return
      if (!toggleRef.value?.checked) return
      showConfirm.value = true
    }
  } else {
    computationEnabled.value = false
    // Hide the active overlay when the user opts out.
    if (shown.value) props.clustering.toggleOverlay(shown.value.kind)
  }
}

function confirmEnable() {
  computationEnabled.value = true
  showConfirm.value = false
  // Kick off task creation immediately on confirm; the toast + status rows
  // are driven by the composable in response to this.
  void props.clustering.createClusteringTask()
}

function cancelEnable() {
  computationEnabled.value = false
  showConfirm.value = false
  // The toggle was never committed, so revert its visual state manually —
  // :checked won't re-apply because computationEnabled is unchanged.
  if (toggleRef.value) toggleRef.value.checked = false
}
</script>

<template>
  <div>
    <!-- The task status and the KMeans k row share the slot under the buttons,
         so a finished UMAP task swaps one strip for the other without shifting
         the panel. -->
    <div class="mt-1 flex flex-col gap-2">
      <label
        class="flex items-center justify-between cursor-pointer select-none kawaru-text-75"
        :class="{ 'opacity-60 pointer-events-none': clustering.clusteringCreating }"
      >
        <span class="text-base-content">{{ $t('vizworkbench.overlay.enable') }}</span>
        <input
          ref="toggleRef"
          type="checkbox"
          class="toggle toggle-sm toggle-primary"
          :checked="computationEnabled"
          :disabled="
            clustering.clusteringCreating || clustering.overlayLoading || clustering.kmeansComputing
          "
          @change="onToggleComputation"
        />
      </label>

      <div class="flex gap-2">
        <button
          v-for="overlay in OVERLAYS"
          :key="overlay.kind"
          type="button"
          class="btn btn-sm flex-1 kawaru-text-68 rounded-lg transition-colors"
          :class="
            !overlaysEnabled
              ? 'bg-base-200 dark:bg-base-300 text-base-content/40 border-base-300 dark:border-base-400 cursor-not-allowed'
              : overlay === shown
                ? overlay.on
                : overlay.off
          "
          :disabled="!overlaysEnabled || (overlay.kind === 'kmeans' && clustering.kmeansComputing)"
          :aria-pressed="overlay === shown"
          @click="onOverlayClick(overlay.kind)"
        >
          {{ overlay.name }}
        </button>
      </div>

      <!-- UMAP task status: teal like the UMAP button -->
      <div
        v-if="
          clustering.clusteringCreating ||
          (clustering.clusteringComputing && !clustering.clusteringReady)
        "
        class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 bg-teal-50 text-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
      >
        <span class="loading loading-spinner loading-xs shrink-0"></span>
        <span class="flex-1 min-w-0 truncate">{{
          clustering.clusteringCreating
            ? $t('vizworkbench.overlay.creating')
            : $t('vizworkbench.overlay.computing')
        }}</span>
        <button
          v-if="!clustering.clusteringCreating"
          type="button"
          class="btn btn-ghost btn-xs gap-1 shrink-0 kawaru-text-62 text-teal-700 hover:bg-teal-100 hover:border-transparent dark:text-teal-200 dark:hover:bg-teal-900/60"
          :disabled="clustering.clusteringRefreshing"
          @click="clustering.refreshClusteringStatus()"
        >
          <span
            v-if="clustering.clusteringRefreshing"
            class="loading loading-spinner loading-xs"
          ></span>
          <SvgIcon v-else type="refresh" />
          {{ $t('common.action.refresh') }}
        </button>
      </div>
      <!-- KMeans k and scope: rose like the KMeans button -->
      <div
        v-else-if="overlaysEnabled"
        class="flex flex-col gap-1.5 rounded-lg px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/40"
      >
        <div class="flex items-center gap-2">
          <div class="flex flex-1 min-w-0 items-center gap-1">
            <span class="truncate text-rose-900/80 dark:text-rose-100/80">
              {{ $t('vizworkbench.overlay.kLabel') }}
            </span>
            <SectionHelp :label="$t('vizworkbench.overlay.kLabel')">
              {{ $t('vizworkbench.overlay.kHint', { min: K_MIN, max: K_MAX }) }}
            </SectionHelp>
          </div>
          <div class="join shrink-0">
            <button
              type="button"
              :class="K_STEP_CLASS"
              :aria-label="$t('vizworkbench.overlay.kDecrease')"
              :disabled="clustering.kmeansComputing || kTarget <= K_MIN"
              @click="stepK(-1)"
            >
              <SvgIcon type="minus" class="size-4" />
            </button>
            <!-- daisyUI 的 .input-xs 给隐藏的微调箭头留了 -0.75rem 右外边距，px-0 时会把
                 数字挤偏右，所以箭头的外边距要清零 -->
            <input
              v-model.number="kDraft"
              type="number"
              inputmode="numeric"
              :min="K_MIN"
              :max="K_MAX"
              step="1"
              class="input input-xs join-item w-10 px-0 text-center font-mono kawaru-text-68 border-rose-200 dark:border-rose-800 focus:outline-rose-400 focus:outline-offset-0 [appearance:textfield] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              :aria-label="$t('vizworkbench.overlay.kLabel')"
              :disabled="clustering.kmeansComputing"
              @change="commitK"
              @keydown.enter.prevent="runKmeans"
            />
            <button
              type="button"
              :class="K_STEP_CLASS"
              :aria-label="$t('vizworkbench.overlay.kIncrease')"
              :disabled="clustering.kmeansComputing || kTarget >= K_MAX"
              @click="stepK(1)"
            >
              <SvgIcon type="plus" class="size-4" />
            </button>
          </div>
          <button
            type="button"
            class="btn btn-xs shrink-0 shadow-none kawaru-text-62"
            :class="kmeansRunClass"
            :disabled="!canRunKmeans"
            @click="runKmeans"
          >
            <span
              v-if="clustering.kmeansComputing"
              class="loading loading-spinner loading-xs"
            ></span>
            {{ $t('vizworkbench.overlay.compute') }}
          </button>
        </div>
        <div v-if="rois.length" class="flex items-center gap-2">
          <div class="flex flex-1 min-w-0 items-center gap-1">
            <span class="truncate text-rose-900/80 dark:text-rose-100/80">
              {{ $t('vizworkbench.overlay.kmeansScope') }}
            </span>
            <SectionHelp :label="$t('vizworkbench.overlay.kmeansScope')">
              {{ $t('vizworkbench.overlay.kmeansScopeHint') }}
            </SectionHelp>
          </div>
          <select
            v-model="kmeansScopeId"
            class="select select-xs w-34 shrink-0 kawaru-text-62 border-rose-200 dark:border-rose-800 focus:outline-rose-400 focus:outline-offset-0"
            :aria-label="$t('vizworkbench.overlay.kmeansScope')"
            :disabled="clustering.kmeansComputing"
          >
            <option :value="null">{{ $t('vizworkbench.overlay.kmeansScopeAll') }}</option>
            <option v-for="roi in rois" :key="roi.id" :value="roi.id">
              {{ roi.label }}
            </option>
          </select>
        </div>
      </div>

      <div
        v-if="clustering.overlayLoading && computationEnabled"
        class="text-base-content/60 flex items-center gap-1"
      >
        <span class="loading loading-spinner loading-xs"></span>
        {{ $t('vizworkbench.overlay.loading') }}
      </div>

      <div v-if="clustering.overlayError" class="text-error flex items-center gap-2">
        <span class="flex-1">{{ $t('vizworkbench.overlay.unavailable') }}</span>
        <button
          class="btn btn-ghost btn-sm text-error kawaru-text-62"
          @click="clustering.retryClustering()"
        >
          {{ $t('common.action.retry') }}
        </button>
      </div>
    </div>

    <!-- Opacity and PNG export of the shown overlay -->
    <div v-if="shown" class="mt-3">
      <div class="flex items-center justify-between font-semibold text-base-content mb-1">
        <span>
          {{ $t('vizworkbench.overlay.opacity', { name: shown.name }) }}
          <span v-if="shownKmeans" class="ml-1.5 font-mono font-normal text-base-content/60"
            >(k={{ shownKmeans.k }})</span
          >
        </span>
        <span class="font-mono font-normal"
          >{{ Math.round(clustering.overlayAlpha[shown.kind] / 2.55) }}%</span
        >
      </div>
      <p
        v-if="shownKmeans?.scope"
        data-testid="kmeans-scope"
        class="-mt-0.5 mb-1 truncate text-base-content/60"
        :title="shownKmeans.scope.label"
      >
        {{ $t('vizworkbench.overlay.kmeansScope') }} · {{ shownKmeans.scope.label }}
      </p>
      <input
        type="range"
        min="0"
        max="255"
        :value="clustering.overlayAlpha[shown.kind]"
        class="range range-sm w-full [--range-fill:0]"
        :class="shown.range"
        :aria-label="$t('vizworkbench.overlay.opacity', { name: shown.name })"
        @input="clustering.setOverlayAlpha(shown.kind, +($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        class="btn btn-sm btn-ghost gap-1 mt-1.5 w-full kawaru-text-62"
        :title="$t('vizworkbench.overlay.exportHint', { name: shown.name })"
        @click="clustering.exportOverlay(shown.kind)"
      >
        <SvgIcon type="download" />
        {{ $t('vizworkbench.overlay.exportPng', { name: shown.name }) }}
      </button>

      <!-- Cluster picker: also drives the export mask -->
      <div v-if="shownKmeans" class="mt-2 pt-2 border-t border-base-content/15">
        <h3 class="kawaru-text-75 font-semibold text-base-content mb-1">
          {{ $t('vizworkbench.overlay.clusters') }}
          <span class="font-mono font-normal text-base-content/60">
            {{ clustering.selectedKmeansIds?.size ?? shownKmeans.clusters.length }}/{{
              shownKmeans.clusters.length
            }}
          </span>
        </h3>
        <div class="grid grid-cols-2 gap-x-3 gap-y-0.5 max-h-48 overflow-y-auto">
          <label
            v-for="c in shownKmeans.clusters"
            :key="c.id"
            class="flex items-center gap-1.5 py-1 cursor-pointer select-none kawaru-text-75"
          >
            <input
              type="checkbox"
              class="checkbox checkbox-xs checkbox-primary"
              :checked="isSelected(clustering.selectedKmeansIds, c.id)"
              @change="clustering.toggleKmeansCluster(c.id)"
            />
            <span
              class="w-3 h-3 rounded-sm border border-base-content/30 shrink-0"
              :style="{ backgroundColor: rgbCss(c.color) }"
            ></span>
            <span class="text-base-content truncate">{{
              $t('vizworkbench.kmeans.cluster', { id: c.id })
            }}</span>
          </label>
        </div>
        <div class="flex gap-2 mt-2">
          <button
            type="button"
            class="btn btn-ghost btn-sm flex-1 kawaru-text-62"
            @click="clustering.selectAllKmeansClusters()"
          >
            {{ $t('vizworkbench.mask.all') }}
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-sm flex-1 kawaru-text-62"
            @click="clustering.clearKmeansClusters()"
          >
            {{ $t('common.action.clear') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Opt-in confirmation: first-time enable starts a backend clustering task -->
    <Teleport to="body">
      <ConfirmDialog
        v-if="showConfirm"
        open
        :title="$t('vizworkbench.overlay.umapTitle')"
        :message="$t('vizworkbench.overlay.umapMessage')"
        :confirm-label="$t('common.action.continue')"
        @confirm="confirmEnable"
        @cancel="cancelEnable"
      />
    </Teleport>
  </div>
</template>
