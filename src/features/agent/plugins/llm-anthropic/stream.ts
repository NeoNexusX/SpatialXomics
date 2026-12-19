import { APIError } from '@anthropic-ai/sdk'
import type {
  RawMessageStreamEvent,
  RawContentBlockStartEvent,
  MessageDeltaUsage,
  Usage,
} from '@anthropic-ai/sdk/resources/messages'
import {
  LlmCode,
  LlmError,
  parseToolArguments,
  type AssistantPart,
  type FinishReason,
  type StreamChunk,
  type TextCitation,
  type TokenUsage,
  type WebSource,
} from '../llm'
import { isRecord, replayState, type ReplayBlock } from './replay'

interface OpenBlock {
  index: number
  part: AssistantPart
  initialInput?: unknown
  /** 服务端调用的开始块，结束时补上完整入参作为原样回传的内容 */
  serverStart?: Record<string, unknown>
}

type Raw = Record<string, unknown>

function malformed(message: string): never {
  throw new LlmError(message, LlmCode.MALFORMED_RESPONSE)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function fallbackInput(initialInput: unknown): string {
  return typeof initialInput === 'string' ? initialInput : JSON.stringify(initialInput ?? {})
}

function tokenCount(value: number | null | undefined, fallback?: number): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback
}

function finishReason(reason: string | undefined, count: number): FinishReason {
  switch (reason) {
    case 'tool_use':
      return { kind: 'tool-calls' }
    case 'refusal':
      return { kind: 'refusal' }
    case 'pause_turn':
      return { kind: 'pause' }
    case 'model_context_window_exceeded':
      if (!count)
        throw new LlmError(
          'the request filled the model context window',
          LlmCode.CONTEXT_WINDOW_EXCEEDED,
        )
      return { kind: 'max-tokens' }
    case 'max_tokens':
      return { kind: 'max-tokens' }
    default:
      if (!count) throw new LlmError('the model returned no content', LlmCode.EMPTY_RESPONSE)
      return { kind: 'stop' }
  }
}

function searchError(value: unknown): string | undefined {
  if (!isRecord(value) || value.type !== 'web_search_tool_result_error') return undefined
  return text(value.error_code) ?? 'unknown'
}

/**
 * 网页搜索结果。Anthropic 出错时 content 是单个错误对象，DeepSeek 把错误对象放在数组里；
 * 空数组是搜索成功但没有结果。
 */
function searchOutcome(content: unknown): { sources?: WebSource[]; errorCode?: string } {
  if (!Array.isArray(content)) return { errorCode: searchError(content) ?? 'invalid_result' }
  const errors = content.map(searchError)
  if (content.length && errors.every(Boolean)) return { errorCode: errors[0] }
  const sources = content.flatMap((item): WebSource[] => {
    if (!isRecord(item) || item.type !== 'web_search_result') return []
    const url = text(item.url)
    if (!url) return []
    const source: WebSource = { url, title: text(item.title) ?? url }
    const snippet = text(item.snippet)
    const siteName = text(item.site_name)
    const publishedAt = text(item.page_age)
    if (snippet) source.snippet = snippet
    if (siteName) source.siteName = siteName
    if (publishedAt) source.publishedAt = publishedAt
    return [source]
  })
  return { sources }
}

/** 结构化引用里给人看的部分；其余字段（encrypted_index 等）只在原样回传时用 */
function citationOf(value: unknown): TextCitation | undefined {
  if (!isRecord(value)) return undefined
  const url = text(value.url)
  if (!url) return undefined
  const citation: TextCitation = { url }
  const title = text(value.title)
  const citedText = text(value.cited_text)
  if (title) citation.title = title
  if (citedText) citation.citedText = citedText
  return citation
}

/** Stream indices can be sparse. Session replay metadata follows emitted block order. */
export class StreamTranslator {
  private readonly open = new Map<number, OpenBlock>()
  private readonly replay: ReplayBlock[] = []
  private readonly toolIds = new Set<string>()
  /** 这次响应里服务端调用的名字，给结果块命名 */
  private readonly serverCalls = new Map<string, string>()
  private started = false
  private stopped = false
  private stopReason?: string
  private usage?: TokenUsage

  constructor(private readonly model: string) {}

  private recordUsage(raw: Usage | MessageDeltaUsage | undefined) {
    if (!raw) return
    // message_delta carries cumulative totals. Some relays omit the input buckets.
    const inputTokens = tokenCount(raw.input_tokens, this.usage?.inputTokens) ?? 0
    const outputTokens = tokenCount(raw.output_tokens, this.usage?.outputTokens) ?? 0
    const cacheReadTokens = tokenCount(raw.cache_read_input_tokens, this.usage?.cacheReadTokens)
    const cacheWriteTokens = tokenCount(
      raw.cache_creation_input_tokens,
      this.usage?.cacheWriteTokens,
    )
    const reasoningTokens = tokenCount(
      raw.output_tokens_details?.thinking_tokens,
      this.usage?.reasoningTokens,
    )
    const webSearchRequests = tokenCount(
      raw.server_tool_use?.web_search_requests,
      this.usage?.webSearchRequests,
    )
    const promptTokens = inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
    this.usage = {
      inputTokens,
      outputTokens,
      promptTokens,
      totalTokens: promptTokens + outputTokens,
      ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
      ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
      ...(reasoningTokens ? { reasoningTokens } : {}),
      ...(webSearchRequests ? { webSearchRequests } : {}),
    }
  }

  /** 服务端工具的结果块一开始就是完整的：原样保存，立刻关闭 */
  private serverResult(block: Raw): StreamChunk[] {
    const callId = text(block.tool_use_id)
    if (!callId) malformed(`${String(block.type)} is missing tool_use_id`)
    const type = String(block.type)
    const name = this.serverCalls.get(callId) ?? type.replace(/_tool_result$/, '')
    const part: AssistantPart = {
      type: 'server-tool-result',
      callId,
      name,
      ...(type === 'web_search_tool_result' ? searchOutcome(block.content) : {}),
    }
    const index = this.replay.length
    this.replay.push({ type: part.type, raw: structuredClone(block) })
    return [
      { type: 'block-start', index, blockType: part.type },
      { type: 'block-end', index, block: part },
    ]
  }

  private start({
    index: wireIndex,
    content_block: block,
  }: RawContentBlockStartEvent): StreamChunk[] {
    if (
      !block?.type ||
      !Number.isSafeInteger(wireIndex) ||
      wireIndex < 0 ||
      this.open.has(wireIndex)
    )
      malformed('invalid content block start')
    const raw = block as unknown as Raw
    // 客户端工具的结果只出现在用户消息里，助手消息里的 *_tool_result 都是服务端工具的
    if (block.type.endsWith('_tool_result')) return this.serverResult(raw)
    const index = this.replay.length
    let part: AssistantPart
    let serverStart: Raw | undefined
    switch (block.type) {
      case 'thinking':
        part = { type: 'reasoning', text: block.thinking ?? '' }
        break
      case 'redacted_thinking':
        part = { type: 'reasoning', text: '' }
        break
      case 'text':
        part = { type: 'text', text: block.text ?? '' }
        break
      case 'tool_use': {
        const id = text(block.id)
        const name = text(block.name)
        if (!id || !name) malformed('tool_use is missing an id or name')
        if (this.toolIds.has(id)) malformed('duplicate tool_use id')
        this.toolIds.add(id)
        part = { type: 'tool-call', id, name, arguments: '' }
        break
      }
      case 'server_tool_use': {
        const id = text(raw.id)
        const name = text(raw.name)
        if (!id || !name) malformed('server_tool_use is missing an id or name')
        if (this.serverCalls.has(id)) malformed('duplicate server_tool_use id')
        this.serverCalls.set(id, name)
        part = { type: 'server-tool-call', id, name, input: '' }
        serverStart = structuredClone(raw)
        break
      }
      default:
        return []
    }
    const replay: ReplayBlock = { type: part.type }
    if (block.type === 'thinking') {
      const signature = text(block.signature)
      if (signature) replay.signature = signature
    }
    if (block.type === 'redacted_thinking') {
      if (typeof block.data !== 'string') malformed('redacted_thinking is missing data')
      replay.redactedData = block.data
    }
    if (block.type === 'text' && Array.isArray(block.citations) && block.citations.length) {
      replay.citations = structuredClone(block.citations)
      const citations = block.citations.flatMap((value) => citationOf(value) ?? [])
      if (citations.length && part.type === 'text') part.citations = citations
    }
    this.replay.push(replay)
    this.open.set(wireIndex, {
      index,
      part,
      initialInput:
        block.type === 'tool_use' || block.type === 'server_tool_use' ? block.input : undefined,
      serverStart,
    })
    const chunks: StreamChunk[] = [{ type: 'block-start', index, blockType: part.type }]
    if (part.type === 'tool-call')
      chunks.push({
        type: 'tool-call-delta',
        index,
        id: part.id,
        name: part.name,
        argumentsDelta: '',
      })
    else if (part.type === 'server-tool-call')
      chunks.push({
        type: 'server-tool-call-delta',
        index,
        id: part.id,
        name: part.name,
        inputDelta: '',
      })
    else if ((part.type === 'text' || part.type === 'reasoning') && part.text)
      chunks.push({
        type: part.type === 'text' ? 'text-delta' : 'reasoning-delta',
        index,
        text: part.text,
      })
    return chunks
  }

  translate(event: RawMessageStreamEvent | { type: 'error'; error: unknown }): StreamChunk[] {
    if (!event?.type) malformed('missing model event type')
    switch (event.type) {
      case 'error':
        // Data-only relays encode the error type in the JSON rather than the SSE name.
        throw new APIError(undefined, event, undefined, undefined)
      case 'message_start':
        if (!event.message || this.started) malformed('invalid message_start')
        this.started = true
        this.recordUsage(event.message.usage)
        break
      case 'content_block_start':
        return this.start(event)
      case 'content_block_delta': {
        const current = this.open.get(event.index)
        if (!current) break
        const { part, index } = current
        const { delta } = event
        if (!delta?.type) malformed('missing content block delta')
        if (delta.type === 'signature_delta' && part.type === 'reasoning') {
          if (typeof delta.signature !== 'string') malformed('invalid signature delta')
          const metadata = this.replay[index]!
          metadata.signature = (metadata.signature ?? '') + delta.signature
        } else if (
          delta.type === 'input_json_delta' &&
          (part.type === 'tool-call' || part.type === 'server-tool-call')
        ) {
          if (typeof delta.partial_json !== 'string') malformed('invalid tool input delta')
          if (part.type === 'tool-call') {
            part.arguments += delta.partial_json
            return [
              { type: 'tool-call-delta', index, id: part.id, argumentsDelta: delta.partial_json },
            ]
          }
          part.input += delta.partial_json
          return [
            {
              type: 'server-tool-call-delta',
              index,
              id: part.id,
              name: part.name,
              inputDelta: delta.partial_json,
            },
          ]
        } else if (delta.type === 'citations_delta' && part.type === 'text') {
          if (!isRecord(delta.citation)) break
          const metadata = this.replay[index]!
          ;(metadata.citations ??= []).push(structuredClone(delta.citation))
          const citation = citationOf(delta.citation)
          if (citation) (part.citations ??= []).push(citation)
        } else if (delta.type === 'text_delta' && part.type === 'text' && delta.text) {
          part.text += delta.text
          return [{ type: 'text-delta', index, text: delta.text }]
        } else if (delta.type === 'thinking_delta' && part.type === 'reasoning' && delta.thinking) {
          part.text += delta.thinking
          return [{ type: 'reasoning-delta', index, text: delta.thinking }]
        }
        break
      }
      case 'content_block_stop': {
        const current = this.open.get(event.index)
        if (!current) break
        const { index, part, initialInput, serverStart } = current
        this.open.delete(event.index)
        if (part.type === 'tool-call' && !part.arguments)
          part.arguments = fallbackInput(initialInput)
        if (part.type === 'server-tool-call') {
          if (!part.input) part.input = fallbackInput(initialInput)
          // 原样回传要求入参是对象；只替换开始块里的空入参，其余字段（caller 等）不动
          this.replay[index]!.raw = {
            ...serverStart,
            input: parseToolArguments(part.input) ?? {},
          }
        }
        return [{ type: 'block-end', index, block: part }]
      }
      case 'message_delta':
        this.stopReason = event.delta?.stop_reason ?? this.stopReason
        this.recordUsage(event.usage)
        break
      case 'message_stop':
        this.stopped = true
        break
    }
    return []
  }

  finish(): StreamChunk[] {
    if (!this.started && !this.replay.length && !this.stopped)
      malformed('the response is not a model event stream')
    if (!this.stopped || this.open.size)
      throw new LlmError('the stream ended before the model finished', LlmCode.STREAM_CLOSED)
    if (this.stopReason === 'tool_use' && !this.toolIds.size)
      malformed('the model stopped for a missing tool call')
    const reason = finishReason(this.stopReason, this.replay.length)
    const finish: StreamChunk = {
      type: 'finish',
      reason,
      replayState: replayState(this.model, this.replay),
    }
    return this.usage ? [{ type: 'usage', usage: this.usage }, finish] : [finish]
  }
}
