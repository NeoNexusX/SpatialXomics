import { inputBudgetOf } from '../llm'
import type { AssistantPart, ChatMessage, ImageAttachment, ToolSchema } from '../llm'

export interface ContextPressure {
  inputTokens: number
  contextWindow: number
  outputReserve: number
  inputBudget: number
  ratio: number
  estimated: boolean
}

/** CJK and punctuation are denser than Latin text. All structural content is priced. */
export function estimateText(text: string): number {
  let dense = 0
  let latin = 0
  for (const char of text) {
    if (char.codePointAt(0)! > 0x2ff) dense++
    else latin++
  }
  return dense + Math.ceil(latin / 3)
}

/**
 * 每条搜索结果进上下文的 token。端点按页面正文计费，正文只以密文回传，长度看不出来；
 * DeepSeek 实测一次 10 条结果的搜索约 6k token
 */
const SEARCH_RESULT_TOKENS = 600

function estimatePart(part: AssistantPart): number {
  switch (part.type) {
    case 'tool-call':
      return estimateText(`${part.name}\n${part.arguments}`)
    case 'server-tool-call':
      return estimateText(`${part.name}\n${part.input}`)
    case 'server-tool-result':
      return (part.sources ?? []).reduce(
        (total, source) =>
          total + SEARCH_RESULT_TOKENS + estimateText(`${source.title}\n${source.url}`),
        estimateText(part.errorCode ?? ''),
      )
    default:
      return estimateText(part.text)
  }
}

/** 单张图的视觉 token 上限。服务商会先缩小大图，估算不超过它 */
const MAX_IMAGE_TOKENS = 1568

/** 每 28×28 像素一个视觉 token，尺寸未知时按上限算 */
export function estimateImage(ref?: ImageAttachment): number {
  if (!ref?.width || !ref.height) return MAX_IMAGE_TOKENS
  return Math.min(MAX_IMAGE_TOKENS, Math.ceil(ref.width / 28) * Math.ceil(ref.height / 28))
}

export function estimateMessage(message: ChatMessage, includeImages = true): number {
  if (message.role === 'assistant')
    return 8 + message.parts.reduce((total, part) => total + estimatePart(part) + 4, 0)
  const images = !includeImages
    ? 0
    : message.attachments?.length
      ? message.attachments.reduce((sum, ref) => sum + estimateImage(ref), 0)
      : (message.images?.length ?? 0) * estimateImage()
  return 8 + estimateText(message.content) + estimateText(message.imageNote ?? '') + images
}

/** 系统提示词、工具 schema 和协议开销：消息之外每次请求都要付的部分 */
export function estimateOverhead(system: string, tools: readonly unknown[]): number {
  return estimateText(system) + estimateText(JSON.stringify(tools)) + 16
}

/** 一次请求的输入估算 */
export function estimateRequest(
  system: string,
  tools: ToolSchema[],
  messages: ChatMessage[],
): number {
  return (
    estimateOverhead(system, tools) +
    messages.reduce((sum, message) => sum + estimateMessage(message), 0)
  )
}

export function measureContext(
  system: string,
  tools: ToolSchema[],
  messages: ChatMessage[],
  contextWindow: number,
  outputReserve: number,
): ContextPressure {
  const inputTokens = estimateRequest(system, tools, messages)
  const inputBudget = inputBudgetOf(contextWindow, outputReserve)
  if (inputBudget <= 0)
    throw new Error(
      'Output reservation leaves no input context. Increase this model limit in settings.',
    )
  return {
    inputTokens,
    contextWindow,
    outputReserve,
    inputBudget,
    ratio: inputTokens / inputBudget,
    estimated: true,
  }
}
