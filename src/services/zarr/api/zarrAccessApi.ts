import { authStorage } from '@/shared/auth/authStorage'
import { auth_api } from '@/shared/api/httpClient'
import { registerZarrGrant } from '../zarrAuthorization'

interface ZarrAccessResponse {
  zarr_url: string
  access_token: string
  refresh_at: number
  expires_at: number
}

type Grant = { root: string; token: string; refreshAt: number }

// Keyed by login token + run. A new login misses the old entry and asks the backend again.
const grants = new Map<string, Grant>()
const pending = new Map<string, Promise<Grant>>()

async function requestGrant(id: string, key: string): Promise<Grant> {
  const response = await auth_api.get<ZarrAccessResponse>(`/processes/${id}/zarr`, {
    timeout: 30000,
  })
  const { data } = response
  let url: URL
  try {
    url = new URL(data?.zarr_url ?? '')
  } catch {
    throw new Error('[zarrAccessApi] missing or relative zarr_url')
  }
  if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password) {
    throw new Error('[zarrAccessApi] invalid zarr_url')
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  if (
    !data.access_token ||
    !Number.isSafeInteger(data.refresh_at) ||
    !Number.isSafeInteger(data.expires_at) ||
    data.refresh_at >= data.expires_at
  ) {
    throw new Error('[zarrAccessApi] missing or invalid directory grant')
  }
  const root = url.href
  const serverTime = Date.parse(response.headers?.date ?? '')
  const offset = Number.isFinite(serverTime) ? Date.now() - serverTime : 0
  const grant = { root, token: data.access_token, refreshAt: data.refresh_at * 1000 + offset }
  grants.set(key, grant)
  registerZarrGrant(root, async () => {
    const active = await getGrant(id)
    if (active.root !== root) throw new Error('Zarr directory changed')
    return active.token
  })
  return grant
}

// An expiring directory can have many chunk requests in flight. Share one refresh.
function getGrant(id: string): Promise<Grant> {
  const key = `${authStorage.getToken()}|${id}`
  const cached = grants.get(key)
  if (cached && Date.now() < cached.refreshAt) return Promise.resolve(cached)
  const shared = pending.get(key)
  if (shared) return shared
  const request = requestGrant(id, key).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

/** Return a stable root. Cancelling one caller must leave concurrent readers running. */
export async function getZarrUrl(runPublicId: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const access = getGrant(runPublicId)
  if (!signal) return (await access).root
  return new Promise<string>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    access
      .then((grant) => resolve(grant.root), reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}
