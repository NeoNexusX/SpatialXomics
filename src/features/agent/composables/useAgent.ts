/** Vue bridge. Durable state comes exclusively from the active session projection. */
import { computed, shallowRef } from 'vue'
import { createGlobalState } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import type { AgentSnapshot, UploadImage } from '../plugins/agent'
import { whenAgentReady } from '../bootstrap'
import { buildDatasetOverview } from '../bridge/analysisContext'

/** UI transcript page size. The durable log retains all turns. */
const MAX_UI_MESSAGES = 100

const snapshot = shallowRef<AgentSnapshot>({
  sessionId: '',
  phase: 'restoring',
  mode: 'temporary',
  messages: [],
  error: null,
})
const visibleCount = shallowRef(MAX_UI_MESSAGES)
const hasContext = shallowRef(false)
const skillNames = shallowRef<string[]>([])

const bind = createGlobalState(() => {
  whenAgentReady()
    .then(async (ctx) => {
      ctx.agent.subscribe((next) => {
        if (next.sessionId !== snapshot.value.sessionId) visibleCount.value = MAX_UI_MESSAGES
        snapshot.value = next
      })
      // 快捷按钮暂只露出注释审查：msi-analysis 没认真调过。技能本身保留，模型仍可自行加载；
      // 要恢复按钮把名字加回这个列表即可（文案与提示词都还在）。
      skillNames.value = ['annotation-review'].filter((name) =>
        ctx.skills.catalog().some((skill) => skill.name === name),
      )
      await ctx.agent.ready()
    })
    .catch((error) => {
      snapshot.value = { ...snapshot.value, phase: 'storage-error', error: String(error) }
    })
})

export function useAgent() {
  bind()
  const { t } = useI18n()
  const streaming = computed(
    () => !['idle', 'storage-error', 'disposed'].includes(snapshot.value.phase),
  )
  const messages = computed(() => {
    const items = snapshot.value.messages.slice(-visibleCount.value).map((item) =>
      item.compacted
        ? {
            ...item,
            content: item.error
              ? t('common.agent.compactionFailed', { reason: item.error })
              : t('common.agent.compacted'),
          }
        : item,
    )
    if (snapshot.value.phase !== 'compacting' || items.length === 0) return items
    // 和压缩完成后的分界线在同一个位置：进行中的回复之前，没有回复时在末尾
    const active = items.findIndex((item) => item.pending)
    items.splice(active < 0 ? items.length : active, 0, {
      id: 'compacting',
      role: 'assistant',
      content: t('common.agent.compacting'),
      compacted: true,
      pending: true,
    })
    return items
  })
  const skillLabels = computed<Record<string, string>>(() => ({
    'annotation-review': t('common.agent.skillBtns.annotationReview'),
    'msi-analysis': t('common.agent.skillBtns.msiAnalysis'),
  }))
  const skillButtons = computed(() =>
    skillNames.value.map((name) => ({
      name,
      text:
        name === 'annotation-review'
          ? t('common.agent.skillPrompts.annotationReview')
          : t('common.agent.skillPrompts.msiAnalysis'),
    })),
  )

  function refreshContext(): void {
    hasContext.value = !!buildDatasetOverview()
  }

  async function send(text: string, images?: UploadImage[]): Promise<boolean> {
    refreshContext()
    const ctx = await whenAgentReady()
    return ctx.agent.send(text, images)
  }

  async function stop(): Promise<void> {
    ;(await whenAgentReady()).agent.stop()
  }
  async function retry(): Promise<void> {
    await (await whenAgentReady()).agent.regenerate()
  }
  async function compact(): Promise<void> {
    await (await whenAgentReady()).agent.compact()
  }
  async function retrySave(): Promise<void> {
    await (await whenAgentReady()).agent.retrySave()
  }
  async function setInstructions(name: string, text: string): Promise<void> {
    await (await whenAgentReady()).agent.setInstructions(name, text)
  }
  function loadEarlier(): void {
    visibleCount.value += 50
  }

  return {
    messages,
    figures: computed(() => snapshot.value.figures ?? []),
    streaming,
    hasContext,
    skillButtons,
    skillLabels,
    sessionId: computed(() => snapshot.value.sessionId),
    error: computed(() => snapshot.value.error),
    mode: computed(() => snapshot.value.mode),
    phase: computed(() => snapshot.value.phase),
    pressure: computed(() => snapshot.value.pressure),
    tokenUsage: computed(() => snapshot.value.tokenUsage),
    questions: computed(() => snapshot.value.questions),
    instructionName: computed(() => snapshot.value.instructions?.name ?? ''),
    earlierAvailable: computed(() => snapshot.value.messages.length > visibleCount.value),
    send,
    stop,
    retry,
    compact,
    retrySave,
    setInstructions,
    loadEarlier,
    refreshContext,
  }
}
