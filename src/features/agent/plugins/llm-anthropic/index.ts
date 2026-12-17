import type { Context } from '@deepseek-ai/cordis'
import { getConfig } from '@/shared/config/runtimeConfig'
import {
  errorChain,
  resolveRetryPolicy,
  type ResolvedRetryPolicy,
  type RetryPolicyConfig,
} from '../llm'
import { AnthropicAdapter } from './adapter'

export { AnthropicAdapter, type AnthropicAdapterOptions } from './adapter'
export { toModelMessages } from './messages'

/**
 * 部署配置里的重试策略。配置写错时警告并用默认值：一项调优参数不该让助手用不了。
 * @param raw config.json 的 llm.retryPolicy，人工编辑，内容不可信
 */
export function retryPolicyFromConfig(raw: unknown): ResolvedRetryPolicy {
  const path = 'config.json llm.retryPolicy'
  try {
    return resolveRetryPolicy(raw as RetryPolicyConfig | undefined, path)
  } catch (error) {
    console.warn(`[agent] ignoring invalid retry policy: ${errorChain(error)}`)
    return resolveRetryPolicy(undefined, path)
  }
}

function configuredRetryPolicy(): unknown {
  try {
    return getConfig().llm?.retryPolicy
  } catch {
    // 配置没加载（插件被单独加载）时用默认值
    return undefined
  }
}

export const name = 'llm-anthropic'
export const inject = ['llm']

/** 把 Anthropic Messages 协议注册进 ctx.llm */
export function apply(ctx: Context) {
  ctx.effect(() =>
    ctx.llm.registerAdapter(
      new AnthropicAdapter({ retryPolicy: retryPolicyFromConfig(configuredRetryPolicy()) }),
    ),
  )
}
