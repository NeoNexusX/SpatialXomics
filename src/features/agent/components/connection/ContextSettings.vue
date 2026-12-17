<script setup lang="ts">
import { computed, shallowRef, watch, onScopeDispose } from 'vue'
import { t } from '@/i18n'
import { useModelCatalog } from '../../composables/useModelCatalog'
import { endpointKey, type ResolvedEndpoint } from '../../plugins/connection'
import {
  DEFAULT_EFFORT,
  EFFORTS,
  DEFAULT_CONTEXT_WINDOW,
  MAX_OUTPUT_TOKENS,
  MIN_CONTEXT_WINDOW,
  readModelPreferences,
  resolveGeneration,
  saveModelPreferences,
  type LlmResolvedModelInfo,
  type ModelPreferences,
  type ReasoningEffort,
} from '../../plugins/llm'
import { whenAgentReady } from '../../bootstrap'
import { readBlobText } from '../../plugins/attachments'
import { Button } from '../ui/button'

const props = defineProps<{ endpoint: ResolvedEndpoint | null; model: string }>()
const error = shallowRef('')
const instructionName = shallowRef('')
const busy = shallowRef(false)
const presets = [32_768, 65_536, 131_072, 262_144, MAX_OUTPUT_TOKENS]
const info = shallowRef<LlmResolvedModelInfo>()
const loading = shallowRef(false)
const context = shallowRef<number | ''>('')
const output = shallowRef<number | 'auto' | 'custom'>('auto')
const customOutput = shallowRef<number | ''>('')
const effort = shallowRef<ReasoningEffort>(DEFAULT_EFFORT)

function load(settings: ModelPreferences) {
  context.value = settings.contextWindow ?? ''
  effort.value = settings.effort ?? DEFAULT_EFFORT
  const max = settings.maxTokens
  output.value = max === undefined ? 'auto' : presets.includes(max) ? max : 'custom'
  customOutput.value = max ?? ''
  error.value = ''
}

const draft = computed<ModelPreferences>(() => ({
  contextWindow: context.value === '' ? undefined : Number(context.value),
  maxTokens:
    output.value === 'auto'
      ? undefined
      : output.value === 'custom'
        ? Number(customOutput.value)
        : output.value,
  effort: effort.value === DEFAULT_EFFORT ? undefined : effort.value,
}))
const effective = computed(() => resolveGeneration(info.value ?? {}, draft.value))
const loadError = shallowRef('')
const valid = computed(
  () =>
    !!props.endpoint &&
    !!props.model &&
    !loading.value &&
    !effective.value.error &&
    !loadError.value,
)
const source = computed(() =>
  context.value !== ''
    ? t('common.agent.connection.manualValue')
    : info.value?.context
      ? t('common.agent.connection.modelValue')
      : t('common.agent.connection.defaultValue'),
)
const effortLabels = computed(() => ({
  low: t('common.agent.connection.low'),
  high: t('common.agent.connection.high'),
  max: t('common.agent.connection.max'),
}))

function tokens(count: number) {
  const exact = count.toLocaleString('en-US')
  if (count === DEFAULT_CONTEXT_WINDOW) return '1M · ' + exact
  return count >= 1024 && count % 1024 === 0 ? count / 1024 + 'K · ' + exact : exact
}

const { snapshot } = useModelCatalog()
const target = [
  () => (props.endpoint ? endpointKey(props.endpoint) : null),
  () => props.model,
] as const
watch(
  target,
  () => {
    const { endpoint, model } = props
    load(endpoint && model ? readModelPreferences(endpoint, model) : {})
  },
  { immediate: true },
)

// 刷新列表后同一模型也可能有新声明。重新校验，不重置正在编辑的值。
watch(
  [...target, () => snapshot.value.listing],
  async (_, __, onCleanup) => {
    const { endpoint, model } = props
    info.value = undefined
    loadError.value = ''
    loading.value = snapshot.value.listing
    if (!endpoint || !model || loading.value) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    loading.value = true
    try {
      const { llm } = await whenAgentReady()
      if (controller.signal.aborted) return
      const resolved = await llm.resolveModelInfo({ ...endpoint, model }, controller.signal)
      if (!controller.signal.aborted) info.value = resolved
    } catch (failure) {
      if (!controller.signal.aborted) loadError.value = String(failure)
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  },
  { immediate: true },
)

function save(): boolean {
  if (!props.endpoint || !valid.value) return false
  try {
    saveModelPreferences(props.endpoint, props.model, draft.value)
    error.value = ''
    return true
  } catch (failure) {
    error.value = String(failure)
    return false
  }
}
defineExpose({ valid, save })

async function importInstructions(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  busy.value = true
  try {
    const { agent } = await whenAgentReady()
    await agent.setInstructions(file.name, await readBlobText(file))
    instructionName.value = file.name
    error.value = ''
  } catch (failure) {
    error.value = String(failure)
  } finally {
    busy.value = false
    input.value = ''
  }
}

async function removeInstructions(): Promise<void> {
  busy.value = true
  try {
    await (await whenAgentReady()).agent.setInstructions('', '')
    instructionName.value = ''
    error.value = ''
  } catch (failure) {
    error.value = String(failure)
  } finally {
    busy.value = false
  }
}

let disposed = false
let unsubscribe: (() => void) | undefined
onScopeDispose(() => {
  disposed = true
  unsubscribe?.()
})
void whenAgentReady()
  .then(async ({ agent }) => {
    await agent.ready()
    if (disposed) return
    unsubscribe = agent.subscribe((snapshot) => {
      instructionName.value = snapshot.instructions?.name ?? ''
    })
  })
  .catch((failure) => {
    if (!disposed) error.value = String(failure)
  })
</script>

<template>
  <section class="space-y-3 border-t pt-4">
    <fieldset
      class="min-w-0 space-y-3"
      :disabled="!model || !endpoint || loading"
      :aria-busy="loading"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="kawaru-text-62 truncate font-medium">{{
          model || $t('common.agent.connection.chooseModel')
        }}</span>
        <Button type="button" variant="ghost" size="xs" @click="load({})">{{
          $t('common.agent.connection.restoreAuto')
        }}</Button>
      </div>
      <div class="space-y-1.5">
        <label for="sxo-context-window" class="kawaru-text-62 font-medium text-(--sxo-label-2)">{{
          $t('common.agent.connection.contextWindow')
        }}</label>
        <input
          id="sxo-context-window"
          v-model.number="context"
          type="number"
          :placeholder="String(effective.automaticContext)"
          :min="MIN_CONTEXT_WINDOW"
          :max="effective.contextLimit"
          step="1"
          class="kawaru-text-62 h-9 w-full rounded-lg border border-input bg-transparent px-3"
        />
        <p class="kawaru-text-56 text-(--sxo-label-2) tabular-nums" role="status">
          {{ loading ? '…' : source + ' · ' + tokens(effective.contextWindow) }}
        </p>
        <p class="kawaru-text-56 text-(--sxo-label-3)">
          {{ $t('common.agent.connection.contextWindowHint') }}
        </p>
      </div>
      <div class="space-y-1.5">
        <label for="sxo-output" class="kawaru-text-62 font-medium text-(--sxo-label-2)">{{
          $t('common.agent.connection.maxTokens')
        }}</label>
        <select
          id="sxo-output"
          v-model="output"
          class="kawaru-text-62 h-9 w-full rounded-lg border border-input bg-background px-2"
        >
          <option value="auto">
            {{ $t('common.agent.connection.automatic')
            }}<template v-if="effective.automaticOutput > 0">
              · {{ tokens(effective.automaticOutput) }}</template
            >
          </option>
          <option
            v-for="amount in presets"
            :key="amount"
            :value="amount"
            :disabled="amount > effective.outputLimit"
          >
            {{ tokens(amount) }}
          </option>
          <option value="custom">{{ $t('common.agent.connection.custom') }}</option>
        </select>
        <input
          v-if="output === 'custom'"
          id="sxo-output-custom"
          v-model.number="customOutput"
          type="number"
          min="1"
          :max="Math.max(1, effective.outputLimit)"
          step="1"
          :aria-label="$t('common.agent.connection.maxTokens')"
          class="kawaru-text-62 h-9 w-full rounded-lg border border-input bg-transparent px-3"
        />
        <p v-if="effective.outputLimit > 0" class="kawaru-text-56 text-(--sxo-label-3)">
          {{ $t('common.agent.connection.outputLimit', { max: tokens(effective.outputLimit) }) }}
        </p>
      </div>
      <div class="space-y-1.5">
        <label for="sxo-effort" class="kawaru-text-62 font-medium text-(--sxo-label-2)">{{
          $t('common.agent.connection.effort')
        }}</label>
        <select
          id="sxo-effort"
          v-model="effort"
          class="kawaru-text-62 h-9 w-full rounded-lg border border-input bg-background px-2"
        >
          <option
            v-for="level in EFFORTS"
            :key="level"
            :value="level"
            :disabled="info?.efforts && !info.efforts.includes(level)"
          >
            {{ effortLabels[level] }} · {{ level }}
          </option>
        </select>
        <p class="kawaru-text-56 text-(--sxo-label-3)">
          {{ $t('common.agent.connection.effortHint') }}
        </p>
      </div>
      <p v-if="loadError || effective.error" role="alert" class="kawaru-text-62 text-error">
        {{ loadError || effective.error }}
      </p>
    </fieldset>
    <div class="space-y-1.5">
      <label for="sxo-instructions" class="kawaru-text-62 font-medium text-(--sxo-label-2)">{{
        $t('common.agent.connection.instructions')
      }}</label>
      <input
        id="sxo-instructions"
        type="file"
        accept=".md,.txt,text/plain,text/markdown"
        class="kawaru-text-62 block w-full"
        :disabled="busy"
        @change="importInstructions"
      />
      <div v-if="instructionName" class="flex items-center justify-between gap-2">
        <span class="kawaru-text-56 truncate">{{ instructionName }}</span>
        <Button type="button" variant="ghost" size="xs" :disabled="busy" @click="removeInstructions">{{
          $t('common.action.clear')
        }}</Button>
      </div>
    </div>
    <p v-if="error" role="alert" class="kawaru-text-62 text-error">{{ error }}</p>
  </section>
</template>
