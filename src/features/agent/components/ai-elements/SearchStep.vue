<script setup lang="ts">
/** 端点执行的一次网页搜索：一行显示查询词和结果，展开看全部来源 */
import { computed } from 'vue'
import { CheckIcon, CircleSlashIcon, XIcon } from '@lucide/vue'
import type { UiPart } from '../../plugins/session-transcript'
import { Spinner } from '../ui/spinner'
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '../ui/trace'
import { t } from '@/i18n'

const props = defineProps<{ part: Extract<UiPart, { type: 'search' }> }>()

const outcome = computed(() => {
  const { state, sources, errorCode } = props.part
  if (state === 'error') return t('common.agent.search.failed', { code: errorCode ?? '' })
  if (state !== 'done') return ''
  return sources.length
    ? t('common.agent.search.sources', sources.length)
    : t('common.agent.search.noResults')
})

const summary = computed(() =>
  [props.part.query && JSON.stringify(props.part.query), outcome.value].filter(Boolean).join(' · '),
)

const lineStatus = computed(() => {
  if (props.part.state === 'running') return 'running'
  return props.part.state === 'error' ? 'error' : undefined
})

/** 来源链接来自端点，只放行 http(s) */
function parseHttpUrl(url: string): URL | undefined {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : undefined
  } catch {
    return undefined
  }
}

const sources = computed(() =>
  props.part.sources.map((source) => {
    const parsed = parseHttpUrl(source.url)
    const host = parsed ? parsed.hostname.replace(/^www\./, '') : source.url
    return {
      ...source,
      href: parsed?.href,
      meta: [source.siteName || host, source.publishedAt].filter(Boolean).join(' · '),
    }
  }),
)
</script>

<template>
  <TraceCollapsible :disabled="!sources.length">
    <TraceCollapsibleTrigger class="w-full">
      <TraceLine :status="lineStatus">
        <TraceIcon>
          <Spinner v-if="part.state === 'running'" />
          <XIcon v-else-if="part.state === 'error'" />
          <CircleSlashIcon v-else-if="part.state === 'stopped'" />
          <CheckIcon v-else />
        </TraceIcon>
        <TraceTitle class="shrink-0">{{ part.name }}</TraceTitle>
        <TraceDescription v-if="summary" class="min-w-0 shrink truncate">{{
          summary
        }}</TraceDescription>
      </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent>
      <ol class="m-0 flex list-none flex-col gap-2 p-0">
        <li v-for="(source, index) in sources" :key="index" class="min-w-0 text-xs leading-snug">
          <a
            v-if="source.href"
            :href="source.href"
            target="_blank"
            rel="noopener noreferrer"
            class="block truncate font-medium text-(--sxo-accent) underline-offset-4 hover:underline"
            >{{ source.title }}</a
          >
          <span v-else class="block truncate font-medium">{{ source.title }}</span>
          <span class="block truncate text-muted-foreground">{{ source.meta }}</span>
          <span v-if="source.snippet" class="line-clamp-2 block text-muted-foreground">{{
            source.snippet
          }}</span>
        </li>
      </ol>
    </TraceCollapsibleContent>
  </TraceCollapsible>
</template>
