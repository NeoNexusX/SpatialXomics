/** 请求失败时的 HTTP 状态码；断网等没有响应的错误为 undefined */
export function httpStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null | undefined)?.response?.status
}
