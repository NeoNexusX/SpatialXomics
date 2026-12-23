import type { MarkdownDocument, Node } from 'comark'
import type { Locale } from '@/i18n'

interface Clause {
  no: string
  title: string
  nodes: Node[]
}

// 由 vite.config.ts 的 contentMarkdown 插件在构建时解析
const docs = import.meta.glob<MarkdownDocument>('../content/*.md', {
  eager: true,
  import: 'default',
})

/** 按「## 5. 标题」切成条款；第一条之前是权限一览表 */
export function getLicense(locale: Locale) {
  const { frontmatter, nodes } = docs[`../content/${locale}.md`]!
  const overview: Node[] = []
  const clauses: Clause[] = []
  for (const node of nodes) {
    const heading = node[0] === 'h2' && /^(\d+)\. (.+)$/.exec(String(node[2]))
    if (heading) clauses.push({ no: heading[1]!, title: heading[2]!, nodes: [] })
    else (clauses[clauses.length - 1]?.nodes ?? overview).push(node)
  }
  const { title, effective, summary } = frontmatter as Record<string, string>
  return { title, effective, summary, overview, clauses }
}
