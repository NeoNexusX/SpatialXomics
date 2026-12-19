import { buffer } from 'node:stream/consumers'
import { Writable } from 'node:stream'
import type { Connect, Plugin } from 'vite'

/** Vite 的挂载路径已被剥掉。保留用户配置的版本和前缀，目标只能提供 origin。 */
function relay(fixedOrigin?: string): Connect.NextHandleFunction {
  return async (req, res, next) => {
    if (!req.url || req.url === '/') return next()
    const origin = fixedOrigin ?? req.headers['x-llm-target']
    let target: URL
    try {
      if (typeof origin !== 'string') throw new Error()
      target = new URL(req.url, origin)
      if (target.origin !== origin || !['http:', 'https:'].includes(target.protocol))
        throw new Error()
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Invalid model endpoint origin' } }))
      return
    }

    // 本站 Cookie、Referer 等浏览器请求头不能转发给外部模型服务。
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (
        typeof value === 'string' &&
        /^(?:accept$|authorization$|content-type$|anthropic-|x-stainless-)/.test(key)
      )
        headers.set(key, value)
    }

    const controller = new AbortController()
    res.once('close', () => {
      if (!res.writableFinished) controller.abort()
    })
    try {
      const upstream = await fetch(target, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await buffer(req),
        signal: controller.signal,
        redirect: 'error',
      })
      // fetch 已解压响应。仅保留协议和诊断头，不复制长度、编码或 Set-Cookie。
      res.setHeader('cache-control', 'no-store')
      upstream.headers.forEach((value, key) => {
        if (
          /^(?:content-type$|request-id$|x-request-id$|x-deepseek-request-id$|retry-after(?:-ms)?$|anthropic-)/.test(
            key,
          )
        )
          res.setHeader(key, value)
      })
      res.writeHead(upstream.status)
      res.flushHeaders()
      if (upstream.body) await upstream.body.pipeTo(Writable.toWeb(res))
      else res.end()
    } catch {
      controller.abort()
      if (res.destroyed) return
      if (res.headersSent) return res.destroy()
      res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { type: 'relay_error', message: 'Model relay failed' } }))
    }
  }
}

function deploymentOrigin(raw?: string): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    return new URL(withScheme).origin
  } catch {
    return undefined
  }
}

/** 同一个流式转发实现，部署端点固定目标，用户自填端点由请求头指定。 */
export function llmRelayPlugin(deploymentUrl?: string): Plugin {
  const origin = deploymentOrigin(deploymentUrl)
  return {
    name: 'llm-relay',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/llm-relay', relay())
      if (origin) server.middlewares.use('/llm-proxy', relay(origin))
    },
  }
}
