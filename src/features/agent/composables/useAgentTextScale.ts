/**
 * 助手面板的字号偏好。
 *
 * 面板内的字号全部从 --kawaru-fs 派生（见 features/agent/assets/shadcn-bridge.css），
 * 这里只维护一个缩放比例，由 FloatingAgent 写到 <html> 的 --agent-text-scale 上：
 * 弹层都 Teleport 到 body，写在面板元素上够不到它们。
 *
 * 档位取 style.css 里 kawaru-text-* 的百分比阶梯（75 至 150 档），
 * 每次放大/缩小走一档；默认 100，与全局基准一致。
 */

import { computed, ref } from 'vue'
import { STORAGE_KEYS } from '@/shared/config'

const STEPS = [75, 81, 87, 95, 100, 112, 125, 150] as const
const DEFAULT_INDEX = STEPS.indexOf(100)

const index = ref(DEFAULT_INDEX)
let loaded = false

/** 首次访问时读偏好。不放在模块顶层读取：测试会换一份 localStorage，模块单例要能跟着重来 */
function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  try {
    const saved = Math.round(Number(localStorage.getItem(STORAGE_KEYS.agentTextScale)))
    const found = STEPS.findIndex((step) => step === saved)
    if (found >= 0) index.value = found
  } catch {
    // 读不出来就用默认档
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEYS.agentTextScale, String(STEPS[index.value]!))
  } catch {
    // 写不进去只影响下次打开，本次会话内的缩放照常生效
  }
}

const scale = computed(() => {
  ensureLoaded()
  return STEPS[index.value]! / 100
})

/** 当前档位，例如 "100%"，用作单按钮的文案 */
const label = computed(() => {
  ensureLoaded()
  return `${STEPS[index.value]!}%`
})

/** 当前档位数值（百分比整数），菜单用它标出选中项 */
const value = computed(() => {
  ensureLoaded()
  return STEPS[index.value]!
})

/** 直接选择档位；选回 100% 等同于恢复默认，不留与默认同值的偏好记录 */
function select(next: number): void {
  const found = STEPS.indexOf(next as (typeof STEPS)[number])
  if (found < 0) return
  if (found === DEFAULT_INDEX) {
    reset()
    return
  }
  loaded = true
  index.value = found
  persist()
}

/** 回到 100%：恢复默认时删掉偏好，不留一条与默认同值的记录 */
function reset(): void {
  loaded = true
  index.value = DEFAULT_INDEX
  try {
    localStorage.removeItem(STORAGE_KEYS.agentTextScale)
  } catch {
    // 删不掉也无妨，下次读取时它仍是默认档
  }
}

/** 放大一档；已在最大档时不动 */
function increase(): void {
  ensureLoaded()
  if (index.value < STEPS.length - 1) select(STEPS[index.value + 1]!)
}

/** 缩小一档；已在最小档时不动 */
function decrease(): void {
  ensureLoaded()
  if (index.value > 0) select(STEPS[index.value - 1]!)
}

const canIncrease = computed(() => {
  ensureLoaded()
  return index.value < STEPS.length - 1
})

const canDecrease = computed(() => {
  ensureLoaded()
  return index.value > 0
})

export function useAgentTextScale() {
  return { scale, label, value, steps: STEPS, select, reset, increase, decrease, canIncrease, canDecrease }
}
