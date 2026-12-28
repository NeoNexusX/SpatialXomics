import type { Context } from '@deepseek-ai/cordis'
import { createGlobalState } from '@vueuse/core'
import { whenAgentReady } from '../bootstrap'

/** 返回的函数首次调用时接上助手的服务，再调用不会重复。启动失败由 useAgent 报告 */
export function agentBinding(attach: (ctx: Context) => void): () => void {
  return createGlobalState(() => {
    void whenAgentReady().then(attach, () => {})
  })
}
