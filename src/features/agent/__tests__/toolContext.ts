/** 测试夹具：只装系统提示词、工具运行时和被测插件，测试结束时自动卸载 */

import { onTestFinished } from 'vitest'
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { buildPageState, captureTurnPage } from '../bridge/analysisContext'
import { SystemPrompt } from '../plugins/system-prompt'
import { ToolRuntime } from '../plugins/tools'

export async function toolContext(...plugins: Plugin[]): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  for (const plugin of [SystemPrompt, ToolRuntime, ...plugins] as Plugin[]) await ctx.plugin(plugin)
  return ctx
}

/** 此刻的页面快照，和提交问题时拍的一样 */
export const turnPage = () => captureTurnPage(buildPageState().selectedIon)

export function runTool(
  ctx: Context,
  name: string,
  args: unknown = {},
  options: Partial<Parameters<ToolRuntime['execute']>[0]> = {},
) {
  return ctx.tools.execute({
    callId: `${name}-1`,
    name,
    arguments: args,
    signal: new AbortController().signal,
    turnPage: turnPage(),
    ...options,
  })
}

/** 最小的 PNG：签名加上 IHDR 里的宽高 */
export function pngBytes(width: number, height: number) {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}
