/** Same-origin access to the SXO reference snapshot, never the live KEGG API. */
import { isPng } from '../tools'

export const REFDB_SOURCE = 'SXO RefDB (Kawaru reference snapshot)'

export function refdbUrl(path: string): string {
  return `${import.meta.env.BASE_URL}sxo-refdb/${path.replace(/^\/+/, '')}`
}

export class RefdbHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'RefdbHttpError'
  }
}

export async function refdbFetch(path: string, accept: string, signal?: AbortSignal): Promise<Response> {
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(20_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetch(refdbUrl(path), { signal: requestSignal, headers: { Accept: accept } })
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error(`SXO RefDB request failed (network/timeout): ${(error as Error).message}`)
  }
  signal?.throwIfAborted()
  if (response.ok) return response
  let detail = ''
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'detail' in body) {
      const value = body.detail
      detail = typeof value === 'string' ? value : JSON.stringify(value)
    }
  } catch {
    detail = '(non-JSON error response)'
  }
  throw new RefdbHttpError(response.status, `SXO RefDB HTTP ${response.status}${detail ? `: ${detail}` : ''}`)
}

export async function refdbJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await refdbFetch(path, 'application/json', signal)
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(`SXO RefDB returned a non-JSON response for ${path}; check the /sxo-refdb/ proxy`)
  }
  return (await response.json()) as T
}

export async function refdbXml(path: string, signal?: AbortSignal): Promise<string> {
  const response = await refdbFetch(path, 'application/xml, text/xml', signal)
  if (!/\b(?:application|text)\/(?:[^;]+\+)?xml\b/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('SXO RefDB returned a non-XML HMDB response; check the /sxo-refdb/ proxy')
  }
  return response.text()
}

export async function refdbPng(path: string, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await refdbFetch(path, 'image/png', signal)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!isPng(bytes)) throw new Error('SXO RefDB returned a non-PNG image; check the /sxo-refdb/ proxy')
  return bytes
}
