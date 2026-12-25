# 技术栈

本页记录当前前端仓库实际使用的技术、目录和脚本。模块边界见 [前端架构边界](./frontend-architecture)，助手实现见 [Agent 架构](./agent-architecture)，验证流程见 [测试与 E2E](./testing)。

## 环境要求

- Node.js `>=22.12.0`
- npm（仓库提交了 `package-lock.json`）

```bash
npm install
npm run dev
```

`npm run dev` 会同时启动 SPA（5173）和文档站（5174）；只开发应用时使用 `npm run dev:app`。

## 核心依赖

| 分类 | 当前实现 |
|---|---|
| 应用框架 | Vue 3、TypeScript、Pinia、Vue Router |
| 构建与样式 | Vite 7、Tailwind CSS 4、DaisyUI 5 |
| 图标 | Iconify，构建前抽取 `heroicons`、`simple-icons`、`lucide` 子集并离线注册；SXO-Harness 界面使用 `@lucide/vue` |
| 图表 | ECharts、`vue3-calendar-heatmap` |
| 首页动效 | GSAP（ScrollTrigger、SplitText）、Lenis 平滑滚动；只在首页的懒加载 chunk 里 |
| HTTP | Axios |
| 国际化 | `vue-i18n`（Composition 模式），语言包按命名空间拆分为 JSON 并随路由懒加载；`@intlify/unplugin-vue-i18n` 构建优化，`@intlify/eslint-plugin-vue-i18n` 检查缺失/多余 key |
| 上传 | `hash-wasm` 计算 MD5，`@zip.js/zip.js` 生成 ZIP64，`ali-oss` 分片上传 |
| Zarr | `zarrita` 解析 Zarr v3，`zstddec` 解压，`p-queue` 控制并发；从 CDN 按对象读取，不发 Range 请求；兼容 MassFlow layout 1.0/1.1 |
| PubChem | 注释结果的化合物查询 |
| 聚类 | 后端生成 UMAP；浏览器通过 `ml-kmeans` 在 UMAP embedding 上计算 KMeans |
| 注释 | 无第三方依赖：元素与加合物质量表在 `src/shared/chem`；浏览器端（Worker）完成特征峰匹配、质量 / 加合适配度 / 空间（METASPACE 混乱度 + 同分子共定位）打分与 target-decoy FDR |
| 其他 | `i18n-iso-countries` 提供国家/地区数据 |
| 文档与测试 | VitePress、Vitest、Playwright |
| 规范 | ESLint 9 flat config、Prettier |
| SXO-Harness | `@deepseek-ai/cordis` 插件运行时（工具循环、技能、连接与模型管理）；模型通信：Anthropic 官方 TypeScript SDK（`@anthropic-ai/sdk`），协议为 `/v1/messages`，只用通过多模态测试的模型；会话与图片存本机 OPFS，导出为 ZIP（`fflate` 按需加载）；联网搜索支持端点服务端 `web_search` 与 Exa 托管的 MCP（`exa_web_search`）；界面：shadcn-vue AI Elements（`reka-ui`、`@comark/vue`、`shiki`，公式用 `katex` 按需加载） |

密码按表单值通过 HTTPS 提交，访问令牌由 `src/shared/auth` 管理并保存在 `localStorage`。

精确版本以根目录 `package.json` 和 `package-lock.json` 为准。

## 目录结构

```text
src/
├── app/                  # App 外壳和全局入口组件
├── assets/               # 主题与全局样式
├── features/             # 业务模块：agent、auth、collections、databases、datasets、home、upload、users、vizworkbench、workspace
├── i18n/                 # vue-i18n 实例、类型定义和 locales/{locale}/{ns}.json 语言包
├── router/               # 路由与守卫
├── services/             # Zarr（含 HTTP 读取客户端）、聚类和 PubChem 等跨模块服务
├── shared/               # HTTP、认证、指令、通用组件/composable/config/types
├── views/                # 路由页面，负责组装 feature
└── workers/              # 上传 ZIP/MD5 Worker
```

`vizworkbench` 还在 `src/features/vizworkbench/utils/` 下维护注释 CSV 和 KMeans Worker；Worker 靠近所属 feature，不要求全部放到根 `workers/`。

## 常用脚本

| 命令 | 作用 |
|---|---|
| `npm run dev` | 并行启动 SPA 和文档站 |
| `npm run dev:app` | 只启动 SPA |
| `npm run build` | 并行执行类型检查和 Vite 生产构建，输出 `dist/` |
| `npm run preview` | 预览 SPA 生产构建 |
| `npm run type-check` | Vue/TypeScript 类型检查 |
| `npm run lint` / `lint:check` | ESLint 自动修复 / 只检查 |
| `npm run format` / `format:check` | 仅格式化/检查 `src/` |
| `npm run test:unit` / `test:unit:run` | Vitest watch / 单次运行 |
| `npm run test:e2e` | 默认 Playwright 项目（不含 WebKit），真实后端组需要账号 |
| `npm run test:e2e:offline` | Chromium 和 Firefox 固定响应回归，无需后端与密钥 |
| `npm run check` | 并行执行类型检查、lint 和单元测试 |
| `npm run icons:bundle` | 重新生成离线图标 bundle |
| `npm run docs:dev` / `docs:build` / `docs:preview` | 开发、构建、预览文档站 |
| `npm run docs:type-check` | 检查 VitePress 配置和主题类型 |

## 配置与部署

- Vite 环境文件只有 `env/.env`（本地 dev、`vite preview` 和镜像构建共用），本地覆盖用 `env/.env.development.local`。运行时业务配置由 `public/config.json` 提供，在应用挂载前加载。测试服与正式服构建相同，差异只写两处：浏览器侧（OSS 预览图域名、上传加速域名）在 `env/config.prod.overrides.json`，nginx 转发目标（如 `REFDB_URL`）在部署 workflow 的 `env` 块。
- `config.json` 可配置站点名称、导航与悬浮按钮、分页、验证码、Zarr 读取参数等全站设置。SXO-Harness 没有独立开关：悬浮按钮的 `toggle-ai` 入口走通用 `active` / `requireAuth` / `desktopOnly` 规则，当前对电脑上的已登录用户开启；`desktopOnly` 按设备判断，手机和平板不显示，与窗口宽度无关。对话需要提供 `/v1/messages` 的端点：可以是部署级默认（`VITE_LLM_PROXY_URL` / `VITE_LLM_API_KEY` / `VITE_LLM_MODEL`），也可以由用户在连接设置里填写地址和密钥，再选一个通过多模态测试的模型。两者皆无时，面板会直接落在连接设置。联网搜索支持端点服务端 `web_search`（`web_search_20250305`）与 Exa 托管的 MCP（`exa_web_search`），后者可用 `VITE_EXA_API_KEY` 提高额度，留空走匿名额度。`VITE_LLM_API_KEY` 和 `VITE_EXA_API_KEY` 都会打进前端包，只能放受限的子 key，不要放官方主 key。
- 首页展示内容（Hero 文案与配图、团队、联系信息、提交热力图）拆在 `public/content.json`，由 `/` 路由在进入首页时加载，与首页 chunk 并行；这样它的体积不会压在全站启动的关键路径上。取不到时首页降级为不显示这些区块，不影响其他页面。
- SXO-Harness 的实时官方 KEGG 工具请求同源 `/kegg-rest/`，由 Vite（开发和 `vite preview`）或 nginx（Docker 部署）转发到 `https://rest.kegg.jp/`。新 `sxo_kegg_*` 与 `sxo_hmdb_lookup` 经同源 `/sxo-refdb/` 访问 Kawaru RefDB（服务器上由部署 workflow 的 `REFDB_URL` 指定，本地由 `VITE_REFDB_URL` 指定）；分别返回 KEGG JSON、HMDB XML 和通路 PNG。自定义托管必须配置这两条转发。快照无条目、404、503 和接口失败都不能当作生物学不存在。
- 上传表单的下拉选项与 ion source 必填规则不再走 JSON，已编译进代码（`datasetMetadata.ts` / `ionSourceRules.ts`），随路由 chunk 长缓存，修改后需重新构建。
- `test` 分支先执行 `npm run check` 和文档构建，再运行 Chromium 和 Firefox 的 E2E：无需 secrets 的离线回归、需要账号的真实后端测试和中文冒烟。
- 推送 `dev` 或 `main` 会分别触发对应部署 workflow。Docker 多阶段构建同时生成 `dist/` 和 `dist-docs/`，Nginx 在 `/docs/` 提供文档站。

私有配置值是否提交由仓库策略决定；前端 `VITE_*`、`public/config.json` 和 `public/content.json` 最终都会进入浏览器，不能作为真正的服务端秘密。
