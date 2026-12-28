import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { filterNavItems, getConfig, isNavVisible, loadConfig, type NavItem } from '../runtimeConfig'
import { zarrDefaults } from '../zarr'

function mockConfig(config: Record<string, unknown>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => config,
    }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('zarr tuning config', () => {
  it('ships the same Zarr timeouts as the built-in fallback', () => {
    const config = JSON.parse(readFileSync('public/config.json', 'utf8'))
    expect(config.zarr).toEqual(zarrDefaults)
    expect(zarrDefaults.initialLoadTimeoutMs).toBeGreaterThan(
      zarrDefaults.interactiveTimeoutMs * (zarrDefaults.maxRetries + 1),
    )
  })

  it('enforces a 20 s minimum on old timeouts and preserves longer overrides', async () => {
    mockConfig({
      zarr: {
        initialLoadTimeoutMs: 12_000,
        metadataTimeoutMs: 5000,
        interactiveTimeoutMs: 15_000,
        meanSpectrumTimeoutMs: 10_000,
        umapTimeoutMs: 15_000,
        backgroundTimeoutMs: 60_000,
        maxRetries: 0,
      },
    })
    await loadConfig()
    expect(getConfig().zarr).toMatchObject({
      initialLoadTimeoutMs: 20_000,
      metadataTimeoutMs: 20_000,
      interactiveTimeoutMs: 20_000,
      meanSpectrumTimeoutMs: 20_000,
      umapTimeoutMs: 20_000,
      backgroundTimeoutMs: 60_000,
      maxRetries: 0,
    })
  })

  it('falls back to built-in defaults when the block is missing', async () => {
    mockConfig({ appName: 'Test' })

    await loadConfig()

    expect(getConfig().zarr).toMatchObject({
      maxConcurrency: 64,
      chunkCacheMB: 512,
      scanWindow: 16,
    })
  })

  it('bounds the cache and worker pool, allowing retries to be disabled', async () => {
    mockConfig({ zarr: { chunkCacheMB: 8192, workerCount: 64, maxRetries: 0 } })
    await loadConfig()
    expect(getConfig().zarr).toMatchObject({ chunkCacheMB: 512, workerCount: 2, maxRetries: 0 })
  })

  it('preserves valid explicit values', async () => {
    mockConfig({
      appName: 'Test',
      zarr: { maxConcurrency: 64, chunkCacheMB: 256, scanWindow: 8 },
    })

    await loadConfig()

    expect(getConfig().zarr).toMatchObject({
      maxConcurrency: 64,
      chunkCacheMB: 256,
      scanWindow: 8,
    })
  })

  it('rejects out-of-range or non-integer values', async () => {
    mockConfig({
      appName: 'Test',
      zarr: { maxConcurrency: 0, chunkCacheMB: 1.5, scanWindow: -3 },
    })

    await loadConfig()

    expect(getConfig().zarr).toMatchObject({
      maxConcurrency: 64,
      chunkCacheMB: 512,
      scanWindow: 16,
    })
  })
})

describe('preloaded config request', () => {
  it('consumes the response index.html already started', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('window', {
      __configPromise: Promise.resolve({ ok: true, json: async () => ({ appName: 'Preloaded' }) }),
    } as unknown as Window)

    await loadConfig()

    expect(getConfig().appName).toBe('Preloaded')
    expect(fetchMock).not.toHaveBeenCalled()
    // Response 的 body 只能消费一次，用过即清，第二次调用必须重新走 fetch
    expect(window.__configPromise).toBeUndefined()
  })

  it('falls back to fetch once the preloaded response is used up', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ appName: 'Fetched' }) })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('window', { __configPromise: undefined } as unknown as Window)

    await loadConfig()

    expect(getConfig().appName).toBe('Fetched')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('throws when config.json cannot be served', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' }),
    )

    await expect(loadConfig()).rejects.toThrow(/404 Not Found/)
  })
})

describe('optional config blocks', () => {
  it('defaults nav and fab to empty shells when absent', async () => {
    mockConfig({ appName: 'Test' })

    await loadConfig()

    expect(getConfig().nav).toEqual({ items: [], userMenu: [], guestLinks: [] })
    expect(getConfig().fab).toEqual({ main: { iconClosed: 'home', iconOpen: 'close' }, items: [] })
  })

  it('passes pagination through untouched (the UI builds its select from it)', async () => {
    mockConfig({
      appName: 'Test',
      pagination: { defaultPageSize: 10, pageSizeOptions: [6, 10, 20] },
    })

    await loadConfig()

    expect(getConfig().pagination.pageSizeOptions).toEqual([6, 10, 20])
  })
})

describe('nav visibility', () => {
  const guest = { isAuthenticated: false }
  const user = { isAuthenticated: true }
  const admin = { isAuthenticated: true, isAdmin: true }

  it('treats a missing active flag as visible', () => {
    expect(isNavVisible({}, guest)).toBe(true)
  })

  it('lets active: false win over every dynamic condition', () => {
    expect(isNavVisible({ active: false, requireAuth: true }, admin)).toBe(false)
  })

  it('applies the auth/guest/admin conditions', () => {
    expect(isNavVisible({ requireAuth: true }, guest)).toBe(false)
    expect(isNavVisible({ requireAuth: true }, user)).toBe(true)
    expect(isNavVisible({ requireGuest: true }, user)).toBe(false)
    expect(isNavVisible({ requireAdmin: true }, user)).toBe(false)
    expect(isNavVisible({ requireAdmin: true }, admin)).toBe(true)
  })

  it('hides desktopOnly items on phones and tablets', () => {
    expect(isNavVisible({ desktopOnly: true }, user)).toBe(true)
    expect(isNavVisible({ desktopOnly: true }, { ...user, isMobileDevice: true })).toBe(false)
    expect(isNavVisible({}, { ...user, isMobileDevice: true })).toBe(true)
  })

  it('keeps the assistant entry desktop-only in the shipped config', () => {
    const { fab } = JSON.parse(readFileSync('public/config.json', 'utf8'))
    const entry = fab.items.find((item: { action: string }) => item.action === 'toggle-ai')
    expect(entry).toMatchObject({ requireAuth: true, desktopOnly: true })
  })

  it('combines conditions with AND', () => {
    expect(isNavVisible({ requireAuth: true, requireAdmin: true }, user)).toBe(false)
    expect(isNavVisible({ requireAuth: true, requireAdmin: true }, admin)).toBe(true)
  })
})

describe('filterNavItems', () => {
  const items: NavItem[] = [
    { kind: 'link', to: '/datasets', icon: 'circle_stack', label: 'Datasets' },
    { kind: 'link', to: '/login', icon: 'signin', label: 'Login', requireGuest: true },
    {
      kind: 'group',
      icon: 'settings',
      label: 'Admin',
      children: [
        { to: '/users', icon: 'users', label: 'Users', requireAdmin: true },
        { to: '/me', icon: 'user', label: 'Profile', requireAuth: true },
      ],
    },
  ]

  it('keeps only what the guest may see', () => {
    const visible = filterNavItems(items, { isAuthenticated: false })

    expect(visible.map((i) => i.label)).toEqual(['Datasets', 'Login'])
  })

  it('drops a group once all of its children are filtered out', () => {
    const visible = filterNavItems(items, { isAuthenticated: true })

    expect(visible.map((i) => i.label)).toEqual(['Datasets', 'Admin'])
    const group = visible.find((i) => i.kind === 'group')!
    expect(group.kind === 'group' && group.children.map((c) => c.label)).toEqual(['Profile'])
  })

  it('leaves the source array untouched', () => {
    const before = JSON.stringify(items)

    filterNavItems(items, { isAuthenticated: true, isAdmin: true })

    expect(JSON.stringify(items)).toBe(before)
  })
})
