<script setup lang="ts">
import { computed, inject, shallowReactive, watch } from 'vue'
import { t } from '@/i18n'
import {
  artifactHandle,
  FIGURE_RESOLVER,
  TURN_FIGURES,
  type FigureReference,
  type ResolvedFigure,
} from './figureResolver'
import FigureGallery from './FigureGallery.vue'
const props = defineProps<{
  src?: string
  alt?: string
  title?: string
  group?: FigureReference[]
}>()
const resolve = inject(FIGURE_RESOLVER)
const requested = computed<FigureReference[]>(() => {
  if (!artifactHandle(props.src)) return []
  if (Array.isArray(props.group))
    return props.group.filter(
      (item) => item && typeof item.src === 'string' && artifactHandle(item.src),
    )
  return [{ src: props.src!, alt: props.alt ?? '', title: props.title }]
})
const refs = inject(TURN_FIGURES, undefined)?.(requested) ?? requested
// Streaming Markdown can append a figure on every reparse. Resolve each
// handle only once while present, and ignore late results for removed handles.
const results = shallowReactive(new Map<string, Partial<ResolvedFigure> & { pending: boolean }>())
const figures = computed(() =>
  refs.value.map(({ src, alt, title }) => ({ ...results.get(src), alt, title })),
)
watch(
  refs,
  (references) => {
    const sources = new Set(references.map((ref) => ref.src).filter(Boolean))
    for (const src of results.keys()) if (!sources.has(src)) results.delete(src)
    for (const src of sources) {
      if (results.has(src)) continue
      const pending = { pending: true }
      results.set(src, pending)
      const handle = artifactHandle(src)!
      void Promise.resolve(resolve?.(handle))
        .catch(() => undefined)
        .then((figure) => {
          if (results.get(src) === pending) results.set(src, { ...figure, pending: false })
        })
    }
  },
  { immediate: true },
)
</script>

<template>
  <FigureGallery v-if="refs.length" :figures="figures" />
  <img
    v-else-if="src && /^https?:\/\//i.test(src)"
    :src="src"
    :alt="alt ?? ''"
    :title="title"
    class="max-w-full rounded-md"
  />
  <span v-else-if="!requested.length">{{ alt ?? t('common.agent.imageAlt') }}</span>
</template>
