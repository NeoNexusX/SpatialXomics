/** Pure path mapping shared by the Vite proxy and its unit tests. */
export function refdbPath(upstreamBase: string, path: string): string {
  return `${upstreamBase.replace(/\/+$/, '')}/${path.replace(/^\/sxo-refdb\/?/, '').replace(/^\/+/, '')}`
}

export function refdbProxyTarget(value: string): { target: string; rewrite: (path: string) => string } {
  if (!value) throw new Error('VITE_REFDB_URL is not set (see env/.env)')
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new Error('VITE_REFDB_URL must use HTTPS (or a local development URL)')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('VITE_REFDB_URL must be an origin plus optional path, without credentials or query')
  }
  return { target: url.origin, rewrite: (path) => refdbPath(url.pathname, path) }
}
