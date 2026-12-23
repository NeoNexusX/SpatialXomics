/**
 * useConnection：ctx.connection 的 Vue 桥（模块级单例）。
 *
 * form 是连接设置的草稿，放在模块级：切走视图再回来，填到一半的内容还在。
 */

import { computed, reactive, ref } from 'vue'
import { createGlobalState } from '@vueuse/core'
import type { ResolvedConnection, ResolvedEndpoint } from '../plugins/connection'
import {
  endpointKey,
  loadConnectionConfig,
  resolveConnection,
  resolveEndpoint,
  type ConnectionConfig,
} from '../plugins/connection'
import { whenAgentReady } from '../bootstrap'

const settings = ref<ConnectionConfig>(loadConnectionConfig())
const form = reactive<ConnectionConfig>({ ...settings.value })

const active = computed<ResolvedConnection | null>(() => resolveConnection(settings.value))
const formEndpoint = computed<ResolvedEndpoint | null>(() => resolveEndpoint(form))

const bind = createGlobalState(() => {
  whenAgentReady()
    .then((ctx) => {
      ctx.on('connection/changed', () => {
        settings.value = ctx.connection.settings()
      })
    })
    // 启动失败由 useAgent 报告
    .catch(() => {})
})

export function useConnection() {
  bind()

  async function save(next: ConnectionConfig): Promise<void> {
    const { connection } = await whenAgentReady()
    connection.save(next)
  }

  /** 获取列表只保存新端点。当前选中的模型可能只是待重测的草稿。 */
  async function saveEndpoint(): Promise<void> {
    const previous = resolveEndpoint(settings.value)
    const next = formEndpoint.value
    if (!next || (previous && endpointKey(previous) === endpointKey(next))) return
    await save({ ...form, model: '' })
  }

  /** 保存当前草稿 */
  function saveForm(): Promise<void> {
    return save({ ...form })
  }

  /** 只换模型（聊天里的模型选择器用），草稿同步 */
  function selectModel(model: string): Promise<void> {
    form.model = model
    return save({ ...settings.value, model })
  }

  async function clear(): Promise<void> {
    const { connection } = await whenAgentReady()
    connection.clear()
    Object.assign(form, connection.settings())
  }

  return { settings, form, active, formEndpoint, saveEndpoint, saveForm, selectModel, clear }
}
