<script setup>
import ArchDiagram from '../../.vitepress/theme/ArchDiagram.vue'
</script>

# 前端架构边界

<ArchDiagram name="spatialxomics.architecture" title="系统总览" />

## 目录职责

- `src/app`：应用外壳和全局入口组件。
- `src/views`：路由页面，组装 feature 能力；已有页面可能包含少量页面协调逻辑。
- `src/shared`：不属于单一业务模块的 HTTP、认证、配置、通用组件、composable、类型和工具。
- `src/features/<module>`：按业务拆分的模块，按需包含 `api`、`components`、`composables`、`constants`、`mappers`、`services`、`stores`、`types`、`utils`。当前模块：`agent`、`auth`、`collections`、`databases`、`datasets`、`home`、`license`、`news`、`upload`、`users`、`vizworkbench`、`workspace`。
- `src/i18n`：全站 vue-i18n 实例、类型定义和语言包。语言包按 `locales/{locale}/{namespace}.json` 组织，core 命名空间（`common`、`auth`）启动时加载，feature 命名空间随路由懒加载。
- `src/services`：多个 feature 共同使用、且与基础设施紧密相关的读取与客户端能力——Zarr（含 HTTP 读取客户端 zarrFetch）、聚类和 PubChem。
- `src/router`：路由声明和认证/权限守卫。
- `src/workers`：跨上传流程使用的 Worker；feature 专属 Worker 可以留在所属模块。

## 依赖方向

- `shared` 不应依赖具体 `features`。
- feature 可以依赖 `shared` 和跨模块 `services`。
- 避免直接引用另一 feature 的内部实现；确需跨模块复用时，先抽到合适的 `shared` 或 `services` API。
- `views` 和工作台页面可组合多个 feature，但请求、计算和副作用优先沉到 composable/service。
- **语言包必须放在 `src/i18n/locales/`，不能放 `src/shared/`**。`vite.config.ts` 的 `manualChunks` 把 `src/shared/**`（除 `config/`）合并成一个 eager chunk；语言包落进去会导致所有语言和命名空间的文案全部打进首屏，懒加载失效。

这些是维护约定，不是全部由工具强制的规则。当前 ESLint 的架构规则只明确禁止旧根目录别名，如 `@/components/*`、`@/composables/*`、`@/utils/*`、`@/stores/*`、`@/types/*`、`@/constants/*`；它不会自动阻止所有跨 feature 引用。`src/features/agent` 另有一组插件边界规则，见下文。

## 复用清单

写新页面或新列表前先查这张表，不够用时扩展已有的，不要另写一份相近的实现。除注明外都在 `src/shared`。

| 需要 | 使用 |
| --- | --- |
| 分页列表的请求、翻页、每页数量和过期响应 | `usePagedList`，页脚用 `PaginationFooter` |
| 管理类表格（表头、骨架行、空态、分页） | `DataTable` |
| 列表工具栏 | `ListToolbar`、`SearchInput`、`FilterMenu`、`SortSelect` |
| 加载失败提示与重试、整块状态页 | `LoadErrorAlert`、`StateCard` |
| 状态徽标 | `StatusBadge` |
| 文件名、含 *m/z* 的文字 | `FileName`、`MzText` |
| 列表里的一行数据集 | `features/datasets` 的 `DatasetRow` |
| 是否手机或平板（与窗口宽度无关） | `useMobileDevice` |
| 确认弹窗、删除流程 | `ConfirmDialog`、`useConfirmDelete` |
| 表单控件 | `IconInput`、`IconSelect`、`SelectWithOther`、`TagInput` |
| 表单校验和账号字段规则 | `features/auth` 的 `useFormValidation`、`validationRules.ts` |
| 点按钮选择本地文件 | VueUse 的 `useFileDialog` |
| 其他异步请求的先后顺序 | `useLatestRequest` |
| 错误文字、HTTP 状态码、是否为主动取消 | `errorText`、`httpStatus`、`isAbortError` |
| 数字、字节、日期、像素尺寸的显示 | `utils/format.ts` |
| 下载、复制 | `utils/download.ts`、`useCopyToClipboard` |
| 拖拽跟踪、弹层定位 | `usePointerDrag`、`useAnchoredPosition` |
| `localStorage` 中的 JSON | `utils/jsonStorage.ts` |
| 数据集元数据字段的名称和顺序 | `features/datasets/constants/fileMetadataFields.ts` |
| 极性的不同写法归一 | `chem/polarity.ts` 的 `normalizePolarity` |
| 多个功能都用到的界面文案 | `common.json`，例如 `common.action.*`、`common.state.*` |

## 状态边界

- 临时 UI 状态放在组件内。
- 页面/模块共享状态放到所属 feature 的 composable，必要时使用 store。
- 认证是全局横切能力，当前实现位于 `src/shared/auth/authStore.ts`，不是 `features/auth/stores`。
- 服务端数据由 API/composable 管理，除非确有跨页面缓存需求，不要默认放进 Pinia。
- 结果页的大数据数组和 reader 实例由 composable/service 持有，并在 run 切换或组件卸载时释放。

<ArchDiagram name="auth.architecture" title="认证与权限" />

## 后台任务与大数据

- 上传 ZIP/MD5 在 `src/workers/zip-compress.worker.ts` 执行。
- 注释（库 CSV 解析、特征峰匹配、打分、FDR、空间评分计算）和 KMeans 分别在 `vizworkbench` 的 Worker 中执行（`utils/annotation/annotation.worker.ts`、`kmeans.worker.ts`）；注释用到的离子图由主线程从 Zarr 读取后交给 Worker。
- Zarr 由 `zarrFetch` 读取：`GET /processes/{public_id}/zarr` 返回 zarr 根目录的 CDN URL（`zarr_url`，域名取后端 `oss_cdn_domain`，与 RAW 下载共用，按环境配置），对象地址 = 根 URL + zarr 内相对路径 + `?sxauth={access_token}`。同一个 Run 的元数据和 chunk 共用目录凭证，按 `refresh_at` 合并续签请求。`zarr.json` 每次回验（`cache: 'no-cache'`），chunk 走浏览器 HTTP 缓存；CDN 域名需配置 CORS（`Access-Control-Allow-Origin`）。
- 首图同时读取根信息、坐标和数据布局。processed 只需 TIC 和坐标，continuous 使用共享 m/z 轴、当前离子切片和坐标。若 `spectra` 元数据等待超过 300 ms，开始并行检查 `ion_image`。首图就绪后再加载描述信息和平均谱。像素谱、连续数据的 TIC 归一化和 UMAP 由用户操作触发。
- 连续数据的选峰和已显示图像分开管理。谱图选择线和注释高亮跟随 `selectedMzIndex`。图像成功后，`loadedIonImage` 一次更新索引、轴上 m/z、实际积分半窗（Da）和矩阵。换峰失败会保留上张图。ROI 和助手的当前离子统计使用同一份显示矩阵，TIC 归一化只在因子就绪后生效。
- 主数据和 UMAP 在当前工作台按根 URL 共用 `ZarrReader`。zarrita 解析 Zarr v3，稀疏数据块缺失时使用 `fill_value`，索引、坐标、共享轴、统计和 UMAP 缺块时报错。重试可复用仍在内存中的已完成块。最后一个订阅者取消时中断共享请求。离开工作台会终止 Worker、取消任务并释放数据，不持久化 Run。
- `public/config.json` 中的 `zarr` 默认限制全页 64 个并发请求，其中后台最多 32 个。超时配置以毫秒为单位，下限为 20 秒。首图总时限（`initialLoadTimeoutMs`）默认 120 秒，覆盖获取地址、读取数据和重试。首图就绪后独立加载的平均谱不受该时限约束。
- 所有 `zarr.json`（包括平均谱和 UMAP 的元数据）使用 `metadataTimeoutMs`。它与交互块（`interactiveTimeoutMs`）、平均谱块（`meanSpectrumTimeoutMs`）和 UMAP 块（`umapTimeoutMs`）的单次空闲时限都默认为 35 秒。其余后台块（`backgroundTimeoutMs`）默认为 45 秒。空闲计时从发起请求开始，收到响应头或新数据后重置。每次尝试最长为空闲时限的 4 倍，临时故障最多重试两次，UMAP 最多一次。读取离子图的助手工具总时限为 120 秒。
- 每个读取器的解码块 LRU 默认和上限均为 512 MiB，按需占用。整数组、索引、图像和 Worker 的临时内存另计。最多两个 Worker 分担解压、坐标映射、离子累加和区域统计。离子累加每批最多 8 个切片，区域扫描默认同时读取 16 个位置，按所选像素的 offsets 定位谱，预计下载量超过 2 GiB 时等待用户确认。
- RAW 下载由 `downloadHelper` 完成：`GET /files/{public_id}/download_raw`（必须登录，只走 `auth_api`）返回 imzML + ibd 的限时签名 CDN 直链，每个链接在独立的隐藏 iframe 里打开，避免后一个下载打断前一个。下载靠 CDN 返回的 `Content-Disposition: attachment` 触发；CDN 返回错误页时 iframe 内静默失败，页面无法感知。
- UMAP 由后端生成；KMeans 是基于 UMAP embedding 的本地计算。不要把两者描述为同一个后端任务。

<ArchDiagram name="upload-architecture" title="上传与续传" />

<ArchDiagram name="workspace.architecture" title="分析任务与工作空间" />

<ArchDiagram name="vizworkbench.architecture" title="可视化工作台" />

<ArchDiagram name="zarr-service.architecture" title="Zarr 读取服务" />

## 字号与语言适配

字号从 `--kawaru-fs` 基准出发，分为 `kawaru-text-*` 数字档位和具名曲线；界面语言通过 `html lang` 影响中文字体合成。

<ArchDiagram name="text-size-architecture" title="字号与语言适配" />

## 窄屏排版

放不下时换排版，不缩小图片：从上到下依次是名称、图片、文字、操作。

- 卡片按自身宽度换，用 `@container` 和 `@lg:` 这类容器断点，如 `DatasetCard`。平板上列表是两列，每张卡片和手机上一样窄，按窗口宽度判断会选错排版。
- 占满整页宽度的列表按窗口断点换，如 `DatasetRow` 的 `stack`。
- 限制名称行数用 `line-clamp-*`，不用 `truncate`：`FileName` 里的 `<wbr>` 在 `truncate` 下仍会换行。

## SXO-Harness 的插件结构

`src/features/agent` 是由 `@deepseek-ai/cordis` 装配的浏览器端插件应用。完整执行过程、事件契约和恢复语义见 [Agent 架构](./agent-architecture)。

- `bundles/base.ts` 是生产组合表，插件通过 `inject` 声明服务依赖；`bootstrap.ts` 的 `whenAgentReady()` 等待全部插件就绪。
- `bridge/` 是页面静态引用的轻量边界，传递数据集身份、加载代次和分析选择，不依赖 Cordis 或插件。
- `plugins/agent` 提供界面使用的 `ctx.agent` 门面，负责准入、会话切换与快照；`plugins/agent-loop` 注册驱动器，负责 turn、step、attempt 和工具调度。压缩、重试、分析绑定和结果存档通过事件接入。
- `plugins/session` 先持久化事件批次再发布事实；`session-projection` 管理一致的读取模型，`session-transcript`、`token-meter` 和 `agent-instructions` 分别维护对话、统计与指令投影。流式输出是叠加态，失败尝试不会写进模型消息历史。
- `session-persistence` 是存储契约，OPFS 插件是实现。会话按数据集分组，支持恢复、跨标签页只读、临时降级及带图片的 ZIP 导入导出；不能把日志、模型可见 surface 和 UI 消息数组当作同一份状态。
- `connection` 解析成组的地址/密钥，`llm` 提供协议无关契约，`llm-anthropic` 隔离 SDK，`model-catalog` 实际探测识图能力。领域工具和内置技能通过注册表扩展。
- `FloatingAgent.vue` 首次打开面板时才异步加载工作区；关闭面板保留模块级运行时，正在执行的轮次需显式停止。

ESLint 限制插件之间只经 `index.ts` 引用，插件不能依赖界面，Anthropic SDK 只能在 `llm-anthropic` 中使用，bridge 不能加载插件运行时。新增能力先明确其门面、驱动器、策略或读取模型职责，避免把插件间调用收回一个大循环。

## 自动化检查

- `npm run type-check`：Vue/TypeScript 类型检查。
- `npm run lint:check`：ESLint、上述旧别名限制和 SXO-Harness 的插件边界。
- `npm run test:unit:run`：单元测试单次运行。
- `npm run check`：并行执行前三项。
- `npm run format:check`：只检查 `src/` 的 Prettier 格式，不包含在 `check` 中。
- `npm run test:e2e:offline`：Chromium 和 Firefox 的固定响应回归，无需测试账号；运行方式与真实后端测试边界见 [测试与 E2E](./testing)。
- `npm run docs:type-check` / `npm run docs:build`：单独验证文档类型、生产构建和大多数站内链接。

新增代码应以现有目录职责和相邻实现为准；文档描述与代码冲突时，先确认运行行为，再同步更新两者。
