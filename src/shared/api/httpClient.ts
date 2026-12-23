import axios, { type AxiosError } from 'axios'
import router from '@/router'
import { authStorage } from '@/shared/auth/authStorage'
import { loginRoute } from '@/shared/auth/loginRedirect'
import { ENV } from '@/shared/config'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 401 时不清登录态、不跳登录页，由调用方自己处理 */
    skipAuthRedirect?: boolean
  }
}

interface ErrorBody {
  detail?: unknown
  message?: unknown
  msg?: unknown
}

/**
 * 把后端的错误说明整理成一句话。detail 可能是字符串、FastAPI 的校验数组 [{ loc, msg }]，
 * 或后端自定义异常再包一层的 { detail: [{ msg }] }。
 */
export function formatErrorMessage(detail: unknown): string {
  if (detail == null) return 'Unknown Error'
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => item?.msg || item?.message).filter(Boolean)
    return messages.join('; ') || JSON.stringify(detail)
  }
  if (typeof detail === 'object') {
    const { detail: inner, msg, message } = detail as ErrorBody
    if (inner != null) return formatErrorMessage(inner)
    const text = msg || message
    return typeof text === 'string' ? text : JSON.stringify(detail)
  }
  return String(detail) || 'Response Failed'
}

let onUnauthorized: (() => void) | null = null

/**
 * authStore 注册的清理钩子。只清 localStorage 不够：storage 事件不在当前标签页触发，
 * store 里的旧 token 会让路由守卫把用户从 /login 弹回业务页。
 */
export function registerUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler
}

/** 401 表示登录已失效：清掉登录态；当前页需要登录时跳到登录页，公开页匿名也能看，留在原地 */
function handleUnauthorized(error: AxiosError): void {
  if (error.response?.status !== 401 || error.config?.skipAuthRedirect) return
  authStorage.clearAuthData()
  onUnauthorized?.()
  const { matched, fullPath } = router.currentRoute.value
  if (matched.some((record) => record.meta.requiresAuth)) router.push(loginRoute(fullPath))
}

/** 后端的说明直接写进 error.message，调用方不用再解析响应体 */
function onResponseError(error: AxiosError<ErrorBody>) {
  handleUnauthorized(error)
  // 网关的 HTML 错误页之类没有这些字段，保留 axios 自己的 message
  const body = error.response?.data
  const detail = body?.detail ?? body?.message ?? body?.msg
  if (detail != null) error.message = formatErrorMessage(detail)
  return Promise.reject(error)
}

/** 带登录态的接口 */
const auth_api = axios.create({ baseURL: ENV.apiBase })
auth_api.interceptors.request.use((config) => {
  const token = authStorage.getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})
auth_api.interceptors.response.use(undefined, onResponseError)

/** 公开接口 */
const api = axios.create({ baseURL: ENV.apiBase })
api.interceptors.response.use(undefined, onResponseError)

/** 给用户看的失败原因：接口错误用后端的说明，代码自身的异常换成 fallback */
export function extractBackendError(error: unknown, fallback: string): string {
  return axios.isAxiosError(error) ? error.message : fallback
}

export { auth_api, api }
