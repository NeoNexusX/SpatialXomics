import { computed } from 'vue'
import { createGlobalState, useColorMode } from '@vueuse/core'
import { STORAGE_KEYS } from '@/shared/config'

/** 主题写在 <html data-theme> 上：手动切换过就记住，否则跟随系统 */
const useMode = createGlobalState(() =>
  useColorMode({
    attribute: 'data-theme',
    storageKey: STORAGE_KEYS.theme,
    disableTransition: false,
  }),
)

/** 全站共用一份主题状态；main.ts 在挂载前先调一次，避免闪烁 */
export function useTheme() {
  const mode = useMode()
  const isDark = computed(() => mode.value === 'dark')

  function toggleTheme() {
    mode.value = isDark.value ? 'light' : 'dark'
  }

  return { isDark, toggleTheme }
}
