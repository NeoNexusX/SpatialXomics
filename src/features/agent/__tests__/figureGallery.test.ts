import { createMarkdownParser } from 'comark'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { loadCoreMessages } from '@/i18n'
import { MARKDOWN_PLUGINS } from '../components/ai-elements/markdownSyntax'
import AgentTurn from '../components/chat/AgentTurn.vue'
import type { UiChatItem } from '../plugins/session-transcript'
import MarkdownImage from '../components/ai-elements/MarkdownImage.vue'
import FigureGallery from '../components/ai-elements/FigureGallery.vue'
import { FIGURE_RESOLVER, turnFigureHandle } from '../components/ai-elements/figureResolver'
import { sessionFigures, type Session } from '../plugins/session'

vi.mock('../bootstrap', () => ({
  whenAgentReady: async () => ({ agent: { imageUrl: async (id: string) => 'blob:' + id } }),
}))
const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: MARKDOWN_PLUGINS })
const one = 'session-artifact:fig-1'
const two = 'session-artifact:fig-2'
beforeAll(async () => {
  await loadCoreMessages('en')
})

describe('assistant figure galleries', () => {
  it('discards an old clean image when streaming replaces the same gallery slot', async () => {
    let resolve!: (src: string) => void
    const loadClean = () =>
      new Promise<string>((done) => {
        resolve = done
      })
    const wrapper = mount(FigureGallery, {
      props: { figures: [{ src: 'blob:first', alt: 'A', loadClean }] },
    })
    const dialog = wrapper.get('dialog').element as HTMLDialogElement
    dialog.showModal = () => {
      dialog.open = true
    }
    await wrapper.get('.figure-open').trigger('click')
    await wrapper.get('[aria-label="Hide annotations"]').trigger('click')
    await wrapper.setProps({ figures: [{ src: 'blob:second', alt: 'B' }] })
    resolve('blob:first-clean')
    await flushPromises()
    expect(wrapper.get('dialog img').attributes('src')).toBe('blob:second')
    expect(wrapper.get('dialog a').attributes('href')).toBe('blob:second')
    wrapper.unmount()
  })

  it('keeps later images accessible when the first four are unavailable', () => {
    const wrapper = mount(FigureGallery, {
      props: {
        figures: [
          ...Array.from({ length: 4 }, () => ({ alt: 'missing' })),
          { src: 'blob:ok', alt: 'valid' },
        ],
      },
    })
    expect(wrapper.get('.figure-open img').attributes('src')).toBe('blob:ok')
    wrapper.unmount()
  })

  function overlayFigures(...sources: [string, string][]) {
    return sessionFigures({
      events: sources.map(([turnId, name], i) => ({
        type: 'message',
        turnId,
        message: {
          role: 'tool',
          name,
          attachments: [
            {
              id: 'aaaaaaaa-aaaa-aaaa-aaaa-00000000000' + i,
              label: name === 'get_kmeans' ? 'KMeans overlay' : 'UMAP overlay',
              bytes: 1,
              mime: 'image/png',
            },
          ],
        },
      })),
    } as unknown as Session)
  }

  it('preserves comparison captions and refuses a replacement with the wrong k', () => {
    const figures = overlayFigures(['turn', 'get_umap'], ['turn', 'get_kmeans'])
    figures[1]!.label = 'KMeans overlay (k=10)'
    const resolve = (alt: string) => turnFigureHandle('fig-1', alt, figures, 'turn')
    expect(resolve('KMeans (k=10)')).toBe('fig-2')
    expect(resolve('KMeans (k=5)')).toBeUndefined()
    expect(resolve('UMAP and KMeans')).toBe('fig-1')
    expect(resolve('Overlay')).toBe('fig-1')
  })

  it('pairs swapped overlay references with the current turn’s tools before deduplication', async () => {
    const figures = overlayFigures(
      ['older', 'get_kmeans'],
      ['turn', 'get_umap'],
      ['turn', 'get_kmeans'],
    )
    const message: UiChatItem = {
      id: 'turn',
      role: 'assistant',
      content: '',
      pending: true,
      parts: [
        {
          type: 'text',
          text:
            '![KMeans 聚类叠加](' +
            two +
            ')\n![UMAP](session-artifact:fig-3)\n![重复](' +
            two +
            ')',
        },
      ],
    }
    const wrapper = mount(AgentTurn, { props: { message, canRetry: false, figures } })
    const check = async () => {
      await vi.waitFor(() =>
        expect(wrapper.findAll('figure img').map((img) => img.attributes('src'))).toEqual([
          'blob:' + figures[2]!.id,
          'blob:' + figures[1]!.id,
        ]),
      )
    }
    await check()
    await wrapper.setProps({ message: { ...message, pending: false } })
    await check()
    wrapper.unmount()
  })

  it('never substitutes a past or ambiguous cluster map when only UMAP was cited', async () => {
    const figures = overlayFigures(['older', 'get_kmeans'], ['turn', 'get_umap'])
    const message: UiChatItem = {
      id: 'turn',
      role: 'assistant',
      content: '',
      parts: [{ type: 'text', text: '![K-Means 聚类](' + two + ')\n![UMAP](' + two + ')' }],
    }
    const wrapper = mount(AgentTurn, { props: { message, canRetry: false, figures } })
    const check = async () => {
      await vi.waitFor(() => expect(wrapper.findAll('figure')).toHaveLength(2))
      await flushPromises()
      expect(wrapper.findAll('figure img').map((img) => img.attributes('alt'))).toEqual(['UMAP'])
    }
    await check()
    await wrapper.setProps({
      figures: overlayFigures(
        ['older', 'get_kmeans'],
        ['turn', 'get_umap'],
        ['turn', 'get_kmeans'],
        ['turn', 'get_kmeans'],
      ),
    })
    await check()
    wrapper.unmount()
  })

  it('groups adjacent standalone figures across line breaks and paragraphs only', async () => {
    const { nodes } = await parse(
      '![A](' + one + ')\n![B](' + two + ')\n\n![C](' + one + ')\n\nText\n\n![D](' + two + ')',
    )
    expect(nodes).toHaveLength(3)
    expect(nodes[0]).toMatchObject([
      'img',
      {
        group: [
          { src: one, alt: 'A' },
          { src: two, alt: 'B' },
          { src: one, alt: 'C' },
        ],
      },
    ])
    expect(nodes[2]).toMatchObject(['img', { group: [{ src: two, alt: 'D' }] }])
    const other = await parse(
      'see ![A](' + one + ')\n\n    ![B](' + two + ')\n\n![C](https://example.org/image.png)',
    )
    expect(JSON.stringify(other.nodes)).not.toContain('"group"')
  })

  it('only shows referenced final exports, once, during streaming and on history replay', async () => {
    const figures = ['region map (draft)', 'final', 'detail'].map((label, i) => ({
      label,
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-00000000000' + i,
      bytes: 1,
      mime: 'image/png',
    }))
    const call = {
      type: 'tool',
      id: 'capture',
      name: 'operate_ion_view',
      input: {},
      state: 'done',
      preview: 'Internal capture',
    } as const
    const message: UiChatItem = {
      id: 'turn',
      role: 'assistant',
      content: '',
      pending: true,
      parts: [
        call,
        { ...call, id: 'test-export', attachments: figures.slice(0, 1) },
        { ...call, id: 'final', attachments: figures.slice(1) },
        {
          type: 'text',
          text:
            '![Location](' +
            two +
            ')\n\n![Location again](' +
            two +
            ')\n\n![Detail](session-artifact:fig-3)',
        },
        { type: 'text', text: '![Alias](session-artifact:' + figures[1]!.id + ')' },
      ],
    }
    const wrapper = mount(AgentTurn, { props: { message, canRetry: false, figures } })
    async function check() {
      await vi.waitFor(() => expect(wrapper.findAll('figure')).toHaveLength(2))
      await flushPromises()
      expect(wrapper.findAll('figure img').map((el) => el.attributes('alt'))).toEqual([
        'Location',
        'Detail',
      ])
      expect(wrapper.findAll('[data-slot="trace-line"]')).toHaveLength(0)
      expect(wrapper.text()).not.toMatch(/draft|Internal capture|Alias|again/)
    }
    await check()
    await wrapper.setProps({ message: { ...message, pending: false } })
    await check()
    await wrapper.setProps({
      message: {
        ...message,
        pending: false,
        parts: [
          { ...call, attachments: figures },
          { type: 'text', text: 'No figure needed.' },
        ],
      },
    })
    await flushPromises()
    expect(wrapper.findAll('figure')).toHaveLength(0)
    expect(wrapper.text()).toContain('No figure needed.')
    wrapper.unmount()
  })

  it('drops stale resolutions and shows only the first four tiles with a remainder count', async () => {
    let late!: (url: { src: string }) => void
    const delayed = new Promise<{ src: string }>((resolve) => {
      late = resolve
    })
    const resolve = vi.fn((id: string) =>
      id === 'fig-1' ? delayed : Promise.resolve({ src: 'blob:' + id }),
    )
    const wrapper = mount(MarkdownImage, {
      props: { src: one },
      global: { provide: { [FIGURE_RESOLVER]: resolve } },
    })
    const group = Array.from({ length: 5 }, (_, i) => ({
      src: 'session-artifact:fig-' + (i + 2),
      alt: 'view' + i,
    }))
    await wrapper.setProps({ src: two, group })
    late({ src: 'blob:old' })
    await flushPromises()
    expect(wrapper.findAll('figure')).toHaveLength(4)
    expect(wrapper.text()).toContain('+1')
    expect(wrapper.get('figure img').attributes('src')).toBe('blob:fig-2')
    expect(wrapper.html()).not.toContain('blob:old')
    wrapper.unmount()
  })
})
