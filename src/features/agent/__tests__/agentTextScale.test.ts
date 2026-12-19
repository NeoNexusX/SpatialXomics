import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n, loadCoreMessages } from '@/i18n'
import { STORAGE_KEYS } from '@/shared/config'
import AgentHeader from '../components/AgentHeader.vue'
import TextScaleControl from '../components/ai-elements/TextScaleControl.vue'
import { useAgentTextScale } from '../composables/useAgentTextScale'

const mountControl = () => mount(TextScaleControl, { global: { plugins: [i18n] } })

beforeAll(() => loadCoreMessages('en'))

beforeEach(() => {
  localStorage.clear()
  useAgentTextScale().reset()
  document.documentElement.style.removeProperty('--agent-text-scale')
})
afterEach(() => localStorage.clear())

describe('panel text scale', () => {
  it('walks one kawaru tier per click and disables the buttons at the ends', async () => {
    const control = mountControl()
    const inc = () => control.get('button[aria-label="Increase text size"]')
    const dec = () => control.get('button[aria-label="Decrease text size"]')
    const { value } = useAgentTextScale()

    expect(value.value).toBe(100)

    await inc().trigger('click')
    expect(value.value).toBe(112)
    expect(localStorage.getItem(STORAGE_KEYS.agentTextScale)).toBe('112')

    await dec().trigger('click')
    await dec().trigger('click')
    expect(value.value).toBe(95)
    expect(localStorage.getItem(STORAGE_KEYS.agentTextScale)).toBe('95')

    // 走回 100% 等同于恢复默认：清掉偏好，不留与默认同值的记录
    await inc().trigger('click')
    expect(value.value).toBe(100)
    expect(localStorage.getItem(STORAGE_KEYS.agentTextScale)).toBeNull()

    // 顶到最大档后放大按钮禁用，再点也不动
    for (let i = 0; i < 4; i++) await inc().trigger('click')
    expect(value.value).toBe(150)
    expect(inc().attributes('disabled')).toBeDefined()
    await inc().trigger('click')
    expect(value.value).toBe(150)

    control.unmount()
  })

  it('puts the controls in the chat header and leaves the connection view alone', () => {
    const chat = mount(AgentHeader, {
      props: { view: 'chat', canStartNew: true, busy: false },
      global: { plugins: [i18n], stubs: { ConversationMenu: true } },
    })
    expect(chat.find('button[aria-label="Increase text size"]').exists()).toBe(true)
    expect(chat.find('button[aria-label="Decrease text size"]').exists()).toBe(true)

    const connection = mount(AgentHeader, {
      props: { view: 'connection', canStartNew: true, busy: false },
      global: { plugins: [i18n], stubs: { ConversationMenu: true } },
    })
    expect(connection.find('button[aria-label="Increase text size"]').exists()).toBe(false)
    expect(connection.find('button[aria-label="Decrease text size"]').exists()).toBe(false)
  })
})