import { describe, expect, it } from 'vitest'
import { createMarkdownParser } from 'comark'
import { linkMzValues, MZ_NODE_TAG, type Node } from '../mzJump'
import { MARKDOWN_PLUGINS } from '../markdownSyntax'

function parse(markdown: string): Promise<Node[]> {
  const parser = createMarkdownParser({
    registerDefaultPlugins: false,
    plugins: MARKDOWN_PLUGINS,
  })
  return parser(markdown).then((doc) => doc.nodes)
}

function mzValues(nodes: Node[]): string[] {
  const out: string[] = []
  const walk = (node: Node) => {
    if (typeof node === 'string' || !Array.isArray(node)) return
    if (node[0] === MZ_NODE_TAG) {
      out.push(String((node[1] as { mz: string }).mz))
      return
    }
    for (const child of node.slice(2)) walk(child as Node)
  }
  nodes.forEach(walk)
  return out
}

describe('m/z jump markers', () => {
  it('converts the explicit m/z -> marker into a single mz node and hides the prefix', async () => {
    const nodes = await parse('Top ion: m/z -> 760.5851 ([M+H]+).')
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual(['760.5851'])
    expect(JSON.stringify(nodes)).toBe(
      JSON.stringify([
        ['p', {}, 'Top ion: ', ['mz', { mz: '760.5851' }, '760.5851'], ' ([M+H]+).'],
      ]),
    )
  })

  it('leaves ordinary m/z mentions, adduct numbers and bare table numbers as plain text', async () => {
    const nodes = await parse(
      [
        'Detected m/z 760.5851 and [M+H]+ 885.7.',
        '',
        '| Ion | m/z |',
        '|---|---|',
        '| PC(32:0) | 760.5851 |',
      ].join('\n'),
    )
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual([])
  })

  it('handles multiple markers in one paragraph, lists and emphasis', async () => {
    const nodes = await parse(
      '- **m/z -> 760.5851**\n- m/z-> 782.5670\n\nMixed m/z 999.1 and m/z -> 885.7.',
    )
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual(['760.5851', '782.5670', '885.7'])
  })

  it('does not convert markers inside code blocks, pre or links', async () => {
    const nodes = await parse('```text\nm/z -> 760.5851\n```\n\n[m/z -> 782.567](https://hmdb.ca)')
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual([])
  })

  it('converts a marker that the model wrapped in backticks, but leaves other inline code alone', async () => {
    const nodes = await parse(
      '判定：`m/z -> 217.0496`、`m/z -> 239.0316`；参见 `get_ion(mz=239.0316)` 与 `x -> 1`。',
    )
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual(['217.0496', '239.0316'])
    const codeLeft = JSON.stringify(nodes).match(/"code"/g)?.length ?? 0
    expect(codeLeft).toBe(2)
  })

  it('is idempotent when comark reuses transformed nodes during streaming', async () => {
    const nodes = await parse('m/z -> 760.5851')
    linkMzValues(nodes)
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual(['760.5851'])
    expect(JSON.stringify(nodes)).toBe(
      JSON.stringify([['p', {}, ['mz', { mz: '760.5851' }, '760.5851']]]),
    )
  })

  it('keeps the trailing punctuation outside the button and tolerates mid-stream decimals', async () => {
    // 流式刚到「760.」时先显示整数部分按钮 + 原文句点，下一位小数到达后整段重渲染
    const half = await parse('Peak m/z -> 760.')
    linkMzValues(half)
    expect(mzValues(half)).toEqual(['760'])
    expect(JSON.stringify(half)).toBe(
      JSON.stringify([['p', {}, 'Peak ', ['mz', { mz: '760' }, '760'], '.']]),
    )
  })

  it('converts a marker that ends a sentence with a full stop or a Chinese period', async () => {
    const en = await parse('The peak was m/z -> 885.7.')
    linkMzValues(en)
    expect(mzValues(en)).toEqual(['885.7'])
    const zh = await parse('主峰为 m/z -> 760.5851。')
    linkMzValues(zh)
    expect(mzValues(zh)).toEqual(['760.5851'])
  })

  it('accepts the bare arrow form the model writes inside tables (m/z omitted)', async () => {
    const nodes = await parse(
      [
        '| Adduct | Fragments |',
        '|---|---|',
        '| [M+H]+ | -> 166.0839, -> 182.0577, -> 144.1020 |',
      ].join('\n'),
    )
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual(['166.0839', '182.0577', '144.1020'])
  })

  it('does not treat ordinary arrows or code-like fragments as markers', async () => {
    const nodes = await parse('Pathway A -> B, conversion x->1, and m/z 700 -> 800 range.')
    linkMzValues(nodes)
    expect(mzValues(nodes)).toEqual([])
  })
})
