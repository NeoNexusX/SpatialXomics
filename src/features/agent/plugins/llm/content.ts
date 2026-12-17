/** 内容块的通用处理，不依赖具体协议 */

import type { AssistantPart } from './types'

/**
 * 解析工具入参。不是合法的 JSON 对象时返回 undefined，原始文本仍然留在内容块里。
 * 空文本等于没有参数：有些端点对无参工具不发任何入参增量。
 */
export function parseToolArguments(raw: string): Record<string, unknown> | undefined {
  if (raw.trim() === '') return {}
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** 有正文、工具调用或服务端工具的内容。只有思考的回复写进历史没有意义 */
export function hasDeliverableContent(parts: readonly AssistantPart[]): boolean {
  return parts.some(
    (part) =>
      part.type === 'tool-call' ||
      part.type === 'server-tool-call' ||
      part.type === 'server-tool-result' ||
      (part.type === 'text' && part.text.trim() !== ''),
  )
}

/**
 * 服务端搜索调用的查询词；入参不是合法 JSON 或没有查询词时为空字符串。
 * Anthropic、DeepSeek、Kimi 用 query，GLM 用 search_query
 */
export function serverToolQuery(input: string): string {
  const args = parseToolArguments(input)
  const query = args?.query ?? args?.search_query
  return typeof query === 'string' ? query : ''
}

/**
 * 服务端工具结果的可读文本。原始块不能回传时（换了模型或端点，密文只有原端点能解）
 * 用它保留查询词、标题、链接、日期和摘要。
 */
export function describeServerToolResult(
  part: Extract<AssistantPart, { type: 'server-tool-result' }>,
  query = '',
): string {
  const head = query ? `${part.name} ${JSON.stringify(query)}` : part.name
  if (part.errorCode) return `[${head} failed: ${part.errorCode}]`
  const sources = part.sources ?? []
  if (!sources.length) return `[${head}: no results]`
  const lines = sources.map((source, index) => {
    const meta = [source.siteName, source.publishedAt].filter(Boolean).join(', ')
    const snippet = source.snippet?.replace(/\s+/g, ' ').trim()
    return (
      `${index + 1}. [${source.title || source.url}](${source.url})` +
      (meta ? ` (${meta})` : '') +
      (snippet ? `\n   ${snippet}` : '')
    )
  })
  return `[${head} results]\n${lines.join('\n')}`
}
