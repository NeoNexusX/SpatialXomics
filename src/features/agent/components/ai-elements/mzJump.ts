/**
 * 把模型显式输出的跳转标记 `m/z -> 760.5851` 改写为 mz 节点。
 * 按钮显示为 `m/z 760.5851`（去掉 `->`），整体可点。
 *
 * 只认标记，不做自然语言数值识别：
 * - 标记只在 `pageActions()` 可用时通过 systemPrompt 告知模型；
 * - 普通 `m/z 760.5851`、表格裸数字等一律保持纯文本；
 * - 行内代码里恰好只是一个标记（模型常加反引号）也转；代码块、链接、图片里不转；
 * - 已转换的 mz 节点不再递归（流式复用节点，必须幂等）。
 */
import type { Node } from 'comark'

export const MZ_NODE_TAG = 'mz'
/**
 * 标记：`m/z -> 760.5851`，`m/z` 可省（模型常在表格里写成 `-> 166.0839`）。
 * 数值要求 ≥2 位整数或带小数，避免把「A -> B」这类普通箭头当 m/z；
 * 省 m/z 时箭头前不能紧贴字母数字（排除 `x->1` 这类代码片段）。只吃掉标记和数值，后面的句点/单位原样保留
 */
const VALUE = /(\d{2,}(?:\.\d+)?|\d{1,}\.\d+)/
/** 省略 m/z 时，箭头前不能紧贴字母数字/斜杠，也不能是「数字 空格」（m/z 700 -> 800 这种区间写法） */
const MARKER = new RegExp(String.raw`(?:\bm\/z\s*->|(?<![\w/])(?<!\d\s)->)\s*${VALUE.source}`, 'g')
const SKIP = new Set(['pre', 'a', 'img', MZ_NODE_TAG])

type Element = [string, Record<string, unknown>, ...Node[]]

function isElement(node: Node): node is Element {
  return Array.isArray(node) && typeof node[0] === 'string'
}

function splitMarkers(text: string): Node[] {
  if (!text.includes('->')) return [text]
  const out: Node[] = []
  let cursor = 0
  for (const match of text.matchAll(MARKER)) {
    const value = match[1]!
    const start = match.index
    const end = start + match[0].length
    if (start > cursor) out.push(text.slice(cursor, start))
    out.push([MZ_NODE_TAG, { mz: value }, value])
    cursor = end
  }
  if (cursor < text.length) out.push(text.slice(cursor))
  return out.length ? out : [text]
}

/** 行内代码里若恰好只是一个标记（模型常给标记加反引号），也转成按钮；其他代码保持原样 */
const CODE_MARKER = new RegExp(String.raw`^\s*(?:\bm\/z\s*)?->\s*${VALUE.source}\s*$`)

function transformChildren(children: readonly Node[]): Node[] {
  const out: Node[] = []
  for (const child of children) {
    if (typeof child === 'string') {
      out.push(...splitMarkers(child))
      continue
    }
    if (!isElement(child) || SKIP.has(child[0])) {
      out.push(child)
      continue
    }
    if (child[0] === 'code') {
      const text = child.slice(2).join('')
      const match = CODE_MARKER.exec(text)
      if (match) {
        out.push([MZ_NODE_TAG, { mz: match[1]! }, match[1]!])
        continue
      }
    }
    out.push([child[0], child[1], ...transformChildren(child.slice(2) as Node[])])
  }
  return out
}

/** 原地改写；流式渲染复用上帧节点时，已有 mz 节点在 SKIP 里，不会二次包装 */
export function linkMzValues(nodes: Node[]): void {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    if (!isElement(node) || SKIP.has(node[0])) continue
    nodes[i] = [node[0], node[1], ...transformChildren(node.slice(2) as Node[])]
  }
}

export function mzPost({ tree }: { tree: { nodes: Node[] } }): void {
  linkMzValues(tree.nodes)
}
