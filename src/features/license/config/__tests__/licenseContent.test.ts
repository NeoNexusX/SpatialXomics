import { describe, expect, it } from 'vitest'
import { getLicense } from '../licenseContent'

const zh = getLicense('zh-CN')
const en = getLicense('en')

describe('license content', () => {
  it('numbers the clauses 0-10 in both languages', () => {
    const numbers = Array.from({ length: 11 }, (_, i) => String(i))
    expect(zh.clauses.map((clause) => clause.no)).toEqual(numbers)
    expect(en.clauses.map((clause) => clause.no)).toEqual(numbers)
  })

  it('keeps the two languages in step, item by item', () => {
    // 每个节点的标签和子项数：译文漏了一条列表项或一行表格就对不上
    const shape = ({ overview, clauses }: typeof zh) =>
      [overview, ...clauses.map((clause) => clause.nodes)].map((nodes) =>
        nodes.map((node) => [node[0], node[0] === 'p' ? 0 : node.length]),
      )
    expect(shape(en)).toEqual(shape(zh))
  })

  it('keeps clause 5, which clauses 7 and 10 refer to, as the AI clause', () => {
    expect(zh.clauses[5]!.title).toBe('拒绝 AI 公司')
    expect(en.clauses[5]!.title).toBe('No AI companies')
  })
})
