<script setup>
import ArchDiagram from '../../.vitepress/theme/ArchDiagram.vue'
</script>

# SXO-Harness Agent 架构

SXO-Harness 是运行在浏览器内的分析助手。Vue 界面通过 `ctx.agent` 操作会话，Cordis 插件提供模型通信、工具、技能、上下文压缩和本地存储。后端仍负责认证、数据文件和计算任务；本仓库没有独立的服务端 agent 调度进程。

本文以 `src/features/agent/bundles/base.ts` 的生产组合表为入口。用户操作说明见 [SXO-Harness 助手](../guide/sxo-harness)，测试方法见 [测试与 E2E](./testing)。

<ArchDiagram name="agent.architecture" title="Agent 架构" />

## 入口与依赖装配

`Navbar.vue` 静态引用轻量的 `FloatingAgent.vue`。外壳负责打开、关闭、拖拽和缩放；首次打开面板时才异步加载 `AgentWorkspace.vue` 和 Anthropic SDK。运行时由 `whenAgentReady()` 懒创建并缓存为模块级单例，关闭面板不会销毁它或中止正在执行的轮次。

`bootstrap.ts` 创建 Cordis 根 context，将 `baseBundle` 中的插件交给 `ctx.plugin()`。组合表行序不表达启动依赖，服务的 `static inject` 和模块插件的 `inject` 才决定何时启动。`whenAgentReady()` 等待所有插件处于 active，失败时报告插件 ID；HMR 时释放根 fiber。

<ArchDiagram name="cordis-relationships.architecture" title="Cordis 与项目的关系" />

| 层 | 模块 | 职责与消费方 |
| --- | --- | --- |
| 页面桥接 | `bridge/analysisContext.ts`、`datasetBinding.ts` | 页面提供数据集、离子、聚类、像素、注释等状态；桥接层不能加载 Cordis 或插件 |
| 界面 | `components/`、`composables/` | 展示消息和连接设置，通过服务快照与命令交互 |
| 应用门面 | `plugins/agent` | 准入、会话切换、订阅快照、指令导入和轮次停止 |
| 轮次驱动器 | `plugins/agent-loop` | 实现 `AgentDriver`，组织 step、attempt 和工具往返 |
| 会话事实与读取模型 | `session`、`session-projection`、`session-transcript` | 提交事件、维护模型可见历史、从已提交日志生成 UI 和统计 |
| 存储 | `session-persistence`、`session-persistence-opfs`、`attachments`、`session-archive` | 存储契约、OPFS 实现、附件引用与 ZIP 迁移 |
| 模型与策略 | `connection`、`llm`、`llm-anthropic`、`model-catalog`、`llm-retry`、`token-meter`、`compaction` | 连接解析、协议隔离、模型探测、重试与上下文预算 |
| 提示词与分析绑定 | `system-prompt`、`persona`、`agent-instructions`、`analysis-binding` | 组合系统提示词和会话指令，捕获并校验数据集绑定 |
| 领域能力 | `tools`、`tool-*`、`skill`、`skill-bundled` | 工具注册、执行管线、结果存档、技能目录与正文 |

## Agent 门面与循环分离

`AgentRuntime` 管理当前会话和驱动器，界面只依赖 `Agent` 契约。`AgentLoop` 在启动时通过 `setDriverFactory()` 注册 `LoopDriver`。替换执行策略时可以替换驱动器插件，界面、连接和存储不需要承担循环实现。

一次 `send(text, images)` 的主要过程是：

1. 门面拒绝空输入、并发发送、正在切换或已释放的状态；捕获连接、数据集绑定和当前分析选择。
2. 等待会话恢复，拒绝只读会话，保存图片 artifact，生成包含系统提示词的 `TurnPlan`。
3. 驱动器解析模型和预算，提交 `turn/start`、用户消息及 `agent/pre-turn` 追加的上下文。提交成功才回调 accepted；输入框据此清除已接受的草稿。
4. 每一步先提交 `step/start` 和 `request/context`，运行请求前策略，再还原本次请求附带的图片并提交 `attempt/start`，最后发出流式请求。
5. 流中的文本、思考和调用参数暂存在 `live` 中，叠加到 UI。成功的 attempt 才提交模型消息；失败尝试的输出不会混入后续模型历史。
6. 有工具调用时提交调用事实，逐个执行工具、存档结果、保存图片引用，再进入下一步。模型不再调用工具时完成本轮。
7. 停止、绑定失效和异常走收尾逻辑；请求中止后到达的结果不能再作为成功消息提交。

step 数没有固定上限。工具默认执行超时为 15 秒；模型流的空闲超时是 600 秒。模型不再调用工具、发生不可恢复错误、上下文放不下或用户停止时结束。面板关闭与轮次停止是不同的操作。

`AgentSnapshot.phase` 包含 `restoring`、`idle`、`preparing`、`generating`、`executing-tools`、`compacting`、`stopping`、`storage-error`、`disposed`。会话模式 `persistent` / `temporary` / `read-only` 与运行阶段正交；例如只读会话也可以处于 idle，但不能发送。

## 事件是事实，投影负责读取

`Session.commit()` 是会话事实的写入入口。它为输入分配连续 `seq`、ID 和时间，校验 surface 操作，组成一个带校验和的批次。只有 `storage.append()` 成功后，才更新不可变日志、模型历史 surface、投影并通知订阅者。写入失败时保留原批次，进入 `storage-error`，通过“重试保存”重写相同批次，防止结果只出现在内存里。

三类读取内容需要区分：

| 内容 | 来源 | 用途 |
| --- | --- | --- |
| 持久事件日志 | `session.events` | 保留轮次、尝试、工具、压缩及指令的事实，支持恢复和导出 |
| 模型可见 surface | `Session.nodes` / `deriveMessages()` | 当前请求实际回放的消息序列；重生成或压缩可以改变它 |
| UI 与统计投影 | `sessionProjections` | `transcript`、`instructions`、`tokenUsage`、`contextPressure` 等读取模型 |

`session-projection` 用 `init/apply/view` 注册插件拥有的纯读取模型。恢复日志时 `reset()` 重建，提交后 `push()` 增量折叠。流式内容单独叠加在 transcript 上，不能作为持久事实提前写入投影。`useAgent()` 默认只展示最后 100 条 UI 消息，“加载更早”每次增加 50 条；它不裁剪存储或模型历史。

重生成从原轮次的 `baseSurface` 开始，通过 `surface/reset` 建立新的模型历史，transcript 替换原轮次的显示；旧事件仍可审计。压缩同样只替换模型可见的旧内容，界面仍可显示原始对话。

## 本地存储与恢复

`session-persistence` 定义 `SessionStorage`、批次校验和会话目录接口，`session-persistence-opfs` 提供生产实现：

- 会话按数据集分组，每个作用域最多 3 段；空白会话可以复用或在导入时让位。没有打开数据集时使用空数据集作用域。
- OPFS 保存版本头、`active.json` 指针、`events-N.jsonl` 分段和独立 artifact 文件。校验和用于检测记录损坏，不是认证签名。
- 写入权通过浏览器锁协调。同一会话在另一标签页已占用时，以只读模式打开；界面禁用发送。
- OPFS 或所需浏览器能力不可用时降级为内存会话，并显示刷新会丢失记录的提示。真正的日志损坏不应被静默当成空会话。
- 恢复时检查序号、批次和 surface，未完成的 attempt、step、compaction、turn 会补记中断；未完成工具写入 `TOOL_NOT_STARTED` 或 `TOOL_OUTCOME_UNKNOWN`，不会自动重复有副作用的操作。

`attachments` 将上传图片和工具生成的图（包括草稿）保存为 artifact，长边超过 3000 像素的工具图先缩小。图片按原位置随消息发送，每张图前有一行元信息：图号、标题、类型、尺寸、m/z 与容差、裁剪和标注、来源工具、父图和轮次。系统提示只包含静态规则。每次请求最多附带 100 张图、base64 合计 20 MiB，超出时从最早的图开始卸载，一批 20 张或 10 MiB。超出上限、压缩、报错恢复和读不到图片文件时写入 `image/offload` 事件，之后的请求在原位置保留元信息并标注 `metadata only here`。这只描述该位置，后续取回同一张图也无需改写旧消息。请求报错且重试用完后，把本轮的图换成元信息再试一次，每轮一次；认证、密钥、额度和限流错误直接报错。消息本身不变，重新打开或切换模型、端点后照常生效。除此之外，模型看到的历史只在末尾追加。

`list_figures` 只返回可分页的文字目录，收录工具图和上传图，支持按关键词、m/z、图像类型、工具或来源图号过滤。每项标注查询时的可见性。若 `session.nodes` 中任一附件位置带有相同的 artifact ID，且该位置未被 `image/offload` 卸载，就标为 `[visible]`，否则标为 `[metadata only]`。压缩或重新生成后已离开当前上下文的消息不计入判断。目录不读取图片文件。

`view_figures` 对 `fig-N` 和 `upload-N` 使用相同的判断。它按请求顺序只读取并附上缺失的图片，沿用原图号，另用文字列出跳过的可见图片。全部可见时只返回文字。取回后只要新位置仍附图，后续调用就会跳过它。若所有位置都已卸载或离开上下文，可以再次取回。文件不可读时工具会报错。

用量投影按请求累计缓存读取量和输入量，保留明确的零值。

`session-archive` 按需加载 `fflate`，把日志与被引用的附件导出为 ZIP；导入前在内存里校验批次、日志连续性、surface 和附件引用，再交给存储写入。

## 分析上下文绑定

结果页面通过轻量 bridge 注册 provider，并调用 `setAgentDataset()` / `markAgentDatasetReady()` 标记数据身份和加载代次。`analysis-binding` 捕获问题提交时的 `datasetId`、`generation`、页面状态和选择，生成数据集系统提示词与本轮上下文消息。

`agent/guard` 在轮次开始、每步开始和工具前后核对身份、代次及 ready 状态。页面工具读取提交问题时捕获的快照。重新生成时会按工具依赖检查像素、聚类、注释权重和排名，`get_page` 也会检查聚类和注释预览。切换数据集会停止当前轮次并打开新数据集的最近会话，防止旧工具结果落到新数据上。重新生成在同一数据集上保留原选择并更新加载代次；来自其他数据集的导入会话会重新捕获当前绑定。

### 离子图视图

通过 `operate_ion_view` 在独立画布上重绘工作台当前图层，工作台相机和 ROI 保持原样。识图时先用 `trim` 按采集掩膜和当前 ROI 的交集取外接矩形，缺少掩膜时保留整张矩阵。来源 `current` 使用视口内可见的矩阵，去掉面板留白。检查原始视口时使用 `source="viewport"` 和 `capture`，省略 `trim`。返回值包含当前帧的有效坐标范围。框的两端分别为左上、右下边缘，部分越界时取交集。零面积或完全落在留白的框会报告动作下标和坐标，需重新定位。无输出动作时隐式执行 `capture`。`capture` 的草稿和 `export` 的结果都保存为会话图片并分配图号。每张图的视图参数和标记随图片写进会话日志，刷新页面或切换对话后仍可用。草稿和导出图的图号、按 m/z 或排名读取的图、`get_ion`/`get_page` 的图都可以作为 `source`，拼图还要用 `panel` 指定第几块。带叠加层或 ROI 的页面视图只在页面图层不变时可用；TIC 归一化的图和其他数据集的图不能用作来源。

#### operate_ion_view 参数速查

顶层只接受 `source`、`panel` 和 `actions`。`source` 和 `actions` 均必填。`source` 可填 `current`、`viewport` 或 `fig-N`，不设默认值；仅拼图需要 `panel`，从 1 开始。`actions` 按顺序执行 1–24 个动作。每个动作必须写 `type`，其余参数放在该动作内。参数错误时，工具会优先提示一个修改方法，例如 `actions[0] (crop): Omit padding or use 0–1 (0.08 for 8%).`

`box` 按 `[左,上,右,下]` 填四条边，`point` 和 `center` 按 `[x,y]` 填坐标，`points` 是坐标对数组。`padding` 表示每侧留白比例，取值 0–1。

| 动作 `type` | 参数和用法 |
| --- | --- |
| `capture`、`export` | 可选 `box` 或 `target`。可设置 `padding`、`width`、`name`（最多 80 字符）、`includeMarks`（默认开启）。只有 `export` 支持 `mzs`（1–4 个正数）及对应的 `tolerance`（正数，单位 Da 的半窗口）。 |
| `mark` | 传 `box` 默认画矩形，`shape:"ellipse"` 画椭圆。传 `points` 默认画多边形，需 3–64 个顶点。传 `label` 后可用该名称作为 `target`。 |
| `arrow`、`label` | 箭头任选 `point`（箭头尖）、`pixel`（原始矩阵零基列、行）或 `points`（起点、终点）。文字需 `point` 和 `label`。两者均不能用作 `target`。 |
| `crop`、`fit_region` | 必须传 `box` 或 `target` 之一。前者按选区比例裁剪，后者在原画框内缩放。默认 `padding` 分别为 0.08、0.15。 |
| `trim` | 按采集区域和 ROI 自动去边，只可选传 `padding`，默认 0。 |
| `select_ion` | `mz` 为单个正数，可选 `tolerance`。切换到原始离子图并移除页面叠加层。 |
| `zoom`、`pan` | 缩放需 `factor`（1–40），可选 `center`。平移需 `dx` 和 `dy`，正值向右、向下。 |
| `set_display` | 至少设置一项。可选 `colormap`（viridis、inferno、magma、hot、gray）、`gamma`（0.1–5）、`scale`（linear、log）、`range`（递增的强度上下限）。 |
| `clear_marks`、`reset` | 均无额外参数。前者清除标记，后者同时恢复完整网格。 |

每个视图最多放 16 个标记。`mark`、`arrow` 和 `label` 共用 `label`（唯一，最多 40 字符）、`color`（`#RRGGBB`）、`lineWidth`（1–8）和 `dashed`（布尔值）。结果里的 `available targets` 列出能复用的区域标签。

预览用 `capture`，导出用 `export`。两者都可以直接传 `box` 选区，或用 `target` 复用已标记区域，省略两者则使用当前画面。只有后续操作需要在局部图上定位时，才用 `crop` 改变画面，再确认位置并添加箭头。坐标按当前画面左上角起算，横纵轴各 0–1000，包含视口边缘。箭头也可用原始矩阵零基列、行定位。标记锚定矩阵，裁剪向外对齐像素，默认每侧留 8%，设为 0 即紧贴选区。按标签裁剪时隐藏对应框线。

比较同一选区的多个原始离子时，将选区和 `mzs` 放在同一个 `export` 动作中。各图使用相同的选区和共享 p99 色阶，原工作台叠加层不参与对比。以下示例中的坐标和 m/z 需替换为实际观测值。

```json
{ "source": "fig-1", "actions": [{ "type": "export", "box": [100, 200, 700, 800], "mzs": [500, 600] }] }
```

每次调用最多生成 4 张图，含草稿。PNG 长边为 256–1536 像素，默认草稿 512、导出图 1024。带标记的导出额外保存一张无标记 PNG，查看大图时可切换、下载，历史记录也可用。检查标注或试画时用 `capture`；技能要求草稿和结果分开，回答只引用导出图。聊天只展示回答正文明确引用的图片，同一条回答中同一附件仅显示一次。操作结束后隐藏成功步骤，未引用的图片不自动追加。

## 模型通信与连接

`connection` 是读取用户设置和部署默认的唯一入口。用户填写密钥时使用用户这一组地址和密钥；用户没填密钥时使用部署这一组，避免把某组凭据发送到另一组地址。用户密钥明文保存在本机 `localStorage`，不写进会话 ZIP。

`llm` 提供统一的消息、工具 schema、流式事件和错误类型，`llm-anthropic` 是当前唯一协议适配器。端点规范化为带版本的基地址，默认请求 `https://api.anthropic.com/v1/messages`。只有该插件可以直接依赖 `@anthropic-ai/sdk`。聊天、视觉探测和模型发现统一使用 SDK 默认的 Bearer 认证和 API 版本。它通过 `messages.create` 的 `stream: true` 接收原生事件，转换为 `StreamChunk`，保留思考签名和加密思考块供回放。SDK 负责连接与流空闲超时，关闭自动重试，重试策略由 Agent Loop 统一执行。适配器兼容带版本的中转路径和只有 `data:` 的 SSE 帧。

聊天、摘要和识图探测固定发送 `thinking: { type: 'adaptive', display: 'summarized' }` 和 `output_config.effort`。推理强度可选 `low`、`high`（默认）或 `max`。显示摘要不设置手动思考预算。回放时保留原始思考文本、同一来源的签名和加密块，缺少签名时省略签名字段。HTTP 400/422 参数错误直接显示模型、状态码、上游消息和可用的请求 ID，不会改参、补签名、切换模型或记录兼容性偏好。识图探测单次上限为 512 tokens，参数被拒时可手动改设置并重测。

开发环境的两条转发路径共用 `scripts/llmRelay.ts`。浏览器断开时会取消上游请求，转发时过滤本站 Cookie 和上游 Set-Cookie。部署默认端点经 `/llm-proxy`，BYOK 经 `/llm-relay` 并用 `x-llm-target` 传目标 origin；生产使用配置的实际地址，是否经过同源代理取决于部署。`model-catalog` 获取模型列表并以绿色小图实际探测识图能力，只有通过的模型才允许在设置界面保存；默认允许探测前 10 个，同时最多 4 个，更多由用户触发。

`llm-retry` 在 step 边界应用适配器的重试策略，每个 step 独立计数。鉴权等永久错误直接结束并显示。网络中断、限流和服务器错误按重试策略处理，重试保持原请求参数。常规重试用尽后，由驱动器按上面的图片恢复规则决定是否再试一次。

`VITE_LLM_*` 默认密钥会进入前端包。Exa 搜索使用独立的可选 `VITE_EXA_API_KEY`，通过 `x-api-key` 仅发往 `https://mcp.exa.ai/mcp`；未配置时使用匿名额度。

联网搜索有两个工具，模型按需要切换。`web_search` 是服务端工具：`tool-web-search` 用 `ctx.tools.registerServer()` 注册，适配器声明为 `web_search_20250305`（单回合最多 20 次），由模型端点在请求里执行，不进本地执行管线。`server_tool_use`、结果块（含 `encrypted_content`）和正文引用（含 `encrypted_index`）原样存进回放元数据，只回传给生成它们的端点和模型；换了端点或模型就把结果写成文字（查询词、标题、链接、日期、摘要）。已经结束的回合里没有结果的服务端调用不回传；`pause_turn` 由循环把回复原样发回续接，连续最多 10 次。`exa_web_search`（`tool-exa-search`）走 Exa 的独立索引。

## 预算、压缩和结果存档

`token-meter` 从同一份日志投影累计服务商用量与上下文压力。上下文窗口优先使用按接口地址和模型保存的手动值，再用模型声明，最后使用默认 1,048,576 tokens。单次自动输出通常为 65,536 tokens，推理强度为 `max` 时提高到 131,072，自动值最多占上下文的一半。手动值最多 393,216 tokens，还需满足模型声明的限制并留出输入与估算余量。设置页和实际请求共用校验，超限明确报错。每轮锁定一次设置，工具步骤、重试和摘要沿用，摘要另受压缩预算限制。估算在附件还原前进行，每张保留的图按 ⌈宽/28⌉×⌈高/28⌉ 计视觉 token、单张最多 1568，已有服务商用量时用它校准。

压缩策略由 `compaction` 通过事件挂接：

- 请求前，输入估算达到 `floor(min(0.8W, W − O − min(65536, floor(W/4), floor((W − O)/2))))` 时压缩；常规压缩保留最近 `floor(0.16 × (W − O))` 的内容。
- 端点确认超窗时，每轮最多做一次超窗恢复；用户也可以手动压缩，不受阈值限制。
- 压缩同时卸载本轮之前仍附带的图片，手动压缩卸载全部。离开历史的图片按元信息列在摘要后，最多 100 张，更早的用 `list_figures` 查。
- 选区不拆工具调用与结果，不动正在执行的当前轮次；摘要请求保留系统提示词、工具、历史文字与图片元信息，省去图片数据，末尾追加压缩指令。
- 成功后以结构化 checkpoint 替换 surface 中的旧区间；摘要失败保持原历史。停止或存储失败仍按各自的中断、保存规则处理。

`tool-archive` 另行保存成功工具的完整文本。默认结果预算为 16,000 字符，证据类常用 48,000；超出时模型收到截断结果及 `read_archived_result` 提示，可按 offset 读回全文。这与对话摘要压缩是两个独立机制。

## 工具参数与执行

工具参数用 `plugins/tools/schema.ts` 的 DSL 声明。每个值是一个节点：`string`、`number`、`integer`、`boolean`、`null`、`array`、`object`、只给作者用的 `json`（任意 JSON 值），或恰好匹配一个分支的 `oneOf`。对象必须显式写 `additionalProperties`，必填写在属性上（`required: true`），数组可以带 `maxItems`。`defineTool()` 在定义时把它编译成 JSON Schema 并检查写法，写错时工具所在插件启动失败；发给模型的就是这份编译结果，参数类型也从同一份 DSL 推导。

一次调用依次经过：参数复制并冻结，`tools/pre-execute` 闸门，带超时执行（执行前按编译结果严格校验参数：不取整、不截断，`null` 不等于没传），渲染并截断，`tools/post-execute`，`tools/result`。任何失败都成为一条 `Error: <message>` 结果回给模型，这一轮继续；`error.code` 区分 `SERVER_TOOL`（端点执行的工具被当成本地工具调用）、`UNKNOWN_TOOL`、`INVALID_ARGS`、`DENIED`、`ABORTED`、`ABORTED_BEFORE_DISPATCH`、`TOOL_TIMEOUT`。参数错误一次列出全部问题，每条带路径，如 `missing required property "questions[0].question"`。

## 向用户提问

`ask_user_question`（`tool-ask-user`）在需要确认、选择或补充信息时挂起工具调用，由 `user-questions` 提供的 `ctx.userQuestions` 等待回答：

- 同一时间只有一个等待中的提问。计时和草稿都在服务里，面板关着也会到点。等待上限默认 10 分钟（组合表配置 `timeoutMs`），到点按草稿提交：用户没动过的题用推荐项（标签末尾带 `(Recommended)`），没有推荐就记为跳过，这些回答标 `auto`，整批带 `timedOut`。
- 回答作为普通工具结果回给模型，格式是 `{"answers":[{"id","selected","custom"}]}`；`selected` 为空且没有 `custom` 表示用户跳过了这道题。
- 停止、刷新或换数据集时这一轮按原有规则中断，没回答的提问记为未回答，用户直接在输入框里回复，不会续答。
- `QuestionCard`（shadcn-vue Questionnaire）在等待时替换输入框；`userQuestions` 投影从日志折叠出每次提问的问题和回答，回答过的在对话里显示为问答气泡。

## 插件扩展点

| 事件 | 模式 | 生产用途 |
| --- | --- | --- |
| `agent/guard` | bail | `analysis-binding` 抛错终止失效绑定 |
| `agent/pre-turn` | waterfall | 追加随本轮一起提交的分析上下文 |
| `agent/pre-request` | serial | 检查预算并压缩，必要时重记请求快照 |
| `agent/request-error` | waterfall | 超窗先压缩，再交给重试策略；都不行时驱动器换掉本轮的图再试一次 |
| `agent/tool-result` | waterfall | 持久化完整结果，生成模型可见摘要 |
| `tools/pre-execute` | serial | 可返回 `{ kind: 'deny' }` 拒绝执行；`exec.arguments` 是冻结的参数，校验在闸门之后 |
| `tools/post-execute` | waterfall | 改写工具结果 |
| `tools/result` | emit | 只观察结果 |

工具按领域分为后端 API、页面上下文、离子图、化学知识、生物学、文献、网络搜索和技能加载。内置技能在 `plugins/skill-bundled/skills/*/SKILL.md`；技能是按需加载的工作流说明，不是另一个独立执行进程。化学、生物、文献和搜索工具在 schema 中加入引用约定，模型输出 Markdown 来源链接，由 `MarkdownLink.vue` / `InlineCitation.vue` 展示。

新增工具时，在领域插件注册 `defineTool()`，有新插件则加入组合表。批量查询的分页和截断用 `renderBatch`，限制并发用 `mapLimit`，请求 JSON 用 `getJson`，超时用 `timeoutSignal`，输出文字或图片用 `textOrImagesOutput`，都从 `plugins/tools` 引入。新增协议时实现 `LlmAdapter`、注册到 `ctx.llm`，同时扩展端点类型和 profile。系统提示词用 `ctx.systemPrompt.section()` 按确定的 key/order 组合，相同输入保持相同字节有利于端点缓存。

ESLint 检查插件只能经彼此的 `index.ts` 引用、插件不能引用 UI、SDK 只能在适配器内使用、bridge 不能依赖运行时。浏览器回归覆盖见 [测试与 E2E](./testing)。
