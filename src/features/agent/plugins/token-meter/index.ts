/** ctx.tokenMeter 服务：从会话日志折叠用量和上下文占用，界面、压缩和统计读同一份结果 */

import { Context, Service } from '@deepseek-ai/cordis'
import {
  recordUsage,
  type UsageSummary,
  inputBudgetOf,
  totalInputTokens,
  type TokenUsage,
} from '../llm'
import type { RequestSnapshot, Session } from '../session'
import type { SessionProjectionDefinition } from '../session-projection'
import { estimateMessage, estimateOverhead, type ContextPressure } from './estimate'

declare module '@deepseek-ai/cordis' {
  interface Context {
    tokenMeter: TokenMeter
  }
}

interface TokenUsageState {
  attempts: Map<string, TokenUsage | undefined>
  total?: UsageSummary
}

/** Cumulative provider-reported usage. One attempt is replaced by its own id, retries add. */
export const tokenUsageProjection: SessionProjectionDefinition<
  TokenUsageState,
  UsageSummary | undefined
> = {
  key: 'tokenUsage',
  init: () => ({ attempts: new Map() }),
  apply: (state, event) => {
    if (event.type !== 'attempt/end' && event.type !== 'compaction/end') return state
    const key = event.type === 'attempt/end' ? event.attemptId : `compaction:${event.compactionId}`
    const replace = state.attempts.has(key)
    state.attempts.set(key, event.usage)
    if (!replace) state.total = recordUsage(state.total, event.usage)
    else {
      state.total = undefined
      for (const usage of state.attempts.values()) state.total = recordUsage(state.total, usage)
    }
    return state
  },
  view: (state) => state.total,
}

interface PressureState {
  surfaceTokens: number
  /** Resets can restore any earlier message, including a compacted one. */
  nodeTokens: Map<number, number>
  request?: RequestSnapshot
  attemptId?: string
  overhead: number
  correction: number
  estimated: boolean
}

function estimatedInput(state: PressureState): number {
  return state.overhead + state.surfaceTokens + (state.request?.imageContext?.tokens ?? 0)
}

/** Provider-anchored, surface-aware occupancy shared by UI, compaction, and stats. */
export const contextPressureProjection: SessionProjectionDefinition<
  PressureState,
  ContextPressure | undefined
> = {
  key: 'contextPressure',
  init: () => ({
    surfaceTokens: 0,
    nodeTokens: new Map(),
    overhead: 0,
    correction: 0,
    estimated: true,
  }),
  apply: (state, event) => {
    if (event.type === 'message') {
      // Images belong to a particular request, not the cumulative text surface.
      const tokens = estimateMessage(event.message, false)
      state.nodeTokens.set(event.seq, tokens)
      state.surfaceTokens += tokens
      if (typeof event.surfaceOp === 'object') {
        for (const seq of event.surfaceOp.nodes)
          state.surfaceTokens -= state.nodeTokens.get(seq) ?? 0
        state.correction = 0
        state.estimated = true
      }
      return state
    }
    if (event.type === 'surface/reset' || event.type === 'image/offload') {
      if (event.type === 'surface/reset')
        state.surfaceTokens = event.nodes.reduce(
          (sum, seq) => sum + (state.nodeTokens.get(seq) ?? 0),
          0,
        )
      return { ...state, correction: 0, estimated: true }
    }
    if (event.type === 'request/context' || event.type === 'attempt/start') {
      // `request/context` is the normal pre-dispatch snapshot. The
      // attempt fallback keeps logs written before that event reconstructable.
      if (event.type === 'attempt/start' && state.attemptId === event.attemptId) return state
      const { request, attemptId } = event
      const previous = state.request
      const overhead = estimateOverhead(request.system ?? '', request.tools ?? [])
      const samePrefix =
        previous?.route.endpoint === request.route.endpoint &&
        previous.route.baseUrl === request.route.baseUrl &&
        previous.route.model === request.route.model &&
        previous.system === request.system &&
        state.overhead === overhead
      return {
        ...state,
        request,
        attemptId,
        overhead,
        correction: samePrefix ? state.correction : 0,
        estimated: true,
      }
    }
    if (event.type === 'attempt/end' && event.usage) {
      const correction = Math.max(0, totalInputTokens(event.usage) - estimatedInput(state))
      return { ...state, correction, estimated: false }
    }
    return state
  },
  view: (state) => {
    const request = state.request
    if (!request) return undefined
    const contextWindow = request.contextWindow
    const outputReserve = request.maxTokens ?? 0
    const inputBudget = inputBudgetOf(contextWindow, outputReserve)
    if (inputBudget <= 0) return undefined
    const inputTokens = estimatedInput(state) + state.correction
    return {
      inputTokens,
      contextWindow,
      outputReserve,
      inputBudget,
      ratio: inputTokens / inputBudget,
      estimated: state.estimated,
    }
  },
}

export class TokenMeter extends Service {
  static inject = ['sessionProjections']

  constructor(ctx: Context) {
    super(ctx, 'tokenMeter')
    ctx.effect(() => ctx.sessionProjections.register(tokenUsageProjection))
    ctx.effect(() => ctx.sessionProjections.register(contextPressureProjection))
  }

  /** 这个会话当前的上下文占用；还没有发过请求、或输出预留占满窗口时没有结果 */
  pressure(session: Session): ContextPressure | undefined {
    return this.ctx.sessionProjections.viewOf<ContextPressure>(session, 'contextPressure')
  }
}

export * from './estimate'
