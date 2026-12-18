import { APIConnectionError, APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk'
import {
  errorChain,
  isContextWindowExceededError,
  isQuotaExceededError,
  LlmCode,
  LlmError,
  normalizeLlmFailure,
  type LlmFailure,
  type VisionProbeResult,
} from '../llm'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 错误体的字段。兼容 { error: {...} } 和直接的错误对象两种形态 */
function errorFields(parsed: unknown) {
  if (!isPlainObject(parsed)) return {}
  const inner = isPlainObject(parsed.error) ? parsed.error : parsed
  const text = (value: unknown) => {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed || undefined
  }
  // Some gateways use validation errors with loc/msg and echo the entire
  // request in input. Only the field name and diagnostic belong in the UI.
  const validation = Array.isArray(inner.detail) ? inner.detail.find(isPlainObject) : undefined
  const location = Array.isArray(validation?.loc)
    ? validation.loc.filter((part) => typeof part === 'string').join('.')
    : undefined
  const param = text(inner.param) ?? location
  const message =
    text(inner.message) ?? text(inner.detail) ?? text(validation?.msg) ?? text(parsed.error)
  return {
    type: text(inner.type),
    code: text(inner.code),
    message: param && message && !message.includes(param) ? param + ': ' + message : message,
    requestId: text(parsed.request_id) ?? text(inner.request_id),
  }
}

function retryAfterMs(header: (name: string) => string | null | undefined): number | undefined {
  const milliseconds = Number(header('retry-after-ms'))
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds
  const raw = header('retry-after')
  if (!raw) return undefined
  const delay = /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? delay : undefined
}

/** 部分中转会在参数错误中同时提到图片或上下文窗口。 */
const NON_OUTPUT_GENERATION_PARAMETER =
  /\b(?:thinking|adaptive|budget_tokens|output_config|effort|signature|reasoning_content)\b/i
const GENERATION_PARAMETER =
  /\b(?:thinking|adaptive|budget_tokens|max_tokens|output_config|effort|signature|reasoning_content)\b/i
const INPUT_OVERFLOW = /\b(?:input|prompt|messages?)\b/i

/** 按状态码、错误类型和端点原话分类。只信任这几个字段 */
function providerFailure(facts: {
  status?: number
  type?: string
  code?: string
  message?: string
  requestId?: string
  retryAfter?: number
}): LlmFailure {
  const { status, type, code: providerCode } = facts
  const message =
    facts.message || (status === undefined ? 'model request failed' : `HTTP ${status}`)
  const detail = [type, providerCode, message].filter(Boolean).join(' ')
  const validStatus = status !== undefined && status >= 100 && status <= 599 ? status : undefined
  let code: string
  if (
    status === 401 ||
    status === 403 ||
    type === 'authentication_error' ||
    type === 'permission_error'
  ) {
    code = LlmCode.AUTH
  } else if (isQuotaExceededError(detail) || status === 402 || type === 'billing_error') {
    code = LlmCode.QUOTA
  } else if (status === 429 || type === 'rate_limit_error') {
    code = LlmCode.RATE_LIMIT
  } else if (
    (status === 400 || status === 422) &&
    GENERATION_PARAMETER.test(detail) &&
    !(
      isContextWindowExceededError(detail) &&
      !NON_OUTPUT_GENERATION_PARAMETER.test(detail) &&
      INPUT_OVERFLOW.test(detail)
    )
  ) {
    code = LlmCode.INVALID_REQUEST
  } else if (isContextWindowExceededError(detail)) {
    code = LlmCode.CONTEXT_WINDOW_EXCEEDED
  } else if (
    status === 400 ||
    status === 422 ||
    status === 413 ||
    (validStatus === undefined &&
      (type === 'invalid_request_error' || type === 'request_too_large'))
  ) {
    code = LlmCode.INVALID_REQUEST
  } else if (validStatus === undefined || validStatus >= 500) {
    code = LlmCode.SERVER
  } else {
    code = `HTTP_${validStatus}`
  }
  return new LlmError(message, code, {
    status: validStatus,
    providerRetryAfterMs: facts.retryAfter,
    requestId: facts.requestId,
  }).failure
}

// Stream errors arrive after HTTP 200. Derive the equivalent failure from
// the event type so the same error reporting and retry rules apply.
const streamStatus: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  overloaded_error: 529,
}

export function classifyFailure(error: unknown): LlmFailure {
  if (error instanceof LlmError) return error.failure
  if (
    error instanceof APIConnectionTimeoutError ||
    (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
  )
    return new LlmError(errorChain(error), LlmCode.TIMEOUT, { cause: error }).failure
  if (error instanceof APIConnectionError || error instanceof TypeError)
    return new LlmError(errorChain(error), LlmCode.TRANSPORT, { cause: error }).failure
  if (error instanceof APIError) {
    const fields = errorFields(error.error)
    // Non-JSON proxy errors may be present only in the SDK message. Extract
    // just the diagnostic and trace id, never a full echoed request body.
    const imageDiagnostic = error.message.match(
      /\[1210\]\[(?:图片|图像)输入格式\/解析错误\](?:\[[\w-]{1,128}\])?/,
    )?.[0]
    const header = (name: string) => error.headers?.get(name)
    return providerFailure({
      ...fields,
      status: error.status ?? (fields.type ? streamStatus[fields.type] : undefined),
      message: fields.message ?? error.apiMessage ?? imageDiagnostic,
      code: fields.code ?? error.errorCode ?? undefined,
      requestId:
        header('request-id') ??
        header('x-request-id') ??
        header('x-deepseek-request-id') ??
        fields.requestId,
      retryAfter: retryAfterMs(header),
    })
  }
  if (error instanceof SyntaxError)
    return new LlmError('Invalid model response', LlmCode.MALFORMED_RESPONSE, { cause: error })
      .failure
  return normalizeLlmFailure(error)
}

/**
 * 探测失败时区分「模型不支持图片」和「没测出结论」。
 * 配额用完、模型下线这些和能不能看图无关，不能当成不支持。
 */
export function classifyProbeFailure(failure: LlmFailure): VisionProbeResult {
  if (failure.code === LlmCode.TRANSPORT || failure.code === LlmCode.STREAM_CLOSED) {
    return 'no-response'
  }
  if (failure.status !== 400 && failure.status !== 404 && failure.status !== 422)
    return 'unavailable'
  if (failure.code === LlmCode.QUOTA || failure.code === LlmCode.CONTEXT_WINDOW_EXCEEDED)
    return 'unavailable'
  if (GENERATION_PARAMETER.test(failure.message)) return 'unavailable'
  return /image|vision|multimodal|multi-modal|text input|text-only|text only/i.test(failure.message)
    ? 'no-vision'
    : 'unavailable'
}
