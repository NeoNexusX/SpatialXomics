/**
 * 页面动作桥。助手的界面层调用，VizWorkbench 注册；Importing 不会加载助手运行时。
 * 只有真正改变页面的动作才放在这里，只读状态仍走 analysisContext 的 provider。
 */
import { shallowReadonly, shallowRef } from 'vue'

export interface PageActions {
  /** 切换离子图到与 m/z 最接近的峰；返回实际选中的 m/z（供调用方提示落点） */
  jumpToMz(mz: number): Promise<number>
}

const actions = shallowRef<PageActions | null>(null)

/** 当前页面上可用的动作；没有页面（或页面已卸载）时为 null */
export function pageActions(): PageActions | null {
  return actions.value
}

/** 是否有可跳转的页面。响应式，面板可以先于页面挂载 */
export function pageActionsRef() {
  return shallowReadonly(actions)
}

/** 注册页面的动作；返回注销函数。重复注册以最后一次为准 */
export function registerPageActions(value: PageActions): () => void {
  actions.value = value
  return () => {
    if (actions.value === value) actions.value = null
  }
}
