/** catch 到的不一定是 Error，也可能是带 message 的普通对象（如中止原因、ali-oss 的错误） */
export function errorText(error: unknown): string {
  const message = (error as { message?: unknown } | null | undefined)?.message
  return typeof message === 'string' ? message : String(error)
}
