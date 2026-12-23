/** 模型和端点给的链接：只放行写全的 http(s) 地址 */
export function parseHttpUrl(url = ''): URL | undefined {
  if (!/^https?:\/\//i.test(url)) return undefined
  try {
    return new URL(url)
  } catch {
    return undefined
  }
}

/** 界面上显示的站点名 */
export const displayHost = (url: URL) => url.hostname.replace(/^www\./, '')
