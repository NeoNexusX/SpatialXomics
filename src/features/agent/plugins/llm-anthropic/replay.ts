import type { AssistantMessage, AssistantPart, ReplayEnvelope } from '../llm'
import type {
  ThinkingBlockParam,
  RedactedThinkingBlockParam,
} from '@anthropic-ai/sdk/resources/messages'

/** 回放元数据的类型和版本；对不上的元数据不使用，只回传内容 */
const REPLAY_KIND = 'anthropic-messages'
const REPLAY_VERSION = 1

/** 一个内容块的回放元数据 */
export interface ReplayBlock {
  type: AssistantPart['type']
  signature?: string
  redactedData?: string
  /** 服务端工具块的原样内容（含 encrypted_content 等密文），只回传给生成它的端点和模型 */
  raw?: Record<string, unknown>
  /** 正文块的原样引用（含 encrypted_index），回传规则同 raw */
  citations?: unknown[]
}

const SERVER_PARTS: readonly AssistantPart['type'][] = ['server-tool-call', 'server-tool-result']

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRawBlock(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.type === 'string'
}

/**
 * 读取一条历史消息的回放元数据。元数据不可用时只放弃元数据，内容照常回传。
 * 签名绑定生成它的模型，换了模型不能再用。
 * @returns 与内容块按位置对应的元数据；来自别的模型、别的协议或已损坏时为 undefined
 */
export function readReplay(
  message: AssistantMessage,
  model: string | undefined,
  onDegrade: ((reason: string) => void) | undefined,
  baseUrl?: string,
): ReplayBlock[] | undefined {
  const source = message.source
  const envelope = source?.replayState
  if (!source || !envelope || (source.baseUrl && baseUrl && source.baseUrl !== baseUrl))
    return undefined
  // 换模型是正常情况，不触发回放元数据损坏告警
  if (model !== undefined && source.model !== model) return undefined
  const fail = (reason: string) => {
    onDegrade?.(reason)
    return undefined
  }
  const response = envelope.response as {
    kind?: unknown
    version?: unknown
    model?: unknown
  } | null
  if (response?.kind !== REPLAY_KIND || response.version !== REPLAY_VERSION) {
    return fail('unsupported kind or version')
  }
  if (response.model !== source.model) return fail('model does not match the message source')
  const blocks = envelope.blocks
  if (!Array.isArray(blocks) || blocks.length !== message.parts.length) {
    return fail('block count mismatch')
  }
  for (const [index, value] of blocks.entries()) {
    const block = value as ReplayBlock | null
    if (block?.type !== message.parts[index]!.type) return fail('block type mismatch')
    if (
      block.type !== 'reasoning' &&
      (block.signature !== undefined || block.redactedData !== undefined)
    ) {
      return fail('metadata on a block that cannot carry it')
    }
    if (block.signature !== undefined && typeof block.signature !== 'string') {
      return fail('invalid signature')
    }
    if (block.redactedData !== undefined && typeof block.redactedData !== 'string') {
      return fail('invalid redacted data')
    }
    if (block.raw !== undefined && (!SERVER_PARTS.includes(block.type) || !isRawBlock(block.raw))) {
      return fail('invalid server tool block')
    }
    if (
      block.citations !== undefined &&
      (block.type !== 'text' || !Array.isArray(block.citations))
    ) {
      return fail('invalid citations')
    }
  }
  return model === undefined || response.model === model ? (blocks as ReplayBlock[]) : undefined
}

export function replayState(model: string, blocks: ReplayBlock[]): ReplayEnvelope {
  return { response: { kind: REPLAY_KIND, version: REPLAY_VERSION, model }, blocks }
}

export function thinkingBlock(
  thinking: string,
  replay?: ReplayBlock,
):
  | (Omit<ThinkingBlockParam, 'signature'> & { signature?: string })
  | RedactedThinkingBlockParam
  | undefined {
  if (replay?.redactedData != null) return { type: 'redacted_thinking', data: replay.redactedData }
  if (!thinking && replay?.signature === undefined) return undefined
  return {
    type: 'thinking',
    thinking,
    ...(replay?.signature !== undefined ? { signature: replay.signature } : {}),
  }
}
