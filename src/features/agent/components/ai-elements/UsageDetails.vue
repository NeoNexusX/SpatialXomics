<script setup lang="ts">
import { computed } from 'vue'
import { totalInputTokens, type UsageSummary } from '../../plugins/llm'
import { countText, rateText } from './usageFormat'

const props = defineProps<{ usage: UsageSummary; turn?: boolean }>()
const partial = computed(() => props.usage.cacheReports < props.usage.requests)
</script>

<template>
  <section class="space-y-3 text-xs tabular-nums">
    <div>
      <div class="flex items-center justify-between gap-2 font-medium">
        <span>{{
          turn ? $t('common.agent.context.turnTokens') : $t('common.agent.context.sessionTokens')
        }}</span>
        <span class="text-[11px] text-muted-foreground">
          {{ $t('common.agent.context.requests', { count: usage.requests }) }}
        </span>
      </div>
      <dl class="mt-2 space-y-1">
        <div class="flex justify-between gap-2">
          <dt class="text-muted-foreground">{{ $t('common.agent.context.inputUsed') }}</dt>
          <dd>{{ countText(usage.reports ? totalInputTokens(usage) : undefined) }}</dd>
        </div>
        <div class="flex justify-between gap-2">
          <dt class="text-muted-foreground">{{ $t('common.agent.context.outputUsed') }}</dt>
          <dd>{{ countText(usage.reports ? usage.outputTokens : undefined) }}</dd>
        </div>
        <div class="flex justify-between gap-2">
          <dt class="text-muted-foreground">{{ $t('common.agent.context.cacheRead') }}</dt>
          <dd>{{ countText(usage.cacheReadTokens) }}</dd>
        </div>
        <div v-if="usage.cacheWriteTokens !== undefined" class="flex justify-between gap-2">
          <dt class="text-muted-foreground">{{ $t('common.agent.context.cacheWrite') }}</dt>
          <dd>{{ countText(usage.cacheWriteTokens) }}</dd>
        </div>
        <div class="flex justify-between gap-2">
          <dt class="text-muted-foreground">{{ $t('common.agent.context.uncached') }}</dt>
          <dd>{{ countText(partial ? undefined : usage.inputTokens) }}</dd>
        </div>
      </dl>
    </div>
    <div>
      <div class="flex items-center justify-between gap-2 font-medium">
        <span>{{ $t('common.agent.context.hitRate') }}</span>
        <span>{{ rateText(usage) }}</span>
      </div>
      <p v-if="partial" class="mt-1.5 text-[11px] leading-4 text-muted-foreground">
        {{
          usage.cacheReports
            ? $t('common.agent.context.partial', {
                known: usage.cacheReports,
                total: usage.requests,
              })
            : $t('common.agent.context.unknown')
        }}
      </p>
    </div>
  </section>
</template>
