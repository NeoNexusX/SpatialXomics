<script setup lang="ts">
/**
 * 助手的一个回合：思考、工具调用和正文按实际发生的顺序排列。
 * 连续的思考和工具调用归成一组步骤，正文不加气泡。
 */
import { computed, defineAsyncComponent, h, provide } from 'vue'
import { RotateCcwIcon, ZapIcon } from '@lucide/vue'
import type { UiChatItem, UiPart } from '../../plugins/session-transcript'
import type { QuestionRecord, QuestionRecords } from '../../plugins/user-questions'
import { totalInputTokens, type TextCitation } from '../../plugins/llm'
import { operationError } from '../ai-elements/operationError'
import CopyButton from '../ai-elements/CopyButton.vue'
import IconButton from '../ai-elements/IconButton.vue'
import InlineCitation from '../ai-elements/InlineCitation.vue'
import QuestionStep from '../ai-elements/QuestionStep.vue'
import ReasoningStep from '../ai-elements/ReasoningStep.vue'
import SearchStep from '../ai-elements/SearchStep.vue'
import IonViewStep from '../ai-elements/IonViewStep.vue'
import ToolStep from '../ai-elements/ToolStep.vue'
import WorkingStep from '../ai-elements/WorkingStep.vue'
import { Message, MessageContent, MessageFooter } from '../ui/message'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import UsageDetails from '../ai-elements/UsageDetails.vue'
import { countText, rateText } from '../ai-elements/usageFormat'
import { Trace } from '../ui/trace'
import QuestionReply from './QuestionReply.vue'
import { whenAgentReady } from '../../bootstrap'
import {
  FIGURE_RESOLVER,
  provideTurnFigures,
  turnFigureHandle,
} from '../ai-elements/figureResolver'
import { resolveFigureIndex, type SessionFigure } from '../../plugins/session/figures'

// An empty chat or settings screen does not need the Markdown parser.
const AgentMarkdown = defineAsyncComponent(async () => {
  try {
    return (await import('../ai-elements/AgentMarkdown.vue')).default
  } catch {
    // A tab left open across a deployment can lose its old chunk. Keep the answer readable.
    return ({ text }: { text: string }) => h('div', { class: 'whitespace-pre-wrap' }, text)
  }
})

type StepPart = Exclude<UiPart, { type: 'text' }>
interface CitationChip {
  href: string
  title: string
  excerpt?: string
}
type Block =
  | { kind: 'steps'; parts: StepPart[] }
  | { kind: 'text'; text: string; citations: CitationChip[] }
  | { kind: 'question'; record: QuestionRecord }

/** 端点给正文附的引用，按链接去重；只放行 http(s) */
function citationChips(citations: TextCitation[] = []): CitationChip[] {
  const seen = new Set<string>()
  return citations.flatMap((citation) => {
    let href: string
    try {
      const url = new URL(citation.url)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return []
      href = url.href
    } catch {
      return []
    }
    if (seen.has(href)) return []
    seen.add(href)
    return [{ href, title: citation.title || href, excerpt: citation.citedText }]
  })
}

const props = defineProps<{
  message: UiChatItem
  canRetry: boolean
  questions?: QuestionRecords
  figures?: SessionFigure[]
}>()
const emit = defineEmits<{ retry: [] }>()

// 工具结果、图片目录和界面共用同一份 fig-N 顺序。
provideTurnFigures((handle, alt) =>
  turnFigureHandle(handle, alt, props.figures ?? [], props.message.id),
)
provide(FIGURE_RESOLVER, async (handle: string) => {
  const index = resolveFigureIndex(handle, props.figures ?? [])
  const ref = index === undefined ? undefined : props.figures?.[index]
  if (!ref) return undefined
  try {
    const { agent } = await whenAgentReady()
    const { cleanId, width, height } = ref
    return {
      src: await agent.imageUrl(ref.id),
      aspect: width && height ? width / height : undefined,
      overview: ref.overview,
      loadClean: cleanId ? () => agent.imageUrl(cleanId) : undefined,
    }
  } catch {
    return undefined
  }
})

/** 提问步骤对应的记录；参数不合法的调用没有记录，仍按普通工具显示 */
const recordOf = (part: StepPart) => (part.type === 'tool' ? props.questions?.[part.id] : undefined)

const blocks = computed<Block[]>(() => {
  const result: Block[] = []
  for (const part of props.message.parts ?? []) {
    // Exports are candidates for the answer. Only Markdown references publish them.
    if (part.type === 'tool' && part.name === 'operate_ion_view' && part.state === 'done') continue
    if (part.type === 'text') {
      result.push({ kind: 'text', text: part.text, citations: citationChips(part.citations) })
      continue
    }
    // 回答过的提问自成一块，把前后的步骤分开
    const record = recordOf(part)
    if (record?.state === 'answered') {
      result.push({ kind: 'question', record })
      continue
    }
    const last = result[result.length - 1]
    if (last?.kind === 'steps') last.parts.push(part)
    else result.push({ kind: 'steps', parts: [part] })
  }
  return result
})

/** 模型正在处理但界面上还没有东西在动：刚发出请求，或工具跑完等下一步 */
const waiting = computed(() => {
  if (!props.message.pending) return false
  const last = props.message.parts?.[props.message.parts.length - 1]
  if (!last) return true
  return (last.type === 'tool' || last.type === 'search') && last.state !== 'running'
})

const compactCount = (count: number) =>
  count >= 1000 ? `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(count)

/** 这个回合用掉的 token：输入 / 输出 */
const usage = computed(() => {
  const { usage: total } = props.message
  if (!total?.reports) return null
  const input = totalInputTokens(total)
  return {
    text: `${compactCount(input)} / ${compactCount(total.outputTokens)}`,
    input: input.toLocaleString(),
    cached: countText(total.cacheReadTokens),
    rate: rateText(total),
    output: total.outputTokens.toLocaleString(),
  }
})
</script>

<template>
  <Message>
    <MessageContent class="gap-2">
      <template v-for="(block, index) in blocks" :key="index">
        <Trace v-if="block.kind === 'steps'" class="gap-0.5">
          <template v-for="(part, partIndex) in block.parts" :key="partIndex">
            <ReasoningStep
              v-if="part.type === 'reasoning'"
              :text="part.text"
              :active="part.active"
            />
            <QuestionStep v-else-if="recordOf(part)" :record="recordOf(part)!" />
            <SearchStep v-else-if="part.type === 'search'" :part="part" />
            <IonViewStep v-else-if="part.name === 'operate_ion_view'" :part="part" />
            <ToolStep v-else :part="part" />
          </template>
        </Trace>
        <QuestionReply v-else-if="block.kind === 'question'" :record="block.record" />
        <template v-else>
          <AgentMarkdown
            :text="block.text"
            :streaming="message.pending && index === blocks.length - 1"
          />
          <p v-if="block.citations.length" class="m-0 flex flex-wrap items-center gap-y-1">
            <InlineCitation
              v-for="chip in block.citations"
              :key="chip.href"
              :href="chip.href"
              :description="chip.excerpt"
              >{{ chip.title }}</InlineCitation
            >
          </p>
        </template>
      </template>

      <WorkingStep v-if="waiting" :retrying="message.retrying" />

      <p v-if="message.interrupted" class="kawaru-text-62 text-(--sxo-label-3)">
        {{ $t('common.agent.stopped') }}
      </p>

      <div v-if="message.error" class="kawaru-text-68 flex items-start gap-2">
        <span class="mt-[0.45em] size-2 shrink-0 rounded-full bg-error"></span>
        <p
          :role="canRetry ? 'alert' : undefined"
          class="min-w-0 wrap-anywhere text-(--sxo-label-2)"
        >
          {{ operationError(message.error) }}
        </p>
      </div>

      <MessageFooter
        v-if="!message.pending && (message.content || canRetry)"
        :data-always="usage ? true : undefined"
        class="-ml-1 gap-0.5 px-0 data-[always=true]:opacity-100 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 has-data-[always=true]:opacity-100"
      >
        <CopyButton v-if="message.content" :text="message.content" />
        <IconButton
          v-if="canRetry"
          size="icon-xs"
          :data-always="!!message.error"
          :label="$t('common.action.retry')"
          @click="emit('retry')"
        >
          <RotateCcwIcon />
        </IconButton>
        <Popover v-if="usage && message.usage">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="ml-1 inline-flex flex-wrap items-center gap-x-2 rounded px-1 py-0.5 tabular-nums hover:bg-muted focus-visible:ring-1"
              :title="
                $t('common.agent.usage', {
                  input: usage.input,
                  cached: usage.cached,
                  output: usage.output,
                })
              "
              :aria-label="$t('common.agent.context.turnDetails', { rate: usage.rate })"
            >
              {{ usage.text }}
              <span class="inline-flex items-center gap-0.5">
                <ZapIcon class="size-3" aria-hidden="true" />{{ usage.rate }}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            class="agent-scope z-[10001] max-h-[var(--reka-popover-content-available-height)] w-72 max-w-[92vw] overflow-y-auto"
            :aria-label="$t('common.agent.context.turnTokens')"
          >
            <UsageDetails :usage="message.usage" turn />
          </PopoverContent>
        </Popover>
      </MessageFooter>
    </MessageContent>
  </Message>
</template>
