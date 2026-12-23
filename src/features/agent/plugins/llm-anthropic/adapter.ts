import { sleep } from '@/shared/utils/sleep'
import type { ResolvedConnection, ResolvedEndpoint } from '../connection'
import { endpointKey } from '../connection'
import {
  DEFAULT_EFFORT,
  readModelPreferences,
  LlmCode,
  LlmError,
  ModelListingCache,
  parseModelListing,
  nextRetryDelayMs,
  resolveRetryPolicy,
  type ModelListingCacheOptions,
  type ReasoningEffort,
  type ResolvedRetryPolicy,
  type RetryPolicyConfig,
  type StreamChunk,
  type DiscoveredModel,
  type GenerateOptions,
  type LlmAdapter,
  type LlmFailure,
  type LlmResolvedModelInfo,
  type VisionProbeResult,
} from '../llm'
import { createClient } from './client'
import { classifyFailure, classifyProbeFailure } from './errors'
import { messageRequest } from './messages'
import { StreamTranslator } from './stream'

/** 模型流多久没有任何事件算超时。SDK 按底层字节计时，SSE 心跳也算活动。 */
const LLM_STREAM_IDLE_TIMEOUT_MS = 600_000

/** 多模态探测用的小图：64×64 的纯绿 PNG。问它是什么颜色，答对才算真的看到了图 */
const PROBE_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAATUlEQVR42u3PQQkAAAgEsItoWANeBN/CYAWW7PwmICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHApKcZA8Z+mQqwAAAAASUVORK5CYII='
const PROBE_QUESTION = 'What color is this image? Reply with one word.'
const PROBE_ANSWER = /\bgreen\b|绿/i
const PROBE_TIMEOUT_MS = 45_000
/** 思考也计入输出上限，给小了可能只有思考没有回答 */
const PROBE_MAX_TOKENS = 512
/** 并发探测容易撞上限流和网关抖动。断网不重试：可能只是页面正在离开 */
const PROBE_RETRY: RetryPolicyConfig = {
  maxRetries: 2,
  retryableCodes: [LlmCode.RATE_LIMIT, LlmCode.SERVER],
  backoff: { initialDelayMs: 2_000, maxDelayMs: 10_000 },
}

export interface AnthropicAdapterOptions {
  /** 聊天请求的重试策略，由循环执行 */
  retryPolicy?: ResolvedRetryPolicy
  /** 探测的重试预算 */
  probeRetry?: RetryPolicyConfig
  /** 流多久没有新内容算超时 */
  idleTimeoutMs?: number
  /** 模型列表缓存的时间参数 */
  listing?: ModelListingCacheOptions
}

export class AnthropicAdapter implements LlmAdapter {
  readonly endpoint = 'anthropic' as const
  /** 已经警告过的回放元数据问题，同一个问题只警告一次 */
  private degradedReplays = new Set<string>()
  private readonly configuredRetryPolicy: ResolvedRetryPolicy | undefined
  private readonly probeRetry: ResolvedRetryPolicy
  private readonly idleTimeoutMs: number
  private readonly listings: ModelListingCache

  constructor(options: AnthropicAdapterOptions = {}) {
    this.configuredRetryPolicy = options.retryPolicy
    this.probeRetry = resolveRetryPolicy(options.probeRetry ?? PROBE_RETRY, 'probe retry')
    this.idleTimeoutMs = options.idleTimeoutMs ?? LLM_STREAM_IDLE_TIMEOUT_MS
    this.listings = new ModelListingCache(options.listing)
  }

  retryPolicy(): ResolvedRetryPolicy | undefined {
    return this.configuredRetryPolicy
  }

  private warnDegradedReplay(connection: ResolvedConnection, reason: string): void {
    const key = `${connection.baseUrl}|${connection.model}|${reason}`
    if (this.degradedReplays.has(key)) return
    this.degradedReplays.add(key)
    console.warn(
      `[agent] unusable replay state for model "${connection.model}", sending content only (${reason})`,
    )
  }

  async *stream(
    options: GenerateOptions,
    connection: ResolvedConnection,
    signal: AbortSignal,
  ): AsyncIterable<StreamChunk> {
    const translator = new StreamTranslator(connection.model)
    try {
      signal.throwIfAborted()
      const client = createClient(connection, this.idleTimeoutMs)
      const request = messageRequest(options, connection, (reason) =>
        this.warnDegradedReplay(connection, reason),
      )
      const stream = await client.messages.create(request, { signal })
      for await (const event of stream) {
        signal.throwIfAborted()
        yield* translator.translate(event)
        if (event.type === 'message_stop') break
      }
      signal.throwIfAborted()
      yield* translator.finish()
    } catch (error) {
      if (signal.aborted) {
        yield {
          type: 'finish',
          reason: {
            kind: 'aborted',
            failure: new LlmError('the request was cancelled', LlmCode.ABORTED).failure,
          },
        }
        return
      }
      yield { type: 'finish', reason: { kind: 'error', failure: classifyFailure(error) } }
    }
  }

  /**
   * 这个模型已知的事实，来自端点自己的模型列表。没列出来或者列表拿不到时什么都不知道，
   * 不当成纯文本：能不能看图由探测决定（见 ctx.models）。
   */
  async resolveModel(
    connection: ResolvedConnection,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const listing = await this.listings.view(
      endpointKey(connection),
      (deadline) => this.requestListing(connection, deadline),
      signal,
    )
    const entry = listing?.find((model) => model.id === connection.model)
    return {
      endpoint: this.endpoint,
      id: connection.model,
      ...(entry?.inputModalities ? { inputModalities: entry.inputModalities } : {}),
      ...(entry?.contextWindow ? { context: { contextWindow: entry.contextWindow } } : {}),
      ...(entry?.maxTokens ? { maxOutputTokens: entry.maxTokens } : {}),
      ...(entry?.efforts ? { efforts: entry.efforts } : {}),
    }
  }

  async listModels(endpoint: ResolvedEndpoint, signal?: AbortSignal): Promise<DiscoveredModel[]> {
    const models = await this.requestListing(endpoint, signal)
    this.listings.store(endpointKey(endpoint), models)
    return models
  }

  private async requestListing(
    endpoint: ResolvedEndpoint,
    signal?: AbortSignal,
  ): Promise<DiscoveredModel[]> {
    try {
      // Some gateways expose a keyed models object instead of an Anthropic page.
      const client = createClient(endpoint, this.idleTimeoutMs)
      const response = await client.models.list({ limit: 1000 }, { signal }).asResponse()
      return parseModelListing(await response.json())
    } catch (error) {
      signal?.throwIfAborted()
      const failure = classifyFailure(error)
      throw new LlmError(failure.message, failure.code, failure)
    }
  }

  /** 走和聊天相同的流式路径：非流式响应的校验更严，能聊天的模型可能过不了 */
  async probeVision(
    connection: ResolvedConnection,
    signal?: AbortSignal,
  ): Promise<VisionProbeResult> {
    if (signal?.aborted) return 'unavailable'
    const timeout = new AbortController()
    const abort = () => timeout.abort()
    const timer = setTimeout(abort, PROBE_TIMEOUT_MS)
    signal?.addEventListener('abort', abort, { once: true })
    const effort = readModelPreferences(connection, connection.model).effort ?? DEFAULT_EFFORT
    try {
      for (let retry = 1; ; retry++) {
        const outcome = await this.probeOnce(connection, effort, timeout.signal)
        if (typeof outcome === 'string') return outcome
        const delay = nextRetryDelayMs(this.probeRetry, retry, outcome)
        if (delay !== undefined) await sleep(delay, timeout.signal).catch(() => {})
        if (delay === undefined || timeout.signal.aborted) {
          const result = classifyProbeFailure(outcome)
          if (result === 'unavailable' && outcome.code === LlmCode.INVALID_REQUEST)
            throw new LlmError(outcome.message, outcome.code, outcome)
          return result
        }
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }

  private async probeOnce(
    connection: ResolvedConnection,
    effort: ReasoningEffort,
    signal: AbortSignal,
  ): Promise<VisionProbeResult | LlmFailure> {
    const options: GenerateOptions = {
      messages: [{ role: 'user', content: PROBE_QUESTION, images: [PROBE_IMAGE] }],
      maxTokens: PROBE_MAX_TOKENS,
      effort,
    }
    let answer = ''
    let reasoning = ''
    for await (const chunk of this.stream(options, connection, signal)) {
      if (chunk.type === 'text-delta') answer += chunk.text
      else if (chunk.type === 'reasoning-delta') reasoning += chunk.text
      else if (chunk.type === 'finish') {
        if (chunk.reason.kind === 'error') return chunk.reason.failure
        if (chunk.reason.kind === 'aborted' || chunk.reason.kind === 'refusal') return 'unavailable'
      }
    }
    // 有最终回答时不能把思考过程中列举过的候选颜色当成答案。
    return PROBE_ANSWER.test(answer.trim() || reasoning) ? 'vision' : 'no-vision'
  }
}
