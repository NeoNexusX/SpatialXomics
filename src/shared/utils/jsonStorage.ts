/** localStorage 里的 JSON。没有、不合法或存储不可用（隐私模式）时返回 null */
export function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
  } catch {
    return null
  }
}

/** 存储不可用或超额时放弃写入：这些数据只是缓存和偏好，丢了不影响本次使用 */
export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 见上
  }
}
