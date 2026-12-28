<script setup lang="ts">
/** 一次工具调用：一行显示工具名和入参，展开看完整入参和结果 */
import { computed } from 'vue'
import type { UiPart } from '../../plugins/session-transcript'
import { CodeBlock, CodeBlockContent } from '../ui/code-block'
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger } from '../ui/trace'
import { operationError } from './operationError'
import StepLine from './StepLine.vue'

const props = defineProps<{ part: Extract<UiPart, { type: 'tool' }> }>()

const entries = computed(() => Object.entries((props.part.input ?? {}) as Record<string, unknown>))

const inputSummary = computed(() =>
  entries.value
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', '),
)
const inputJson = computed(() => JSON.stringify(props.part.input, null, 2))
</script>

<template>
  <TraceCollapsible>
    <TraceCollapsibleTrigger class="w-full">
      <StepLine :state="part.state" :title="part.name" :summary="inputSummary" />
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent class="space-y-1.5">
      <CodeBlock v-if="entries.length > 0" size="sm">
        <CodeBlockContent wrap>{{ inputJson }}</CodeBlockContent>
      </CodeBlock>
      <div v-if="part.images?.length" class="flex flex-wrap gap-2">
        <template v-for="(src, index) in part.images" :key="part.attachments?.[index]?.id ?? index">
          <a v-if="src" :href="src" target="_blank" rel="noreferrer">
            <img
              :src="src"
              :alt="part.attachments?.[index]?.label ?? part.name"
              class="max-h-48 max-w-full rounded border border-base-300"
            />
          </a>
        </template>
      </div>
      <CodeBlock
        v-if="part.preview"
        size="sm"
        :variant="part.state === 'error' ? 'destructive' : 'default'"
      >
        <CodeBlockContent wrap class="max-h-48 overflow-y-auto">{{
          part.state === 'error' ? operationError(part.preview) : part.preview
        }}</CodeBlockContent>
      </CodeBlock>
    </TraceCollapsibleContent>
  </TraceCollapsible>
</template>
