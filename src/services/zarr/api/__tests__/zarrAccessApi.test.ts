import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createZarrFetchStore } from '../../zarrFetch'
import { zarrObjectUrl } from '../../zarrAuthorization'

let session = 0
vi.mock('@/shared/auth/authStorage', () => ({
  authStorage: { getToken: () => String(session) },
}))

vi.mock('@/shared/api/httpClient', () => ({
  auth_api: { get: vi.fn() },
}))

import { auth_api } from '@/shared/api/httpClient'
import { getZarrUrl } from '../zarrAccessApi'

const authGet = vi.mocked(auth_api.get)
const RUN = '0AbC12345678XyZ9'
const ROOT = 'https://gdn.example.com/processed/run_a1b2c3_45.zarr/'
const grant = (token = 'first') => ({
  zarr_url: ROOT,
  access_token: token,
  refresh_at: Math.floor(Date.now() / 1000) + 47 * 3600,
  expires_at: Math.floor(Date.now() / 1000) + 48 * 3600,
})

describe('getZarrUrl', () => {
  beforeEach(() => {
    session++
    authGet.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('requests the run zarr endpoint and returns the root URL', async () => {
    authGet.mockResolvedValueOnce({ data: grant() })

    await expect(getZarrUrl(RUN)).resolves.toBe(ROOT)
    expect(authGet).toHaveBeenCalledWith(`/processes/${RUN}/zarr`, { timeout: 30000 })
  })

  it('appends the trailing slash so object paths can be joined', async () => {
    authGet.mockResolvedValueOnce({ data: { ...grant(), zarr_url: ROOT.slice(0, -1) } })

    await expect(getZarrUrl(RUN)).resolves.toBe(ROOT)
  })

  it('shares the same grant across chunks and renews once at the server refresh time', async () => {
    vi.useFakeTimers()
    authGet.mockResolvedValueOnce({ data: grant() })
    const roots = await Promise.all([getZarrUrl(RUN), getZarrUrl(RUN)])
    expect(roots).toEqual([ROOT, ROOT])
    const fetcher = vi.fn(async () => new Response(new Uint8Array([7])))
    vi.stubGlobal('fetch', fetcher)
    const store = createZarrFetchStore(ROOT)
    await store.get('/zarr.json')
    expect(fetcher).toHaveBeenCalledWith(ROOT + 'zarr.json?sxauth=first', expect.anything())
    expect(authGet).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(47 * 3600 * 1000)
    authGet.mockResolvedValueOnce({ data: grant('second') })
    await Promise.all([store.get('/spectra/c/1'), store.get('/analysis/umap/c/0')])
    expect(authGet).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenCalledWith(ROOT + 'spectra/c/1?sxauth=second', expect.anything())
    expect(fetcher).toHaveBeenCalledWith(
      ROOT + 'analysis/umap/c/0?sxauth=second',
      expect.anything(),
    )
  })

  it('rejects unsigned API responses and escaped object paths', async () => {
    authGet.mockResolvedValueOnce({ data: { zarr_url: ROOT } })
    await expect(getZarrUrl(RUN)).rejects.toThrow(/grant/)
    authGet.mockResolvedValueOnce({ data: grant() })
    await getZarrUrl(RUN)
    await expect(zarrObjectUrl(ROOT, '../other')).rejects.toThrow(/path/)
  })

  it('asks for a new grant after another login and keeps reading', async () => {
    authGet.mockResolvedValueOnce({ data: grant() })
    await getZarrUrl(RUN)
    session++
    authGet.mockResolvedValueOnce({ data: grant('second') })
    await expect(zarrObjectUrl(ROOT, 'zarr.json')).resolves.toBe(ROOT + 'zarr.json?sxauth=second')
    await getZarrUrl(RUN)
    expect(authGet).toHaveBeenCalledTimes(2)
  })

  it.each([403, 404])(
    'reports a refused grant (%i) as forbidden without retrying',
    async (status) => {
      authGet.mockResolvedValueOnce({ data: grant() })
      await getZarrUrl(RUN)
      session++
      authGet.mockRejectedValue({ response: { status } })
      const fetcher = vi.fn()
      vi.stubGlobal('fetch', fetcher)
      await expect(createZarrFetchStore(ROOT).get('/spectra/c/1')).rejects.toMatchObject({
        code: 'forbidden',
        attempts: 1,
      })
      expect(fetcher).not.toHaveBeenCalled()
    },
  )

  it('does not include the signed URL in error messages', async () => {
    authGet.mockResolvedValueOnce({ data: grant() })
    await getZarrUrl(RUN)
    vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }))
    await expect(createZarrFetchStore(ROOT).get('/zarr.json')).rejects.toMatchObject({
      url: ROOT + 'zarr.json',
      code: 'forbidden',
      message: expect.not.stringContaining('sxauth'),
    })
  })

  it.each([
    ['missing', {}],
    [
      'relative (domain configured without a scheme)',
      { zarr_url: 'gdn.example.com/processed/run.zarr/' },
    ],
    ['plain http', { zarr_url: 'http://gdn.example.com/processed/run.zarr/' }],
  ])('rejects a %s zarr_url', async (_label, body) => {
    authGet.mockResolvedValueOnce({ data: body })

    await expect(getZarrUrl(RUN)).rejects.toThrow(/zarr_url/)
  })
})
