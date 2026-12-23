<script setup lang="ts">
/** 图像只在正文展示。工具行仅用于运行状态和错误反馈。 */
import { computed } from 'vue'
import type { UiPart } from '../../plugins/session-transcript'
import { t } from '@/i18n'
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger } from '../ui/trace'
import { operationError } from './operationError'
import StepLine from './StepLine.vue'

const props = defineProps<{ part: Extract<UiPart, { type: 'tool' }> }>()

const summary = computed(() => {
  const { state, preview } = props.part
  if (state === 'running') return t('common.agent.ionView.running')
  if (state !== 'error') return t('common.agent.ionView.stopped')
  if (preview.startsWith('TOOL_NOT_STARTED:')) return t('common.agent.ionView.skipped')
  if (preview.startsWith('TOOL_OUTCOME_UNKNOWN:')) return t('common.agent.ionView.interrupted')
  if (preview.includes('[EMPTY_BOX]')) return t('common.agent.ionView.emptyBox')
  if (/\[(?:BOX|POINT)_OUTSIDE\]/.test(preview)) return t('common.agent.ionView.outside')
  return t('common.agent.ionView.failed')
})
</script>

<template>
  <TraceCollapsible>
    <component :is="part.state === 'error' ? TraceCollapsibleTrigger : 'div'" class="w-full">
      <StepLine :state="part.state" :title="t('common.agent.ionView.title')" :summary="summary" />
    </component>
    <TraceCollapsibleContent class="space-y-2 text-xs">
      <p v-if="part.state === 'error'" class="max-h-44 overflow-auto break-words text-destructive">
        {{ operationError(part.preview) }}
      </p>
    </TraceCollapsibleContent>
  </TraceCollapsible>
</template>
