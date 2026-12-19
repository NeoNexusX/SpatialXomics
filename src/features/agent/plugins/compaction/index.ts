/**
 * ctx.compaction 服务：什么时候压缩。怎么压缩见 region.ts。
 *
 * 占用超过阈值时在请求前压缩，端点确认超窗时压缩后重试，用户也可以手动触发。
 * 压缩同时卸载本轮之前的全部图片。请求参数被拒绝时报告原始错误。
 * 其他压缩失败保留历史，能不能放下由端点判断。
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { AttemptContext } from '../agent'
import { attachedImages } from '../attachments'
import { describeFailure, LlmCode, LlmError } from '../llm'
import type { Session } from '../session'
import { headroomTokens, resolvePolicy } from './policy'
import { compactRegion, selectRegion } from './region'

declare module '@deepseek-ai/cordis' {
  interface Context {
    compaction: Compaction
  }
}

/** 压缩后占用仍超过阈值时，最多再压缩几次 */
const COMPACTION_RETRIES = 1

export type CompactionRequest = Pick<
  AttemptContext,
  'session' | 'system' | 'tools' | 'call' | 'signal' | 'setPhase' | 'notify'
>

/** 一轮内的压缩状态 */
interface TurnState {
  turnId?: string
  /** 摘要失败过的区间，这一轮不再为它重复付费 */
  failedRegion?: string
  /** 超窗恢复每轮一次：当前轮次不动，恢复过之后更早的内容已经压完了 */
  overflowRecovered: boolean
}

export class Compaction extends Service {
  static inject = ['tokenMeter']

  private states = new WeakMap<Session, TurnState>()

  constructor(ctx: Context) {
    super(ctx, 'compaction')
    ctx.on('agent/pre-request', async (attempt) => {
      const { thresholdTokens, retainTokens } = resolvePolicy(
        attempt.call.contextWindow,
        attempt.call.maxTokens,
      )
      for (let round = 0; round <= COMPACTION_RETRIES; round++) {
        const pressure = this.ctx.tokenMeter.pressure(attempt.session)
        if (!pressure || pressure.inputTokens < thresholdTokens) break
        if (!(await this.compactFor(attempt, retainTokens, attempt.turnId))) break
        // 卸载的图片还算在旧的请求快照里，重新拼一次再看占用
        await attempt.recordRequest()
      }
    })
    // 排在最前面：超窗要先压缩，压缩不动才交给重试策略
    ctx.on(
      'agent/request-error',
      async (failed, next) => {
        if (failed.failure.code !== LlmCode.CONTEXT_WINDOW_EXCEEDED) return next()
        const state = this.stateOf(failed.session, failed.turnId)
        if (state.overflowRecovered) return next()
        state.overflowRecovered = true
        return (await this.compactFor(failed, 0, failed.turnId)) ? { kind: 'retry' } : next()
      },
      true,
    )
  }

  /** 手动压缩，不看阈值，只留最后一段完整内容。返回上下文是否变小了 */
  compact(request: CompactionRequest): Promise<boolean> {
    this.states.delete(request.session)
    return this.compactFor(request, 0, undefined)
  }

  private stateOf(session: Session, turnId: string | undefined): TurnState {
    let state = this.states.get(session)
    if (!state || state.turnId !== turnId) {
      state = { turnId, overflowRecovered: false }
      this.states.set(session, state)
    }
    return state
  }

  /** 压缩最早的一段，再卸载本轮之前的全部图片。两者有一个改变了历史就返回 true */
  private async compactFor(
    request: CompactionRequest,
    retainTokens: number,
    protectedTurn: string | undefined,
  ): Promise<boolean> {
    const { session, system, tools, call, signal } = request
    const { connection, contextWindow } = call
    const count = selectRegion({
      session,
      system,
      tools,
      contextWindow,
      retainTokens,
      protectedTurn,
    })
    let compacted = false
    const state = this.stateOf(session, protectedTurn)
    const region = JSON.stringify(session.nodes.slice(0, count))
    if (count > 0 && state.failedRegion !== region) {
      request.setPhase('compacting')
      try {
        await compactRegion({
          session,
          system,
          tools,
          count,
          signal,
          call: call.again(headroomTokens(contextWindow)),
        })
        compacted = true
      } catch (error) {
        if (signal.aborted || session.hasUnstoredBatch) throw error
        if (error instanceof LlmError && error.code === LlmCode.INVALID_REQUEST)
          throw new Error(describeFailure(error.failure, connection))
        state.failedRegion = region
        request.notify()
      }
    }
    return (await offloadEarlierImages(session, protectedTurn)) || compacted
  }
}

/** 卸载本轮之前还附带着的图片。没有受保护的轮次（手动压缩）时卸载全部 */
async function offloadEarlierImages(
  session: Session,
  protectedTurn: string | undefined,
): Promise<boolean> {
  const nodes = session.nodes
  const cut =
    protectedTurn === undefined
      ? -1
      : nodes.findIndex((seq) => {
          const event = session.events[seq]!
          return 'turnId' in event && event.turnId === protectedTurn
        })
  const targets = attachedImages(session, cut < 0 ? nodes : nodes.slice(0, cut))
  if (!targets.length) return false
  await session.commit([{ type: 'image/offload', targets, reason: 'compaction' }])
  return true
}

export * from './policy'
export * from './region'
export * from './summarizer'
