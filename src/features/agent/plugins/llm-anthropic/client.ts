import Anthropic from '@anthropic-ai/sdk'
import { devRelayFetch, type ResolvedEndpoint } from '../connection'
import { assertUsableApiKey } from '../llm'

/**
 * Some Messages relays send only data: lines. The SDK ignores frames without
 * an event name. Supply one for these frames only, keeping SSE comments and
 * multi-line data intact. TextDecoderStream handles split UTF-8 characters.
 */
function normalizeEvents(response: Response): Response {
  if (!response.ok || !response.body) return response
  let pending = ''
  let named = false
  const lines = new TransformStream<string, string>({
    transform(chunk, controller) {
      pending += chunk
      const end = pending.lastIndexOf('\n')
      if (end < 0) return
      const complete = pending.slice(0, end + 1)
      pending = pending.slice(end + 1)
      controller.enqueue(
        complete.replace(/^([^\n]*)\n/gm, (_, line: string) => {
          if (!line.trim()) named = false
          if (line.startsWith('event:')) named = true
          if (!named && line.startsWith('data:')) {
            named = true
            if (line.slice(5).trim() === '[DONE]') return ': done\n'
            return 'event: message\n' + line + '\n'
          }
          return line + '\n'
        }),
      )
    },
    flush(controller) {
      if (pending) controller.enqueue(pending)
    },
  })
  const body = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(lines)
    .pipeThrough(new TextEncoderStream())
  return new Response(body, { status: response.status, headers: response.headers })
}

export function createClient(endpoint: ResolvedEndpoint, idleTimeoutMs: number) {
  const apiKey = assertUsableApiKey(
    endpoint.apiKey,
    endpoint.source === 'user' ? 'the connection settings' : 'the deployment settings',
  )
  // Saved routes already include the API version. Keep them unchanged for
  // session identity. Only adapt the SDK's built-in /v1 prefix on the wire.
  const parsed = new URL(endpoint.baseUrl)
  const route = parsed.href.replace(/\/+$/, '')
  const baseURL = route.replace(/\/v\d+[a-z0-9]*$/i, '')
  const official = parsed.hostname === 'api.anthropic.com'
  const send = devRelayFetch(endpoint) ?? fetch
  return new Anthropic({
    apiKey,
    baseURL,
    dangerouslyAllowBrowser: true,
    maxRetries: 0,
    timeout: idleTimeoutMs,
    streamIdleTimeout: idleTimeoutMs,
    logLevel: 'off',
    fetch: async (input, init) => {
      const url = String(input).replace(baseURL + '/v1/', () => route + '/')
      if (official) return send(url, init)
      // Third-party CORS policies may allow only the Messages protocol headers.
      const headers = new Headers(init?.headers)
      for (const key of [...headers.keys()]) {
        if (key.startsWith('x-stainless-') || key === 'user-agent') headers.delete(key)
      }
      const response = await send(url, { ...init, headers })
      return init?.method === 'POST' ? normalizeEvents(response) : response
    },
  })
}
