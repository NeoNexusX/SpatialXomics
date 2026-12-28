import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const appliedTheme = () => document.documentElement.getAttribute('data-theme')

/** 模拟系统主题；返回的函数触发一次系统切换 */
function stubSystemTheme(dark: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: query.includes('dark') && dark,
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
  }))
  return (next: boolean) => listeners.forEach((fn) => fn({ matches: next }))
}

/** 主题是模块级单例，每个用例重新加载模块 */
async function loadTheme() {
  vi.resetModules()
  const { useTheme } = await import('../useTheme')
  return useTheme()
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

describe('useTheme', () => {
  it('follows the system until the user picks a theme', async () => {
    const setSystemDark = stubSystemTheme(true)
    const { isDark } = await loadTheme()
    expect(isDark.value).toBe(true)
    expect(appliedTheme()).toBe('dark')

    setSystemDark(false)
    await nextTick()
    expect(isDark.value).toBe(false)
    expect(appliedTheme()).toBe('light')
  })

  it('remembers a manual choice over the system theme', async () => {
    const setSystemDark = stubSystemTheme(false)
    const first = await loadTheme()
    first.toggleTheme()
    await nextTick()
    expect(appliedTheme()).toBe('dark')

    setSystemDark(false)
    const reloaded = await loadTheme()
    expect(reloaded.isDark.value).toBe(true)
  })
})
