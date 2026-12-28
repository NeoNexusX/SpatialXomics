import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vitepress'

// ============================================================
// VitePress 文档站配置（i18n）
//   - 与前端 SPA 共用同一仓库 / 同一 nginx
//   - 产物为纯静态文件，构建输出到项目根 dist-docs/，
//     由 docker/Dockerfile 拷贝到 nginx 的 /docs 路径下
//   - base 必须与 docker/nginx.conf.template 的 location /docs/ 对齐
//
//   层级：语言（最高） → 分类（dev / ...） → 文档
//     docs/zh/dev/*.md  → 默认语言 简体中文，URL 去掉 /zh 前缀
//     docs/en/dev/*.md  → English，URL 带 /en 前缀
// ============================================================

const REPO = 'https://github.com/NeoNexusX/SpatialXomics'
const diagramFile = (file: string) => new URL(`../archit_image/${file}`, import.meta.url)
const YEAR = new Date().getFullYear()
// 正式服只发布用户指南（deploy-main.yml 传入）：不生成开发文档，导航、侧边栏和搜索里也没有
const GUIDE_ONLY = process.env.DOCS_GUIDE_ONLY === '1'

const en = {
  nav: [
    { text: 'Guide', link: '/en/guide/getting-started' },
    { text: 'Development', link: '/en/dev/tech-stack' },
  ],
  sidebar: {
    '/en/guide/': [
      {
        text: 'Guide',
        items: [
          { text: 'Getting Started', link: '/en/guide/getting-started' },
          { text: 'Account Management', link: '/en/guide/account-management' },
          { text: 'Finding Datasets', link: '/en/guide/finding-datasets' },
          { text: 'Collections', link: '/en/guide/collections' },
          { text: 'Dataset Overview', link: '/en/guide/dataset-overview' },
          { text: 'Data Visualization', link: '/en/guide/data-visualization' },
          { text: 'Data Annotation', link: '/en/guide/data-annotation' },
          { text: 'Visualization Toolbox', link: '/en/guide/visualization-toolbox' },
          { text: 'SXO-Harness Agent', link: '/en/guide/sxo-harness' },
          { text: 'Database', link: '/en/guide/database' },
          { text: 'Upload Data', link: '/en/guide/upload-data' },
          { text: 'Dataset Analysis', link: '/en/guide/dataset-analysis' },
          { text: 'Workspace', link: '/en/guide/workspace' },
          { text: 'Navigation', link: '/en/guide/navigation' },
        ],
      },
    ],
    '/en/dev/': [
      {
        text: 'Development',
        items: [
          { text: 'Tech Stack', link: '/en/dev/tech-stack' },
          { text: 'Frontend Architecture', link: '/en/dev/frontend-architecture' },
          { text: 'Agent Architecture', link: '/en/dev/agent-architecture' },
          { text: 'Testing and E2E', link: '/en/dev/testing' },
          { text: 'Icon Guidelines', link: '/en/dev/icon-guidelines' },
          { text: 'Documentation Maintenance', link: '/en/dev/doc-maintenance' },
        ],
      },
    ],
  },
  // 「在 GitHub 上编辑此页」链接（:path 会替换成源文件相对路径）
  editLink: {
    pattern: `${REPO}/edit/main/docs/:path`,
    text: 'Edit this page on GitHub',
  },
  lastUpdated: { text: 'Last Updated' },
  footer: { copyright: `Copyright © ${YEAR} @Bionet Team` },
}

const zh = {
  nav: [
    { text: '指南', link: '/guide/getting-started' },
    { text: '开发', link: '/dev/tech-stack' },
  ],
  sidebar: {
    '/guide/': [
      {
        text: '指南',
        items: [
          { text: '快速开始', link: '/guide/getting-started' },
          { text: '账户管理', link: '/guide/account-management' },
          { text: '查找数据集', link: '/guide/finding-datasets' },
          { text: '数据集合', link: '/guide/collections' },
          { text: '数据集总览', link: '/guide/dataset-overview' },
          { text: '数据可视化', link: '/guide/data-visualization' },
          { text: '数据注释', link: '/guide/data-annotation' },
          { text: '可视化工具箱', link: '/guide/visualization-toolbox' },
          { text: 'SXO-Harness 助手', link: '/guide/sxo-harness' },
          { text: '数据库', link: '/guide/database' },
          { text: '上传数据集', link: '/guide/upload-data' },
          { text: '数据集分析', link: '/guide/dataset-analysis' },
          { text: '工作台', link: '/guide/workspace' },
          { text: '导航说明', link: '/guide/navigation' },
        ],
      },
    ],
    '/dev/': [
      {
        text: '开发',
        items: [
          { text: '技术栈', link: '/dev/tech-stack' },
          { text: '前端架构边界', link: '/dev/frontend-architecture' },
          { text: 'Agent 架构', link: '/dev/agent-architecture' },
          { text: '测试与 E2E', link: '/dev/testing' },
          { text: '图标使用规范', link: '/dev/icon-guidelines' },
          { text: '文档维护', link: '/dev/doc-maintenance' },
        ],
      },
    ],
  },
  editLink: {
    pattern: `${REPO}/edit/main/docs/:path`,
    text: '在 GitHub 上编辑此页',
  },
  lastUpdated: { text: '最后更新于' },
  docFooter: { prev: '上一页', next: '下一页' },
  outline: { label: '本页目录' },
  sidebarMenuLabel: '菜单',
  returnToTopLabel: '返回顶部',
  langMenuLabel: '切换语言',
  darkModeSwitchLabel: '外观',
  lightModeSwitchTitle: '切换到浅色模式',
  darkModeSwitchTitle: '切换到深色模式',
  skipToContentLabel: '跳到正文',
  footer: { copyright: `版权所有 © ${YEAR} @Bionet Team` },
}

/** 只发布指南时，去掉指向开发文档的导航和侧边栏 */
function published<T extends { nav: { link: string }[]; sidebar: object }>(theme: T) {
  if (!GUIDE_ONLY) return theme
  const keep = (path: string) => !path.includes('/dev/')
  return {
    ...theme,
    nav: theme.nav.filter((item) => keep(item.link)),
    sidebar: Object.fromEntries(Object.entries(theme.sidebar).filter(([path]) => keep(path))),
  }
}

export default defineConfig({
  base: '/docs/',          // 部署在站点的 /docs/ 子路径下
  outDir: '../dist-docs',  // 输出到项目根 dist-docs（供 Dockerfile 拷贝）
  title: 'SpatialXomics',
  description: 'SpatialXomics 项目文档',
  // 简体中文为默认语言：源文件放 zh/，URL 去掉 /zh 前缀（服务于 /docs/）
  rewrites: { 'zh/:rest*': ':rest*' },
  srcExclude: GUIDE_ONLY ? ['*/dev/**'] : [],
  // ignoreDeadLinks 保持默认 false：死链即构建失败，靠修链接保证文档质量
  // 豁免 SPA 路由路径：/mydatasets 和 /datasets 是前端路由，非文档页面
  ignoreDeadLinks: [/^\/mydatasets/, /^\/datasets/],
  lastUpdated: true,       // 启用「最后更新时间」（读取 git 提交时间）
  vite: {
    plugins: [
      {
        name: 'arch-diagrams',
        enforce: 'pre',
        // 名字写错要让构建失败：组件在服务端渲染时抛错只会打日志，构建照样成功
        transform(code, id) {
          if (!id.endsWith('.md')) return
          for (const [, name] of code.matchAll(/<ArchDiagram\b[^>]*\bname="([^"]+)"/g)) {
            if (!existsSync(diagramFile(`${name}.html`))) this.error(`Unknown architecture diagram: ${name}`)
          }
        },
        // 开发服务器把 .html 请求都当成文档页面，架构图要原样返回。
        // 构建时不需要：ArchDiagram 的 ?url 导入会把它们输出到 assets/。
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const [path, query = ''] = (req.url ?? '').split('?')
            const name = path!.match(/\/archit_image\/([\w.-]+\.html)$/)?.[1]
            // ?url、?import 是 Vite 自己的模块请求，要继续交给它
            if (!name || /\b(url|import)\b/.test(query)) return next()
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(readFileSync(diagramFile(name)))
          })
        },
      },
    ],
  },
  markdown: {
    // 提示容器(::: tip/warning/danger/details)、代码导入(<<< @/path)、
    // emoji(:tada:)、目录([[toc]]) 均为 VitePress 默认开启，无需额外配置
  },
  // 站点级共享主题配置（各 locale 的 themeConfig 会在此基础上合并）
  themeConfig: {
    // 站内全文搜索：纯前端，无需后端服务
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: '搜索', buttonAriaLabel: '搜索' },
              modal: {
                noResultsText: '没有找到结果',
                resetButtonTitle: '清除',
                displayDetails: '显示详情',
                backButtonTitle: '返回',
                footer: { selectText: '打开', navigateText: '切换', closeText: '关闭' },
              },
            },
          },
        },
      },
    },
    socialLinks: [{ icon: 'github', link: REPO }],
  },
  locales: {
    root: { label: '简体中文', lang: 'zh-CN', themeConfig: published(zh) },
    en: { label: 'English', lang: 'en', link: '/en/', themeConfig: published(en) },
  },
})
