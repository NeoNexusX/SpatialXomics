import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useMobileDevice } from '../useMobileDevice'

const CHROME = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0'
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15'

function detect(userAgent: string, touchFirst: boolean, width = 1440) {
  vi.stubGlobal('innerWidth', width)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: query === '(pointer: coarse)' && touchFirst,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  const scope = effectScope()
  const mobile = scope.run(() => useMobileDevice().value)
  scope.stop()
  return mobile
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useMobileDevice', () => {
  it.each([
    ['Android phone', `Mozilla/5.0 (Linux; Android 16; Pixel 10) ${CHROME} Mobile Safari/537.36`],
    ['Android phone asking for the desktop site', `Mozilla/5.0 (X11; Linux x86_64) ${CHROME}`],
    ['iPad, which reports itself as a Mac', MAC_SAFARI],
    ['HarmonyOS tablet', `Mozilla/5.0 (Tablet; OpenHarmony 5.0) ${CHROME} ArkWeb/4.1.6.1`],
  ])('is true on an %s at any width', (_, userAgent) => {
    expect(detect(userAgent, true, 390)).toBe(true)
    expect(detect(userAgent, true, 1366)).toBe(true)
  })

  it('is false in a narrow window on a computer', () => {
    expect(detect(MAC_SAFARI, false, 390)).toBe(false)
  })

  it.each([
    ['Windows tablet mode', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`],
    ['ChromeOS tablet mode', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${CHROME}`],
  ])('is false in %s', (_, userAgent) => {
    expect(detect(userAgent, true, 912)).toBe(false)
  })

  it('is false when the browser has no matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(effectScope().run(() => useMobileDevice().value)).toBe(false)
  })
})
