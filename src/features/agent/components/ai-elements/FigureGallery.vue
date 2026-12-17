<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
  ExpandIcon,
  EyeIcon,
  EyeOffIcon,
} from '@lucide/vue'
import { t } from '@/i18n'
import type { ResolvedFigure } from './figureResolver'
import IconButton from './IconButton.vue'

const props = defineProps<{
  figures: (Partial<ResolvedFigure> & { alt: string; title?: string; pending?: boolean })[]
}>()
const dialog = ref<HTMLDialogElement>()
const viewer = ref<HTMLElement>()
const index = ref(-1)
const zoom = ref(1)
const current = computed(() => props.figures[index.value])
const clean = ref<string>()
const loading = ref(false)
const failed = ref(false)
const displayed = computed(() => clean.value ?? current.value?.src)
let ticket = 0
async function toggleMarks() {
  const load = current.value?.loadClean
  if (!load) return
  if (clean.value) {
    clean.value = undefined
    return
  }
  const requested = ++ticket
  failed.value = false
  loading.value = true
  try {
    const url = await load()
    if (requested === ticket) clean.value = url
  } catch {
    if (requested === ticket) failed.value = true
  } finally {
    if (requested === ticket) loading.value = false
  }
}
watch(
  [index, () => current.value?.src],
  () => {
    ticket++
    clean.value = undefined
    failed.value = loading.value = false
  },
  { flush: 'sync' },
)
const available = computed(() => props.figures.filter((f) => f.src).length)
const tiles = computed(() => {
  const entries = props.figures.map((figure, index) => ({ figure, index }))
  if (entries.length <= 4) return entries
  // Keep an entry point into the dialog when some of the first images failed.
  return (available.value ? entries.filter(({ figure }) => figure.src) : entries).slice(0, 4)
})
function open(i: number) {
  index.value = i
  zoom.value = 1
  dialog.value?.showModal()
}
function step(delta: number) {
  const count = props.figures.length
  for (let i = 1; i < count; i++) {
    const next = (index.value + i * delta + count) % count
    if (props.figures[next]?.src) {
      index.value = next
      zoom.value = 1
      break
    }
  }
}
watch(
  () => current.value?.src,
  (src) => {
    if (!src && dialog.value?.open) dialog.value.close()
  },
)
watch(
  zoom,
  () => {
    const el = viewer.value
    if (el) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
    }
  },
  { flush: 'post' },
)
</script>

<template>
  <div
    class="figure-gallery"
    :class="{
      multiple: figures.length > 1,
      paired: figures.length === 2 && figures.some((f) => f.overview),
    }"
  >
    <figure
      v-for="({ figure, index: position }, i) in tiles"
      :key="position"
      class="m-0 min-w-0"
      :class="{ overview: figure.overview }"
    >
      <button
        v-if="figure.src"
        type="button"
        class="figure-open"
        :style="{
          maxWidth: figure.aspect ? 'calc(min(65dvh, 640px) * ' + figure.aspect + ')' : undefined,
        }"
        :aria-label="t('common.agent.ionView.open') + ' ' + figure.alt"
        @click="open(position)"
      >
        <img :src="figure.src" :alt="figure.alt" :title="figure.title" loading="lazy" />
        <span v-if="i === 3 && available > 4" class="more">{{ '+' + (available - 4) }}</span>
      </button>
      <span v-else class="text-sm text-muted-foreground">{{
        figure.pending ? t('common.agent.figureLoading') : t('common.agent.figureUnavailable')
      }}</span>
      <figcaption
        v-if="figure.alt"
        class="mt-1 text-center text-xs break-words text-muted-foreground"
      >
        {{ figure.alt }}
      </figcaption>
    </figure>
    <dialog
      ref="dialog"
      class="figure-dialog"
      :aria-label="current?.alt || t('common.agent.imageAlt')"
      @keydown.left.prevent.stop="step(-1)"
      @keydown.right.prevent.stop="step(1)"
      @keydown.esc.stop
      @close="index = -1"
      @click.self="dialog?.close()"
    >
      <div class="toolbar">
        <template v-if="figures.length > 1">
          <IconButton
            :label="t('common.agent.ionView.previous')"
            :disabled="available < 2"
            @click="step(-1)"
            ><ChevronLeftIcon
          /></IconButton>
          <span class="text-xs tabular-nums">{{ index + 1 }} / {{ figures.length }}</span>
          <IconButton
            :label="t('common.agent.ionView.next')"
            :disabled="available < 2"
            @click="step(1)"
            ><ChevronRightIcon
          /></IconButton>
        </template>
        <div class="flex-1"></div>
        <IconButton
          :label="t('common.agent.ionView.zoomOut')"
          :disabled="zoom === 1"
          @click="zoom -= 0.5"
          ><MinusIcon
        /></IconButton>
        <IconButton :label="t('common.agent.ionView.fit')" @click="zoom = 1"
          ><ExpandIcon
        /></IconButton>
        <IconButton
          :label="t('common.agent.ionView.zoomIn')"
          :disabled="zoom >= 6"
          @click="zoom += 0.5"
          ><PlusIcon
        /></IconButton>
        <IconButton
          v-if="current?.loadClean"
          :disabled="loading"
          :label="clean ? t('common.agent.ionView.showMarks') : t('common.agent.ionView.hideMarks')"
          @click="toggleMarks"
        >
          <EyeOffIcon v-if="clean" /><EyeIcon v-else />
        </IconButton>
        <a
          v-if="displayed"
          :href="displayed"
          :download="'figure-' + (index + 1) + (clean ? '-clean' : '')"
          :aria-label="t('common.agent.ionView.download')"
          :title="t('common.agent.ionView.download')"
          class="grid size-8 place-items-center rounded-full hover:bg-white/15"
          ><DownloadIcon class="size-4"
        /></a>
        <IconButton :label="t('common.agent.ionView.close')" @click="dialog?.close()"
          ><XIcon
        /></IconButton>
      </div>
      <div ref="viewer" class="viewer">
        <img
          v-if="displayed"
          :src="displayed"
          :alt="current?.alt"
          :style="{ width: zoom * 100 + '%', height: zoom * 100 + '%' }"
          @dblclick="zoom = zoom === 1 ? 2 : 1"
        />
      </div>
      <div class="truncate px-4 py-2 text-center text-sm" :title="current?.alt">
        {{ failed ? t('common.agent.figureUnavailable') : current?.alt }}
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.figure-gallery {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 0.65rem;
  margin: 0.75rem 0;
  container-type: inline-size;
}
.multiple {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.figure-open {
  position: relative;
  display: block;
  cursor: zoom-in;
  margin-inline: auto;
  width: 100%;
  overflow: hidden;
  border-radius: 0.5rem;
}
.figure-open img {
  display: block;
  margin: auto;
  width: 100%;
  height: auto;
}
.multiple .overview,
.paired figure {
  grid-column: 1/-1;
}
@container (max-width: 330px) {
  .multiple figure {
    grid-column: 1/-1;
  }
}
.more {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: white;
  background: #0009;
  font-size: 1.5rem;
}
.figure-dialog {
  margin: auto;
  padding: 0;
  width: min(96vw, 1600px);
  height: 92dvh;
  max-width: 96vw;
  max-height: 95dvh;
  background: #0a0a0f;
  color: white;
  overflow: hidden;
  border-radius: 12px;
}
.figure-dialog[open] {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
}
.figure-dialog::backdrop {
  background: #000b;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  padding: 0.35rem;
  gap: clamp(0px, 0.5vw, 0.4rem);
}
.toolbar :deep(button) {
  color: inherit;
}
.toolbar :deep(button:hover) {
  background: #ffffff26;
}
.viewer {
  overflow: auto;
  overscroll-behavior: contain;
}
.viewer img {
  max-width: none;
  max-height: none;
  object-fit: contain;
}
</style>
