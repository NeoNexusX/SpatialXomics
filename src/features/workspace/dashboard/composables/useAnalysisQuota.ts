import { computed, ref, shallowRef } from 'vue'
import { ANALYSIS_LIMIT, countNonDirectProcesses } from '@/features/datasets/api/datasetApi'
import { useToast } from '@/shared/composables/useToast'
import { loadFeatureMessages, t } from '@/i18n'

/**
 * 新建分析前的数量检查。
 *
 * 规则：当前用户的非直转处理任务（直转的 `__RAW_CONVERT__` 不计）达到
 * ANALYSIS_LIMIT 个时弹出全局提醒框，提示用户及时删除。只提醒、不拦截：
 * 在提醒框里点「继续」仍然进入创建分析页，点「取消」留在当前页面。
 * 数量在进入路由时实时查询，用户删除任务后再次进入就不再提醒。
 *
 * 查询失败时仍然拦截并提示：这是改造前就有的行为，无法确认数量时不放行；
 * 原始错误只进 console，界面上只显示一句本地化提示。
 *
 * checking / analysisCount / reminderTarget 放在模块级：工作台按钮的 loading 状态、
 * 路由守卫和全局提醒框共用同一份状态，避免各查一次、各存一份。
 */
const checking = ref(false)
const analysisCount = ref(0)
const { showToast } = useToast()
/** 进行中的检查；并发入口（守卫 / 按钮）复用同一请求。 */
let inflight: Promise<AnalysisQuotaResult> | null = null

export interface AnalysisQuotaResult {
  /** 是否已达到提醒数量 */
  overLimit: boolean
  /** 已统计到的非直转任务数（封顶为 ANALYSIS_LIMIT）；查询失败时为 0 */
  count: number
  /** 是否因为查询失败而拦截 */
  failed: boolean
}

/**
 * 本模块的文案都在 workspace 语言包里，而它随路由懒加载、晚于路由守卫；
 * 守卫中止导航后不会再有人加载它，所以用之前先确保已加载。
 */
function loadMessages() {
  return loadFeatureMessages('workspace')
}

/** 查询一次数量，供路由守卫和工作台按钮共用；并发调用复用同一个请求。 */
export function inspectAnalysisQuota(): Promise<AnalysisQuotaResult> {
  if (inflight) return inflight

  checking.value = true
  inflight = (async (): Promise<AnalysisQuotaResult> => {
    try {
      const count = await countNonDirectProcesses(ANALYSIS_LIMIT)
      analysisCount.value = count
      return { overLimit: count >= ANALYSIS_LIMIT, count, failed: false }
    } catch (e) {
      // 清掉可能残留的旧计数，守卫据此只提示查询失败、不误报达到提醒数量。
      analysisCount.value = 0
      console.error('Failed to check analysis quota:', e)
      await loadMessages()
      showToast(t('workspace.dashboard.analysisCheckFailed'), 'error')
      return { overLimit: false, count: 0, failed: true }
    } finally {
      checking.value = false
      inflight = null
    }
  })()

  return inflight
}

/** 布尔版：数量未达提醒线（且查询成功）时为 true。保留原有调用方式。 */
export async function checkAnalysisQuota(): Promise<boolean> {
  const result = await inspectAnalysisQuota()
  return !result.failed && !result.overLimit
}

// ---- 数量提醒框 ----
// 提醒框全局挂载（App.vue）：导航栏链接、工作台按钮、直接输入 URL 都会触发，
// 它不属于工作台页面。非空即提醒框打开，值是用户原本要去的页面。
const reminderTarget = shallowRef<string | null>(null)
/** 用户在提醒框里点了「继续」：放行紧接着的那一次路由检查 */
let passNextCheck = false

/** 路由守卫调用：达到提醒数量时打开提醒框，记下没走成的那次导航。 */
export function remindOverLimit(target: string) {
  reminderTarget.value = target
}

/** 提醒框的「继续」：关掉提醒框，返回要重新导航的目标并留下一次性放行标记。 */
export function acceptReminder(): string | null {
  const target = reminderTarget.value
  reminderTarget.value = null
  if (target) passNextCheck = true
  return target
}

/** 提醒框的「取消」：只关掉提醒框，用户留在当前页面。 */
export function dismissReminder() {
  reminderTarget.value = null
}

/** 路由守卫调用：消费放行标记，只对紧接着的一次导航有效。 */
export function consumeReminderPass(): boolean {
  const pass = passNextCheck
  passNextCheck = false
  return pass
}

export function loadAnalysisQuotaMessages() {
  return loadMessages()
}

export function useAnalysisQuota() {
  return {
    checking,
    analysisCount,
    /** 提醒框是否打开 */
    reminderOpen: computed(() => reminderTarget.value !== null),
    limit: ANALYSIS_LIMIT,
    check: checkAnalysisQuota,
    acceptReminder,
    dismissReminder,
  }
}
