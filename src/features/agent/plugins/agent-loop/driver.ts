import type { Context } from '@deepseek-ai/cordis'
import type { AssistantMessage, ImageAttachment, PreparedLlmCall, ToolSchema } from '../llm'
import type { AnalysisBinding, RequestSnapshot, Session, SessionEventInput } from '../session'
import type {
  AgentDriver,
  AgentPhase,
  AttemptContext,
  RequestRecovery,
  StoredToolResult,
  ToolResultContext,
  TurnPlan,
} from '../agent'
import { newId } from '../session-persistence'
import { attachedImages, discardAttachments, planOffload, projectImages } from '../attachments'
import {
  BlockAssembler,
  describeFailure,
  hasDeliverableContent,
  LlmCode,
  LlmError,
  normalizeLlmFailure,
  parseToolArguments,
} from '../llm'
import type { LiveAttempt } from '../session-transcript'
import { t } from '@/i18n'

/** 端点连续暂停服务端工具循环（pause_turn）的续接上限，防止无限续接 */
const MAX_PAUSE_RESUMES = 10
/** 换掉图片也解决不了的失败，直接报错 */
const UNRECOVERABLE = new Set<string>([
  LlmCode.AUTH,
  LlmCode.INVALID_CREDENTIAL,
  LlmCode.QUOTA,
  LlmCode.RATE_LIMIT,
])

/**
 * 循环驱动器：一个任务负责一轮的全部过程，包括取消后的收尾。
 * 只管轮次、步骤、尝试和工具调度，其余策略都由监听 agent/* 事件的插件决定。
 */
export class LoopDriver implements AgentDriver {
  phase: AgentPhase = 'idle'
  error: string | null = null
  live?: LiveAttempt
  private controller?: AbortController
  private activity: Promise<void> = Promise.resolve()

  constructor(
    readonly session: Session,
    private ctx: Context,
    private notify: () => void,
  ) {}

  send(plan: TurnPlan): Promise<boolean> {
    if (this.phase !== 'idle') return Promise.resolve(false)
    this.phase = 'preparing'
    this.error = null
    this.controller = new AbortController()
    const signal = this.controller.signal
    let acknowledge!: (accepted: boolean) => void
    const accepted = new Promise<boolean>((resolve) => {
      acknowledge = resolve
    })
    this.activity = this.run(plan, signal, acknowledge).finally(() => {
      acknowledge(false)
      this.live = undefined
      this.controller = undefined
      this.phase = this.session.hasUnstoredBatch ? 'storage-error' : 'idle'
      this.notify()
    })
    this.notify()
    return accepted
  }

  stop(): void {
    if (!this.controller) return
    this.phase = 'stopping'
    this.controller.abort()
    this.notify()
  }

  async whenIdle(): Promise<void> {
    await this.activity
  }

  storageRecovered(): void {
    this.phase = 'idle'
    this.error = null
    this.notify()
  }

  private status(phase: AgentPhase): void {
    this.phase = phase
    this.notify()
  }

  private guard(
    binding: AnalysisBinding,
    toolName?: string,
    selection?: AnalysisBinding['selection'],
  ): void {
    this.ctx.bail('agent/guard', binding, toolName, selection)
  }

  /** 顺序要固定：工具列表是请求前缀的一部分，变了端点的提示词缓存就失效了 */
  private toolSchemas(): ToolSchema[] {
    return this.ctx.tools.schemas().sort((a, b) => a.name.localeCompare(b.name))
  }

  private async run(
    plan: TurnPlan,
    signal: AbortSignal,
    acknowledge: (accepted: boolean) => void,
  ): Promise<void> {
    const turnId = newId()
    let opened = false
    let ended = false
    try {
      this.guard(plan.binding)
      const firstCall = await this.ctx.llm.prepareCall(signal, { connection: plan.connection })
      const { connection } = firstCall
      const tools = this.toolSchemas()
      const allowedTools = tools.map((schema) => schema.name)
      signal.throwIfAborted()
      const baseSurface = plan.baseSurface ?? this.session.nodes
      const start: SessionEventInput[] = []
      if (plan.retryOf) start.push({ type: 'surface/reset', nodes: baseSurface })
      start.push(
        {
          type: 'turn/start',
          turnId,
          user: plan.user,
          binding: plan.binding,
          baseSurface,
          retryOf: plan.retryOf,
        },
        { type: 'message', turnId, message: plan.user },
      )
      start.push(...this.ctx.waterfall('agent/pre-turn', { plan, turnId }, () => []))
      await this.session.commit(start)
      opened = true
      acknowledge(true)
      let call = firstCall
      let pauses = 0
      // 之前的请求成功过，出错多半在本轮新加的图上。每轮只换一次
      let imagesRecovered = false
      // 模型不再调用工具时结束。用户可以随时停止。
      for (let step = 1; ; step++) {
        signal.throwIfAborted()
        this.guard(plan.binding)
        await this.session.commit([{ type: 'step/start', turnId, step }])
        while (true) {
          signal.throwIfAborted()
          const attemptId = newId()
          const prepare = () => this.recordRequest(plan.system, tools, call, attemptId, turnId)
          let prepared = await prepare()
          const attempt: AttemptContext = {
            session: this.session,
            turnId,
            step,
            attemptId,
            system: prepared.request.system,
            tools,
            call,
            signal,
            setPhase: (phase) => this.status(phase),
            notify: () => this.notify(),
            recordRequest: async () => {
              prepared = await prepare()
              attempt.system = prepared.request.system
            },
          }
          await this.ctx.serial('agent/pre-request', attempt)
          const { request } = prepared
          const { messages, missing } = await this.ctx.attachments.hydrate(
            this.session.storage,
            prepared.messages,
            prepared.slots,
          )
          signal.throwIfAborted()
          if (missing.length) {
            // 读不到的图片按元信息发，不让这一轮和之后的请求都失败
            await this.session.commit([
              { type: 'image/offload', targets: missing, reason: 'missing' },
            ])
            continue
          }
          await this.session.commit([{ type: 'attempt/start', turnId, step, attemptId, request }])
          this.live = { turnId, attemptId, parts: [] }
          this.status('generating')
          const assembler = new BlockAssembler()
          try {
            for await (const chunk of call.stream(
              { system: attempt.system, tools, messages },
              signal,
            )) {
              if (signal.aborted) break
              assembler.push(chunk)
              this.live = { turnId, attemptId, parts: assembler.blocks() }
              this.notify()
            }
          } catch (error) {
            if (!signal.aborted)
              assembler.push({
                type: 'finish',
                reason: { kind: 'error', failure: normalizeLlmFailure(error) },
              })
          }
          const finish = assembler.finish
          if (signal.aborted) {
            const parts = assembler.interruptedBlocks()
            const settlement: SessionEventInput[] = [
              {
                type: 'attempt/end',
                turnId,
                attemptId,
                status: 'interrupted',
                usage: assembler.usage,
              },
            ]
            if (hasDeliverableContent(parts))
              settlement.push({
                type: 'message',
                turnId,
                message: {
                  role: 'assistant',
                  parts,
                  source: {
                    endpoint: connection.endpoint,
                    baseUrl: connection.baseUrl,
                    model: connection.model,
                  },
                },
              })
            this.live = undefined
            await this.session.commit(settlement)
            signal.throwIfAborted()
          }
          if (finish.kind === 'error' || finish.kind === 'aborted') {
            this.live = undefined
            await this.session.commit([
              {
                type: 'attempt/end',
                turnId,
                attemptId,
                status: 'failed',
                usage: assembler.usage,
                failure: finish.failure,
              },
            ])
            const recovery: RequestRecovery = await this.ctx.waterfall(
              'agent/request-error',
              {
                ...attempt,
                failure: finish.failure,
                retryPolicy: call.retryPolicy,
                showRetry: (retry, maxRetries) => {
                  this.live = { turnId, attemptId, parts: [], retrying: { retry, maxRetries } }
                  this.notify()
                },
              },
              async (): Promise<RequestRecovery> => {
                if (imagesRecovered || UNRECOVERABLE.has(finish.failure.code)) return undefined
                const turnNodes = this.session.nodes.filter((seq) => {
                  const event = this.session.events[seq]!
                  return 'turnId' in event && event.turnId === turnId
                })
                const targets = attachedImages(this.session, turnNodes)
                if (!targets.length) return undefined
                imagesRecovered = true
                await this.session.commit([{ type: 'image/offload', targets, reason: 'error' }])
                return { kind: 'retry' }
              },
            )
            if (recovery?.kind !== 'retry')
              throw new Error(describeFailure(finish.failure, connection))
            call = firstCall.again()
            continue
          }
          const message: AssistantMessage = {
            role: 'assistant',
            parts: assembler.blocks(),
            source: {
              endpoint: connection.endpoint,
              baseUrl: connection.baseUrl,
              model: connection.model,
              replayState: assembler.replayState,
            },
          }
          const settlement: SessionEventInput[] = [
            {
              type: 'attempt/end',
              turnId,
              attemptId,
              status: 'committed',
              usage: assembler.usage,
            },
          ]
          if (hasDeliverableContent(message.parts))
            settlement.push({ type: 'message', turnId, message })
          this.live = undefined
          const committed = await this.session.commit(settlement)
          if (finish.kind === 'refusal') throw new Error(t('common.agent.errors.refused'))
          if (finish.kind === 'max-tokens') throw new Error(t('common.agent.errors.outputLimit'))
          if (!hasDeliverableContent(message.parts))
            throw new Error(t('common.agent.emptyResponse'))
          const agentEvent = committed.find((event) => event.type === 'message')!
          const calls = message.parts.flatMap((part, index) =>
            part.type === 'tool-call' ? [{ ...part, callKey: `${agentEvent.seq}:${index}` }] : [],
          )
          if (!calls.length && finish.kind === 'pause') {
            // 端点暂停了服务端工具循环。这段回复已原样写进历史，再请求一次端点就会接着做；
            // 不能补用户消息，否则这一轮在端点看来已经结束
            if (++pauses > MAX_PAUSE_RESUMES)
              throw new Error(t('common.agent.errors.pausedTooOften', { count: MAX_PAUSE_RESUMES }))
            await this.session.commit([{ type: 'step/end', turnId, step }])
            call = firstCall.again()
            break
          }
          if (!calls.length) {
            await this.session.commit([
              { type: 'step/end', turnId, step },
              { type: 'turn/end', turnId, reason: 'completed' },
            ])
            ended = true
            return
          }
          pauses = 0
          this.status('executing-tools')
          for (const tool of calls) {
            signal.throwIfAborted()
            this.guard(plan.binding, tool.name, plan.turnPage?.selection)
            const input = parseToolArguments(tool.arguments)
            await this.session.commit([
              {
                type: 'tool/start',
                turnId,
                callKey: tool.callKey,
                callId: tool.id,
                name: tool.name,
                input: input ?? null,
              },
            ])
            const result = await this.ctx.tools.execute({
              turnPage: plan.turnPage,
              callId: tool.id,
              name: tool.name,
              arguments: input,
              signal,
              allowedTools,
              session: this.session,
            })
            signal.throwIfAborted()
            this.guard(plan.binding)
            await this.commitToolResult(turnId, tool, result, signal)
          }
          await this.session.commit([{ type: 'step/end', turnId, step }])
          call = firstCall.again()
          break
        }
      }
    } catch (error) {
      this.error = signal.aborted
        ? null
        : error instanceof LlmError
          ? describeFailure(error.failure, plan.connection ?? this.ctx.connection.current())
          : error instanceof Error
            ? error.message
            : String(error)
      if (opened && !ended && !this.session.hasUnstoredBatch) {
        const closers = this.session.toolClosers(turnId)
        const openStep = [...this.session.events]
          .reverse()
          .find((event) => event.type === 'step/start' && event.turnId === turnId)
        const stepEnded =
          openStep?.type === 'step/start' &&
          this.session.events.some(
            (event) =>
              event.type === 'step/end' && event.turnId === turnId && event.step === openStep.step,
          )
        if (openStep?.type === 'step/start' && !stepEnded)
          closers.push({ type: 'step/end', turnId, step: openStep.step })
        closers.push({
          type: 'turn/end',
          turnId,
          reason: signal.aborted ? 'interrupted' : 'failed',
          error: this.error ?? undefined,
        })
        try {
          await this.session.commit(closers)
        } catch (saveError) {
          this.error = String(saveError)
        }
      }
      acknowledge(false)
    }
  }

  /** Only newly created artifacts belong to this commit. Recalled images keep their original ids. */
  private async commitToolResult(
    turnId: string,
    tool: { callKey: string; id: string; name: string },
    result: ToolResultContext['result'],
    signal: AbortSignal,
  ) {
    const { session } = this
    let created: ImageAttachment[] = []
    const save = async (): Promise<StoredToolResult> => {
      if (result.isError) return { content: result.content, isError: true }
      try {
        if (result.images?.length)
          created = await this.ctx.attachments.saveTools(session.storage, result.images, signal)
        const attachments = [...(result.recalled ?? []), ...created]
        return {
          content: result.content,
          attachments: attachments.length ? attachments : undefined,
        }
      } catch (error) {
        signal.throwIfAborted()
        return { content: `Tool image storage failed: ${String(error)}`, isError: true }
      }
    }
    let stored: StoredToolResult | undefined
    try {
      stored = await this.ctx.waterfall('agent/tool-result', { session, signal, result }, save)
      signal.throwIfAborted()
      await session.commit([
        {
          type: 'message',
          turnId,
          callKey: tool.callKey,
          archiveId: stored.archiveId,
          message: {
            role: 'tool',
            toolCallId: tool.id,
            name: tool.name,
            content: stored.content,
            isError: stored.isError ?? result.isError,
            attachments: stored.attachments,
          },
        },
      ])
    } catch (error) {
      if (!session.hasUnstoredBatch) {
        await discardAttachments(session.storage, created)
        if (stored?.archiveId)
          await session.storage.deleteArtifact(stored.archiveId).catch(() => {})
      }
      throw error
    }
  }

  /** 超过每次请求的图片上限时，先把最早的一批图记成卸载，再按新的历史重新拼 */
  private async recordRequest(
    system: string,
    tools: ToolSchema[],
    call: PreparedLlmCall,
    attemptId: string,
    turnId?: string,
  ) {
    const nodes = this.session.nodes
    let projected = projectImages(this.session, nodes, { pixels: true })
    const targets = planOffload(projected.images)
    if (targets.length) {
      await this.session.commit([{ type: 'image/offload', targets, reason: 'limit' }])
      projected = projectImages(this.session, nodes, { pixels: true })
    }
    const { messages, imageContext, slots } = projected
    const request = {
      system,
      tools,
      nodes,
      route: {
        endpoint: call.connection.endpoint,
        baseUrl: call.connection.baseUrl,
        model: call.connection.model,
      },
      maxTokens: call.maxTokens,
      contextWindow: call.contextWindow,
      effort: call.effort,
      imageMode: imageContext.images.length ? 'image' : 'placeholder',
      imageContext,
      purpose: 'conversation',
    } satisfies RequestSnapshot
    await this.session.commit([{ type: 'request/context', turnId, attemptId, request }])
    return { request, messages, slots }
  }

  async compact(system: string, binding: AnalysisBinding): Promise<void> {
    if (this.phase !== 'idle') return
    this.error = null
    this.controller = new AbortController()
    const signal = this.controller.signal
    this.status('compacting')
    this.activity = (async () => {
      try {
        this.guard(binding)
        const call = await this.ctx.llm.prepareCall(signal)
        const tools = this.toolSchemas()
        const changed = await this.ctx.get('compaction')?.compact({
          session: this.session,
          system,
          tools,
          call,
          signal,
          setPhase: (phase) => this.status(phase),
          notify: () => this.notify(),
        })
        // Manual compaction has no subsequent attempt to refresh the meter.
        if (changed) await this.recordRequest(system, tools, call, newId())
        else this.error = t('common.agent.compactionNoProgress')
      } catch (error) {
        this.error = signal.aborted
          ? null
          : error instanceof LlmError
            ? describeFailure(error.failure, this.ctx.connection.current())
            : error instanceof Error
              ? error.message
              : String(error)
      } finally {
        this.controller = undefined
        this.phase = this.session.hasUnstoredBatch ? 'storage-error' : 'idle'
        this.notify()
      }
    })()
    await this.activity
  }
}
