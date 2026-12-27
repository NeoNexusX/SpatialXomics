/**
 * Keep credentials out of reader/cache keys, application state and fetch error URLs.
 * The API layer supplies a token provider only for backend-issued roots.
 */
const providers = new Map<string, () => Promise<string>>()

export function registerZarrGrant(root: string, provider: () => Promise<string>) {
  providers.set(root, provider)
}

export async function zarrObjectUrl(root: string, relative: string): Promise<string> {
  const provider = providers.get(root)
  if (!provider) return root + relative
  const url = new URL(relative, root)
  if (!url.href.startsWith(root) || url.search || url.hash) {
    throw new Error('Invalid Zarr object path')
  }
  url.searchParams.set('sxauth', await provider())
  return url.href
}
