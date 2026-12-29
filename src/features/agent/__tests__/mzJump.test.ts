import { Context } from '@deepseek-ai/cordis'
import { mount } from '@vue/test-utils'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { i18n, loadCoreMessages } from '@/i18n'
import { pageActions, registerPageActions } from '../bridge/pageActions'
import { SystemPrompt } from '../plugins/system-prompt'
import * as mzJumpPrompt from '../plugins/mz-jump'
import AgentTurn from '../components/chat/AgentTurn.vue'
import type { UiChatItem } from '../plugins/session-transcript'

vi.mock('../bootstrap', () => ({
  whenAgentReady: async () => ({ agent: { imageUrl: async (id: string) => 'blob:' + id } }),
}))

beforeAll(async () => {
  await loadCoreMessages('en')
})

const mountTurn = (text: string) =>
  mount(AgentTurn, {
    props: {
      message: {
        id: 'm1',
        role: 'assistant',
        parts: [{ type: 'text', text }],
      } as unknown as UiChatItem,
      canRetry: false,
    },
    global: { plugins: [i18n] },
  })

describe('pageActions registry', () => {
  it('exposes the registered actions and clears them on unregister', () => {
    expect(pageActions()).toBeNull()
    const unregister = registerPageActions({ jumpToMz: async (mz) => mz })
    expect(pageActions()?.jumpToMz).toBeTypeOf('function')
    unregister()
    expect(pageActions()).toBeNull()
  })

  it('ignores a stale unregister after a newer registration', () => {
    const first = registerPageActions({ jumpToMz: async (mz) => mz })
    const second = registerPageActions({ jumpToMz: async () => 2 })
    first()
    expect(pageActions()).not.toBeNull()
    second()
    expect(pageActions()).toBeNull()
  })
})

describe('m/z jump prompt section (only present on a page that can jump)', () => {
  it('adds the marker guide when page actions exist and leaves the prompt untouched otherwise', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(mzJumpPrompt)
    const render = () =>
      ctx.systemPrompt.render({
        session: {} as never,
        binding: { datasetId: 'd', generation: 1, page: {} },
      })

    expect(render()).toBe('')
    const unregister = registerPageActions({ jumpToMz: async (mz) => mz })
    const prompt = render()
    expect(prompt).toContain('m/z -> ')
    expect(prompt).toContain('Clickable m/z')
    // 不注册新工具
    expect(pageActions()?.jumpToMz).toBeTypeOf('function')
    unregister()
    expect(render()).toBe('')
    await ctx.fiber.dispose()
  })
})

describe('m/z jumps in an assistant answer', () => {
  it('renders only explicit m/z -> markers as buttons and keeps plain m/z text plain', async () => {
    const jumpToMz = vi.fn(async (mz: number) => mz)
    const unregister = registerPageActions({ jumpToMz })
    const wrapper = mountTurn(
      'Selected m/z 760.5851 in prose.\n\nTop peaks: m/z -> 760.5851 ([M+H]+) and m/z-> 782.5670.',
    )
    await vi.dynamicImportSettled()

    const buttons = wrapper.findAll('button.mz-jump')
    expect(buttons.map((b) => b.text())).toEqual(['m/z -> 760.5851', 'm/z -> 782.5670'])
    expect(wrapper.text()).toContain('Selected m/z 760.5851 in prose.')
    // 标记原样显示，箭头保留
    expect(wrapper.text()).toContain('m/z -> 760.5851')

    await buttons[1]!.trigger('click')
    expect(jumpToMz).toHaveBeenCalledWith(782.567)

    wrapper.unmount()
    unregister()
  })

  it('falls back to plain text of the label when no page can receive the jump', async () => {
    const wrapper = mountTurn('Candidate m/z -> 760.5851 is putative.')
    await vi.dynamicImportSettled()
    expect(wrapper.findAll('button.mz-jump')).toHaveLength(0)
    expect(wrapper.text()).toBe('Candidate m/z -> 760.5851 is putative.')
    wrapper.unmount()
  })

  it('keeps the plugin idempotent across streamed re-parses', async () => {
    const unregister = registerPageActions({ jumpToMz: async (mz) => mz })
    const wrapper = mountTurn('m/z -> 760.5851 and m/z -> 782.567')
    await vi.dynamicImportSettled()
    expect(wrapper.findAll('button.mz-jump')).toHaveLength(2)
    await wrapper.setProps({
      message: {
        id: 'm1',
        role: 'assistant',
        parts: [{ type: 'text', text: 'm/z -> 760.5851 and m/z -> 782.5670 dominate.' }],
      } as unknown as UiChatItem,
    })
    await vi.dynamicImportSettled()
    expect(wrapper.findAll('button.mz-jump').map((b) => b.text())).toEqual([
      'm/z -> 760.5851',
      'm/z -> 782.5670',
    ])
    wrapper.unmount()
    unregister()
  })
})
