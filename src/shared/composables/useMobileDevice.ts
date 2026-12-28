import { computed } from 'vue'
import { useMediaQuery } from '@vueuse/core'

/** 平板模式的 Windows 和 ChromeOS 也以触摸为主，但仍算电脑 */
const DESKTOP_OS = /Windows|CrOS/

/** 是否手机或平板：看主要操作方式是不是触摸，和窗口宽度无关 */
export function useMobileDevice() {
  const touchFirst = useMediaQuery('(pointer: coarse)')
  return computed(() => touchFirst.value && !DESKTOP_OS.test(navigator.userAgent))
}
