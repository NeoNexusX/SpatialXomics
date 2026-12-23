<script setup lang="ts">
/** 步骤里的一行：状态图标、名称、截断的说明 */
import { CheckIcon, CircleSlashIcon, XIcon } from '@lucide/vue'
import type { UiPart } from '../../plugins/session-transcript'
import { Spinner } from '../ui/spinner'
import { TraceDescription, TraceIcon, TraceLine, TraceTitle } from '../ui/trace'

defineProps<{
  state: Extract<UiPart, { type: 'tool' }>['state']
  title: string
  summary?: string
}>()
</script>

<template>
  <TraceLine :status="state === 'running' || state === 'error' ? state : undefined">
    <TraceIcon>
      <Spinner v-if="state === 'running'" />
      <XIcon v-else-if="state === 'error'" />
      <CircleSlashIcon v-else-if="state === 'stopped'" />
      <CheckIcon v-else />
    </TraceIcon>
    <TraceTitle class="shrink-0">{{ title }}</TraceTitle>
    <TraceDescription v-if="summary" class="min-w-0 shrink truncate">{{
      summary
    }}</TraceDescription>
  </TraceLine>
</template>
