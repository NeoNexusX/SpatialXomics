import { StorageSerializers, useLocalStorage } from '@vueuse/core'
import { computed } from 'vue'
import { STORAGE_KEYS } from '@/shared/config'

/** style.css 里 kawaru-text-* 的百分比阶梯 */
const STEPS = [75, 81, 87, 95, 100, 112, 125, 150]
const DEFAULT_INDEX = STEPS.indexOf(100)

/**
 * 助手面板的字号偏好，每次放大/缩小走一档。面板内的字号都从 --kawaru-fs 派生
 * （见 features/agent/assets/shadcn-bridge.css），由 FloatingAgent 把比例写到 <html> 上：
 * 弹层都 Teleport 到 body，写在面板元素上够不到它们。
 */
export function useAgentTextScale() {
  /** 百分比；100% 时不留记录 */
  const saved = useLocalStorage<number | null>(STORAGE_KEYS.agentTextScale, null, {
    serializer: StorageSerializers.number,
  })
  const index = computed({
    get() {
      const found = STEPS.indexOf(saved.value ?? 100)
      return found < 0 ? DEFAULT_INDEX : found
    },
    set(next) {
      saved.value = next === DEFAULT_INDEX ? null : STEPS[next]!
    },
  })
  const canIncrease = computed(() => index.value < STEPS.length - 1)
  const canDecrease = computed(() => index.value > 0)

  return {
    scale: computed(() => STEPS[index.value]! / 100),
    canIncrease,
    canDecrease,
    increase: () => void (canIncrease.value && index.value++),
    decrease: () => void (canDecrease.value && index.value--),
  }
}
