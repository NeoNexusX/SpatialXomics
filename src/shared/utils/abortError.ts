/** 请求被中止或用户取消。只看 name：中止原因可能是 DOMException，也可能是带 name 的普通对象 */
export function isAbortError(error: unknown): boolean {
  return (error as { name?: unknown } | null | undefined)?.name === 'AbortError'
}
