import { t } from '@/i18n'
import { STORAGE_KEYS } from '@/shared/config/storageKeys'
import type { ResolvedEndpoint } from '../connection'
import type { LlmResolvedModelInfo, ReasoningEffort } from './types'

/** 留给输入的预算：窗口减去输出预留，再留一点估算误差的余量 */
export function inputBudgetOf(contextWindow: number, outputReserve: number): number {
  return contextWindow - outputReserve - Math.max(128, Math.ceil(contextWindow * 0.02))
}

export const DEFAULT_CONTEXT_WINDOW = 1_048_576
export const MIN_CONTEXT_WINDOW = 1_024
export const MAX_CONTEXT_WINDOW = 16_000_000
export const DEFAULT_OUTPUT_TOKENS = 65_536
export function automaticOutputTokens(effort: ReasoningEffort) {
  return effort === 'max' ? 131_072 : DEFAULT_OUTPUT_TOKENS
}
export const MAX_OUTPUT_TOKENS = 393_216
export const DEFAULT_EFFORT: ReasoningEffort = 'high'
export const EFFORTS = ['low', 'high', 'max'] as const

/** 不存自动解析出的值，端点更新模型规格后下一轮能直接采用。 */
export interface ModelPreferences {
  contextWindow?: number
  maxTokens?: number
  effort?: ReasoningEffort
}

function modelLimitKey(endpoint: ResolvedEndpoint, model: string): string {
  return JSON.stringify([endpoint.endpoint, endpoint.baseUrl.replace(/\/+$/, ''), model])
}

function readLimits(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.agentModelLimits) ?? '{}')
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as Record<string, unknown>
  } catch {
    // Storage may be unavailable in private mode.
  }
  return {}
}

function validCount(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

export function readModelPreferences(endpoint: ResolvedEndpoint, model: string): ModelPreferences {
  const value = readLimits()[modelLimitKey(endpoint, model)]
  // 旧版本仅存数值，保留已保存的 256,000 等手动设置。
  if (validCount(value, MIN_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW)) return { contextWindow: value }
  if (!value || typeof value !== 'object') return {}
  const { contextWindow, maxTokens, effort } = value as ModelPreferences
  return {
    ...(validCount(contextWindow, MIN_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW) ? { contextWindow } : {}),
    ...(validCount(maxTokens, 1, MAX_OUTPUT_TOKENS) ? { maxTokens } : {}),
    ...(effort && EFFORTS.includes(effort) ? { effort } : {}),
  }
}

/** 设置面板与请求共用。只有自动额度会按模型声明计算，手动值超限直接提示。 */
export function resolveGeneration(
  model: Pick<LlmResolvedModelInfo, 'context' | 'maxOutputTokens' | 'efforts'>,
  settings: ModelPreferences,
) {
  const automaticEffort =
    model.efforts?.length && !model.efforts.includes(DEFAULT_EFFORT)
      ? model.efforts[model.efforts.length - 1]!
      : DEFAULT_EFFORT
  const effort = settings.effort ?? automaticEffort
  const contextLimit = Math.min(
    MAX_CONTEXT_WINDOW,
    model.context?.contextWindow ?? MAX_CONTEXT_WINDOW,
  )
  const automaticContext = model.context ? contextLimit : DEFAULT_CONTEXT_WINDOW
  const contextWindow = settings.contextWindow ?? automaticContext
  const validContext = validCount(contextWindow, MIN_CONTEXT_WINDOW, contextLimit)
  const effectiveWindow = validContext ? contextWindow : automaticContext
  const outputLimit = Math.max(
    0,
    Math.min(
      MAX_OUTPUT_TOKENS,
      model.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      inputBudgetOf(effectiveWindow, 0) - 1,
    ),
  )
  const automaticOutput = Math.max(
    0,
    Math.min(outputLimit, Math.floor(effectiveWindow / 2), automaticOutputTokens(effort)),
  )
  const maxTokens = settings.maxTokens ?? automaticOutput
  let error = ''
  if (!validContext)
    error = t('common.agent.connection.invalidContext', {
      min: MIN_CONTEXT_WINDOW,
      max: contextLimit,
    })
  else if (!validCount(maxTokens, 1, outputLimit))
    error = t('common.agent.connection.invalidOutput', { max: outputLimit })
  else if (!EFFORTS.includes(effort) || (model.efforts && !model.efforts.includes(effort)))
    error = t('common.agent.connection.invalidEffort', { effort })
  return {
    contextWindow,
    maxTokens,
    effort,
    contextLimit,
    outputLimit,
    automaticContext,
    automaticOutput,
    error,
  }
}

export function saveModelPreferences(
  endpoint: ResolvedEndpoint,
  model: string,
  settings: ModelPreferences,
): void {
  if (!model.trim()) throw new Error('Missing model')
  const { error } = resolveGeneration({}, settings)
  if (error) throw new Error(error)
  const limits = readLimits()
  const key = modelLimitKey(endpoint, model)
  if (settings.contextWindow === undefined && settings.maxTokens === undefined && !settings.effort)
    delete limits[key]
  else limits[key] = settings
  if (Object.keys(limits).length)
    localStorage.setItem(STORAGE_KEYS.agentModelLimits, JSON.stringify(limits))
  else localStorage.removeItem(STORAGE_KEYS.agentModelLimits)
}
