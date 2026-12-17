import type {
  ContentBlockParam,
  ImageBlockParam,
  MessageCreateParamsStreaming,
  TextBlockParam,
  TextCitationParam,
  ToolResultBlockParam,
  ToolUnion,
  WebSearchTool20250305,
} from '@anthropic-ai/sdk/resources/messages'
import type { ResolvedConnection } from '../connection'
import {
  automaticOutputTokens,
  DEFAULT_EFFORT,
  describeServerToolResult,
  parseToolArguments,
  serverToolQuery,
  type AssistantMessage,
  type ChatMessage,
  type GenerateOptions,
  type ToolMessage,
  type ToolSchema,
} from '../llm'
import { readReplay, thinkingBlock, type ReplayBlock } from './replay'

/** 回传的服务端块和引用来自端点自己的响应，按原样发回，SDK 的参数类型描述不全 */
type MessageBlock =
  | ContentBlockParam
  | NonNullable<ReturnType<typeof thinkingBlock>>
  | Record<string, unknown>

interface BlockMessage {
  role: 'user' | 'assistant'
  content: MessageBlock[]
}

interface ReplayTarget {
  baseUrl?: string
  model: string
  onDegrade?: (reason: string) => void
}

/**
 * 服务端块怎么回传。调用和结果必须成对原样发回：端点按 id 配对，单发一边会被拒绝；
 * 原样块只能发给生成它的端点和模型，其余情况把结果写成文字。
 */
interface ServerReplayPlan {
  /** 原样发回的调用 id */
  rawCalls: Set<string>
  /** 调用 id → 查询词，结果转成文字时用 */
  queries: Map<string, string>
}

function imageBlock(url: string): ImageBlockParam {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([\s\S]+)$/.exec(url)
  if (!match) throw new Error('Invalid image data URL')
  const media_type = match[1] as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  return { type: 'image', source: { type: 'base64', media_type, data: match[2]! } }
}

function content(text: string, images: string[] = []): (ImageBlockParam | TextBlockParam)[] {
  const blocks: (ImageBlockParam | TextBlockParam)[] = []
  if (text) blocks.push({ type: 'text', text })
  return [...blocks, ...images.map(imageBlock)]
}

function toolResult(message: ToolMessage): ToolResultBlockParam {
  const text = message.content + (message.imageNote ?? '')
  return {
    type: 'tool_result',
    tool_use_id: message.toolCallId,
    content: !message.isError && message.images?.length ? content(text, message.images) : text,
    ...(message.isError ? { is_error: true } : {}),
  }
}

/** 服务端工具按协议声明：web_search 的 name 由协议固定，description 和 schema 由端点提供 */
function toolParam(tool: ToolSchema): ToolUnion {
  if (tool.server?.kind === 'web-search') {
    const search: WebSearchTool20250305 = {
      type: 'web_search_20250305',
      name: tool.name as WebSearchTool20250305['name'],
      max_uses: tool.server.maxUses,
    }
    return search
  }
  return { name: tool.name, description: tool.description, input_schema: { ...tool.parameters } }
}

function planServerReplay(
  messages: ChatMessage[],
  replays: (ReplayBlock[] | undefined)[],
): ServerReplayPlan {
  const rawCalls = new Set<string>()
  const rawResults = new Set<string>()
  const answered = new Set<string>()
  const queries = new Map<string, string>()
  /** 回合还开着：最后一条用户消息之后的所有助手消息都属于当前未结束回合（含多步工具与连续 pause_turn） */
  const open = new Set<string>()
  let lastUser = messages.length - 1
  while (lastUser >= 0 && messages[lastUser]!.role !== 'user') lastUser--
  messages.forEach((message, position) => {
    if (message.role !== 'assistant') return
    const pending = position > lastUser
    message.parts.forEach((part, index) => {
      const raw = replays[position]?.[index]?.raw !== undefined
      if (part.type === 'server-tool-call') {
        queries.set(part.id, serverToolQuery(part.input))
        if (raw) rawCalls.add(part.id)
        if (pending) open.add(part.id)
      } else if (part.type === 'server-tool-result') {
        answered.add(part.callId)
        if (raw) rawResults.add(part.callId)
      }
    })
  })
  for (const id of rawCalls) {
    const keep = rawResults.has(id) || (!answered.has(id) && open.has(id))
    if (!keep) rawCalls.delete(id)
  }
  return { rawCalls, queries }
}

function assistantContent(
  message: AssistantMessage,
  replay: ReplayBlock[] | undefined,
  plan: ServerReplayPlan,
): MessageBlock[] {
  const blocks: MessageBlock[] = []
  for (const [index, part] of message.parts.entries()) {
    const meta = replay?.[index]
    switch (part.type) {
      case 'text':
        if (part.text)
          blocks.push(
            meta?.citations?.length
              ? { type: 'text', text: part.text, citations: meta.citations as TextCitationParam[] }
              : { type: 'text', text: part.text },
          )
        break
      case 'reasoning': {
        const block = thinkingBlock(part.text, meta)
        if (block) blocks.push(block)
        break
      }
      case 'tool-call':
        blocks.push({
          type: 'tool_use',
          id: part.id,
          name: part.name,
          input: parseToolArguments(part.arguments) ?? {},
        })
        break
      case 'server-tool-call':
        // 不能原样发回的调用不发：查询词写进它的结果文字里
        if (meta?.raw && plan.rawCalls.has(part.id)) blocks.push(meta.raw)
        break
      case 'server-tool-result':
        if (meta?.raw && plan.rawCalls.has(part.callId)) blocks.push(meta.raw)
        else
          blocks.push({
            type: 'text',
            text: describeServerToolResult(part, plan.queries.get(part.callId)),
          })
        break
    }
  }
  return blocks
}

/* 合并相邻同角色消息：并行工具结果、pause_turn 续接、空助手块跳过后都能保持 user/assistant 交替。 */
export function toModelMessages(messages: ChatMessage[], target?: ReplayTarget): BlockMessage[] {
  const replays = messages.map((message) =>
    message.role === 'assistant'
      ? readReplay(message, target?.model, target?.onDegrade, target?.baseUrl)
      : undefined,
  )
  const plan = planServerReplay(messages, replays)
  const result: BlockMessage[] = []
  const append = (role: 'user' | 'assistant', blocks: MessageBlock[]) => {
    if (!blocks.length) return
    const previous = result[result.length - 1]
    if (previous?.role === role) previous.content.push(...blocks)
    else result.push({ role, content: [...blocks] })
  }
  for (const [position, message] of messages.entries()) {
    if (message.role === 'tool') append('user', [toolResult(message)])
    else if (message.role === 'user')
      append('user', content(message.content + (message.imageNote ?? ''), message.images))
    else append('assistant', assistantContent(message, replays[position], plan))
  }
  return result
}

export function messageRequest(
  options: GenerateOptions,
  connection: ResolvedConnection,
  onDegrade: (reason: string) => void,
): MessageCreateParamsStreaming {
  const effort = options.effort ?? DEFAULT_EFFORT
  const { model, baseUrl } = connection
  return {
    model,
    stream: true,
    max_tokens: options.maxTokens ?? automaticOutputTokens(effort),
    system: options.system ? [{ type: 'text', text: options.system }] : undefined,
    // DeepSeek and some relays return unsigned thinking. Keep it unsigned on
    // the wire even though the SDK's Anthropic-only type requires a signature.
    messages: toModelMessages(options.messages, {
      model,
      baseUrl,
      onDegrade,
    }) as MessageCreateParamsStreaming['messages'],
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort },
    tools: options.tools?.length ? options.tools.map(toolParam) : undefined,
    ...(model.toLowerCase().includes('claude')
      ? { cache_control: { type: 'ephemeral' as const } }
      : {}),
  }
}
