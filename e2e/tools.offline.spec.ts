/* eslint-disable playwright/no-conditional-in-test -- 这是一次性抓取脚本，不是回归用例 */
/**
 * 工具输出抓取（一次性工具，不是回归用例）。
 *
 * 在真实浏览器里打开助手，离线夹具里的假模型逐个要求调用工具，由真实的对话循环执行；
 * 下一次模型请求里带回的 tool_result 就是「模型实际看到的完整结果」，原样落盘：
 * - 文本写进 tool-outputs.json
 * - 图片按原字节存成文件，放在 images/ 下
 *
 * 页面类工具读的是 samplePage.ts 注入的示例结果页；外部库和文献工具走真实网络；
 * 后端和模型由离线夹具代替。
 *
 * 运行（先起 dev server，端口用 E2E_PORT 指定；CAPTURE_OUT 同时是启用开关和输出目录）：
 *   CAPTURE_OUT=tools-output npx playwright test tools.offline --project=offline-chromium
 * 不设置 CAPTURE_OUT 时本文件被 playwright.config.ts 的 testIgnore 排除，不参与任何回归。
 * 只跑一部分工具时用 CAPTURE_ONLY 给出工具名前缀（可以用逗号分隔多个），例如 sxo_ 只验证
 * SXO RefDB，get_ 只跑读页面的工具，不联网。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  test,
  expect,
  fulfillSse,
  openAgent,
  sseText,
  sseTool,
  type ModelRequest,
} from './fixtures/offline.js'

const OUT = process.env.CAPTURE_OUT || 'tools-output'
const ONLY = process.env.CAPTURE_ONLY?.split(',')

const GROUPS = {
  page: '页面信息（读当前 vizworkbench 的状态）',
  chemistry: '化学信息',
  biology: '生物信息',
  literature: '文献信息',
  files: '后端文件 / 任务 / 配额',
  web: '公网检索',
  system: '助手自身（图片库、存档读取、技能加载）',
}

type Args = Record<string, unknown>

interface Entry {
  id: string
  group: keyof typeof GROUPS
  tool: string
  /** 依赖前面结果的参数写成函数；返回 undefined 表示这次抓不了，跳过 */
  args?: Args | ((captures: Capture[], request: ModelRequest) => Args | undefined)
  /** 给人看的说明（一段一条），模型看不到 */
  note: string[]
}

interface Capture extends Entry {
  args: Args
  isError: boolean
  /** 模型看到的正文，原样 */
  text: string
  /** 正文超过上限时，全文在存档里的 id */
  archiveId?: string
  images: { file: string; mime: string; bytes: number }[]
}

/** 附图画的是什么，读者不打开文件也能理解 */
const IMAGE_CONTENT: Partial<Record<string, string>> = {
  get_page: '提问时选中的离子图，和 get_ion 的附图相同。',
  get_ion:
    '重渲染的离子栅格：颜色=强度（当前 colormap，默认 viridis），黑=0。不含 ROI 高亮、通道混合和 KMeans 叠加。',
  get_ion_image_by_ranks:
    '按注释面板 rank 取离子热图：同 obsMz 行合并为带标签目标；固定 p99/shared 色阶。',
  get_ion_image_by_mzs: '按显式 m/z 取离子热图：颜色=强度；拼图保留短序号；固定 p99/shared 色阶。',
  get_kmeans: 'KMeans 叠加图：透明背景，只画选中的簇；底部色图例给出簇 id 与像素数。',
  get_umap: 'UMAP 叠加图：透明背景，前景由嵌入坐标的占用掩膜决定。',
  get_pixel_spectrum: '全谱棒图：灰=全谱其余峰，橙=当前窗口的峰。',
  operate_ion_view: '按给定步骤标注、裁剪后导出的离子图。',
  kegg_pathway: 'KEGG 官方通路图：人工整理的代谢示意图，不是本样本数据。',
  sxo_kegg_pathway: '快照里存的 KEGG 通路图：示意图，不是本样本数据。',
  pubchem_compound_lookup: 'PubChem 的二维结构图。',
}

const ENTRIES: Entry[] = [
  // ---- 页面类：示例结果页 ----
  {
    id: 'get-page',
    group: 'page',
    tool: 'get_page',
    note: [
      '页面整体快照：header/dataset/ion/kmeans/umap/annotation 预览，附图是提问时选中的离子。',
    ],
  },
  {
    id: 'get-dataset',
    group: 'page',
    tool: 'get_dataset',
    note: ['数据集信息面板整体（zarr attrs 全量透传 + 采集/源文件/方法/显示范围/图像统计）。'],
  },
  {
    id: 'get-ion',
    group: 'page',
    tool: 'get_ion',
    note: ['选中离子视图 + 按当前显示参数重渲染的离子栅格（非画布截图）。'],
  },
  {
    id: 'get-annotation',
    group: 'page',
    tool: 'get_annotation',
    note: ['默认窗口 rank 1–10 + 注释面板状态头；一行 = 一个加合离子。'],
  },
  {
    id: 'get-mean-spectrum',
    group: 'page',
    tool: 'get_mean_spectrum_top_peaks',
    note: ['均值谱按强度降序的默认窗口（仅 continuous 模式）。'],
  },
  {
    id: 'get-pixel-spectrum',
    group: 'page',
    tool: 'get_pixel_spectrum',
    args: { x: 19, y: 16 },
    note: [
      '显式 x/y（1 起采集坐标）读取单像素谱的默认 rank 1–10 窗口。',
      '附图是一张全谱棒图：灰色是全谱，橙色是本窗口的峰。',
    ],
  },
  {
    id: 'get-ion-image-by-mzs',
    group: 'page',
    tool: 'get_ion_image_by_mzs',
    args: { mzs: [180.0634, 744.5252, 796.5854] },
    note: [
      '显式传 3 个 m/z：每个目标一张独立 PNG，固定 p99 显示范围与 shared 色阶，便于横向比较。',
      '超过 4 个目标时拼成两列 montage，保留短序号；显示和排版参数不开放。',
    ],
  },
  {
    id: 'get-ion-image-by-ranks',
    group: 'page',
    tool: 'get_ion_image_by_ranks',
    args: { ranks: [1, 2] },
    note: [
      '按注释面板 rank 取图：同 obsMz 的行合并为一个带标签目标。',
      '固定 p99/shared 色阶；无效目标单独列出，不拖垮成功的图。',
    ],
  },
  {
    id: 'get-kmeans',
    group: 'page',
    tool: 'get_kmeans',
    note: [
      '簇列表（颜色/像素数/选中态）与就绪、计算状态。附图是透明背景的叠加 PNG，只画选中的簇。',
    ],
  },
  {
    id: 'get-umap',
    group: 'page',
    tool: 'get_umap',
    note: [
      'ready/visible/computing/error 与栅格尺寸。附图的前景由嵌入坐标的占用掩膜决定，不看颜色。',
    ],
  },
  {
    id: 'operate-ion-view',
    group: 'page',
    tool: 'operate_ion_view',
    args: {
      source: 'current',
      actions: [
        { type: 'mark', shape: 'ellipse', box: [580, 480, 800, 780], label: 'A' },
        { type: 'capture' },
      ],
    },
    note: ['在提问时的离子图上画标记并截图；坐标是 0–1000 的相对位置。'],
  },

  // ---- 化学 ----
  {
    id: 'pubchem-compound',
    group: 'chemistry',
    tool: 'pubchem_compound_lookup',
    args: { names: ['glucose'] },
    note: [
      '按名称查 PubChem 属性，返回紧凑的 key: value 行（不是 JSON）。',
      '末尾的 page/source 是可直接引用的官方 CID 链接；名称命中 ≠ 身份确认。',
    ],
  },
  {
    id: 'pubchem-structure',
    group: 'chemistry',
    tool: 'pubchem_compound_lookup',
    args: { names: ['glucose'], withImage: true },
    note: [
      'withImage：文本之外附该 CID 的二维结构图 PNG。一次 1–4 个名字（一次最多附 4 张图）。',
      '图画的是名字实际解析到的分子，不构成身份证明；取不到图不影响文本。',
    ],
  },
  {
    id: 'pubchem-formula',
    group: 'chemistry',
    tool: 'pubchem_formula_search',
    args: { formula: 'C6H12O6', maxResults: 3 },
    note: [
      '按分子式检索候选：先报 total_matches，再列 ≤maxResults 条（cid | formula | 质量 | InChIKey | 官方页）。',
      '候选列表只枚举，不做加合物判断；无命中会抛错而不是返回空表。',
    ],
  },
  {
    id: 'chebi',
    group: 'chemistry',
    tool: 'chebi_lookup',
    args: { queries: ['glucose'], maxResults: 3 },
    note: [
      'ChEBI 本体检索（EBI OLS4）：每条是「标签 (CHEBI:id) | page | syn: …」加上定义摘录。',
      '结果按 OLS4 相关性排序，第一条不保证是查询分子本身。',
    ],
  },

  // ---- 生物：SXO RefDB 快照优先，官方 KEGG 兜底 ----
  {
    id: 'sxo-kegg-search',
    group: 'biology',
    tool: 'sxo_kegg_search',
    args: { collection: 'compounds', query: 'glucose phosphate', limit: 3 },
    note: [
      '默认 KEGG 来源：SXO RefDB 的 JSON 快照。空白分隔的关键词按 AND 匹配。',
      '快照没有 total；满页时给出 nextOffset/hasMore，只表示可能还有下一页。',
    ],
  },
  {
    id: 'sxo-kegg-compound',
    group: 'biology',
    tool: 'sxo_kegg_compound',
    args: { ids: ['C00031'] },
    note: [
      '逐条取快照条目，输出名称、分子式、精确/分子质量、通路与反应链接和 BRITE 路径。',
      '快照没有 DBLINKS/HMDB 交叉引用字段，不能声称有 HMDB 精确匹配。',
    ],
  },
  {
    id: 'sxo-kegg-pathway',
    group: 'biology',
    tool: 'sxo_kegg_pathway',
    args: { ids: ['map00010'] },
    note: ['快照通路详情：class、description、成员化合物与反应，只接受 map 编号。'],
  },
  {
    id: 'sxo-kegg-pathway-image',
    group: 'biology',
    tool: 'sxo_kegg_pathway',
    args: { ids: ['map00010'], withImage: true },
    note: ['withImage 仅允许一个 id 且无分页，附快照里存的通路 PNG；图是示意图，不是定量证据。'],
  },
  {
    id: 'sxo-kegg-reaction',
    group: 'biology',
    tool: 'sxo_kegg_reaction',
    args: { ids: ['R00010'] },
    note: ['反应详情：definition、equation、remark/comment 及关联化合物、通路。'],
  },
  {
    id: 'sxo-kegg-tree',
    group: 'biology',
    tool: 'sxo_kegg_tree',
    args: { entryId: 'br08001' },
    note: ['先读 BRITE 元数据再读 /tree，返回节点/条目计数与有界树预览。'],
  },
  {
    id: 'sxo-kegg-link',
    group: 'biology',
    tool: 'sxo_kegg_link',
    args: { collection: 'compounds', entryId: 'C00031', target: 'pathways' },
    note: ['单条目的显式关联查询，返回 source/target 对；没有物种库、模块和聚糖。'],
  },
  {
    id: 'sxo-kegg-mass',
    group: 'biology',
    tool: 'sxo_kegg_mass_search',
    args: { mz: 181.0707, adduct: '[M+H]+', ppm: 10, limit: 3 },
    note: [
      '默认质量候选检索：观测 m/z + 指定加合物换算中性精确质量区间，按 |Δppm| 排序。',
      'complete=false 时结果是下界，要缩小范围再说总数。',
    ],
  },
  {
    id: 'sxo-kegg-reverse',
    group: 'biology',
    tool: 'sxo_kegg_pathway_reverse_search',
    args: { pathwayId: 'map00010' },
    note: ['拿一个通路反查示例页的全部注释行，按编号 > 名称 > 分子式给出匹配强度。'],
  },
  {
    id: 'sxo-hmdb',
    group: 'biology',
    tool: 'sxo_hmdb_lookup',
    args: { ids: ['HMDB0000122', 'HMDB0000123'] },
    note: [
      'SXO RefDB 的 HMDB 快照，按 HMDB 页面的分区标签逐行输出；多个 id 用「### id」分节。',
      '查不到的 id 在自己那一节里说明，不会让整批失败。',
    ],
  },
  {
    id: 'sxo-hmdb-batch',
    group: 'biology',
    tool: 'sxo_hmdb_lookup',
    args: {
      ids: [
        'HMDB0000122',
        'HMDB0000190',
        'HMDB0000094',
        'HMDB0000641',
        'HMDB0000148',
        'HMDB0000538',
        'HMDB0000067',
        'HMDB0000112',
      ],
      limit: 8,
    },
    note: ['整批超过字符上限时，放不下的那一项只给预览和存档编号，其余留给下一页。'],
  },
  {
    id: 'kegg-find',
    group: 'biology',
    tool: 'kegg_find',
    args: { query: 'glucose phosphate', db: 'compound', limit: 3 },
    note: [
      'KEGG 在一次检索中按 AND 匹配多个关键词，返回一组 {query, window, entries:[{id,name}]} 和实时来源。',
      'window 是完整结果集的零基分页窗口；limit 只是页大小，不是总量上限。',
    ],
  },
  {
    id: 'kegg-compound',
    group: 'biology',
    tool: 'kegg_compound',
    args: { ids: ['C00031'] },
    note: [
      '按 C 编号取官方条目：names / formula / pathways。身份核验要综合整条记录，不只对照 formula。',
    ],
  },
  {
    id: 'kegg-pathway',
    group: 'biology',
    tool: 'kegg_pathway',
    args: { id: 'map00010' },
    note: ['一次 get 返回通路的 NAME、CLASS 和 DESCRIPTION 摘录；只接受 map 编号。'],
  },
  {
    id: 'kegg-pathway-image',
    group: 'biology',
    tool: 'kegg_pathway',
    args: { ids: ['map00230'], withImage: true },
    note: ['详情模式 + withImage：附该通路的官方 PNG 示意图，每次只允许一个 map。'],
  },
  {
    id: 'kegg-members',
    group: 'biology',
    tool: 'kegg_pathway',
    args: { membersOf: ['map00010', 'map00020'], limit: 3 },
    note: ['一次官方 link 查询两个通路的成员化合物编号，各通路独立分页。'],
  },
  {
    id: 'kegg-mass',
    group: 'biology',
    tool: 'kegg_mass_search',
    args: { mz: 181.0707, adduct: '[M+H]+', ppm: 10, limit: 3 },
    note: ['matches 按 |Δppm| 排序，包含候选 C 编号、加合物、KEGG 的精确质量及有符号质量误差。'],
  },
  {
    id: 'kegg-pathway-annotations',
    group: 'biology',
    tool: 'kegg_pathway_annotations',
    args: { pathwayId: 'map00010' },
    note: ['官方 KEGG 版的通路反查；大通路分页扫描，scanComplete=false 时计数是下界。'],
  },

  // ---- 文献、公网、后端 ----
  {
    id: 'pubmed',
    group: 'literature',
    tool: 'pubmed_search',
    args: { query: 'mass spectrometry imaging lipidomics', maxResults: 2 },
    note: [
      'PubMed 检索（支持 MeSH/字段标签、sort、年份与 pubType 过滤）：总命中数 + 题录 + 摘要。',
    ],
  },
  {
    id: 'europepmc',
    group: 'literature',
    tool: 'europepmc_search',
    args: { query: 'mass spectrometry imaging lipidomics', maxResults: 2 },
    note: [
      'Europe PMC 检索（含预印本、全文标记、被引次数，支持 cursor 翻页）；预印本标注未经同行评审。',
    ],
  },
  {
    id: 'europepmc-fulltext',
    group: 'literature',
    tool: 'europepmc_fulltext',
    args: { pmcid: 'PMC3257301', section: 'methods' },
    note: ['读取开放获取文章的 JATS 全文，可按 section 或 keywords 筛选段落，跳过参考文献。'],
  },
  {
    id: 'exa-web-search',
    group: 'web',
    tool: 'exa_web_search',
    args: { query: 'KEGG REST API documentation find compound', maxResults: 2 },
    note: [
      'Exa 公网检索：若干「Title / URL / Published / Excerpt」块；末尾的引用提醒也是模型能看到的。',
    ],
  },
  {
    id: 'list-files',
    group: 'files',
    tool: 'list_files',
    args: { page: 1, size: 2 },
    note: ['公开数据集列表：表头 total | page + 每行「public_id | 文件名 | 大小 | 日期 | 状态」。'],
  },
  {
    id: 'list-my-files',
    group: 'files',
    tool: 'list_my_files',
    args: { page: 1, size: 2 },
    note: ['当前用户上传的数据集列表（需登录），格式同 list_files。'],
  },
  {
    id: 'file-metadata',
    group: 'files',
    tool: 'get_file_metadata',
    args: { fileId: 'E2eDataset0000001' },
    note: ['按 public_id 取数据集元数据：一层 key: value 摘要。'],
  },
  {
    id: 'list-my-processes',
    group: 'files',
    tool: 'list_my_processes',
    args: { page: 1, size: 2 },
    note: ['当前用户的分析任务：#id | 类型/算法 | 状态 | 创建时间，分页。'],
  },
  {
    id: 'user-quota',
    group: 'files',
    tool: 'get_user_quota',
    note: ['存储和处理配额的一层字段摘要。'],
  },

  // ---- 助手自身：依赖前面已经产生的图片和存档 ----
  {
    id: 'list-figures',
    group: 'system',
    tool: 'list_figures',
    args: { limit: 5 },
    note: ['列出这段对话里保存过的图：编号、来源工具、说明，以及模型现在是否还看得到。'],
  },
  {
    id: 'view-figures',
    group: 'system',
    tool: 'view_figures',
    args: { figures: ['fig-1'] },
    note: ['按编号取回保存过的图；仍在上下文里的图不会重复附上。'],
  },
  {
    id: 'skill',
    group: 'system',
    tool: 'skill',
    args: (_, request) => {
      const name = /## Available Skills\\n- ([\w-]+):/.exec(JSON.stringify(request.system))?.[1]
      return name ? { name } : undefined
    },
    note: ['按名称返回技能的完整 SKILL.md；技能目录在系统提示词里，模型据此决定加载哪一个。'],
  },
  {
    id: 'read-archived-result',
    group: 'system',
    tool: 'read_archived_result',
    args: (captures) => {
      const archiveId = captures.find((capture) => capture.archiveId)?.archiveId
      return archiveId ? { archiveId } : undefined
    },
    note: ['按 archiveId 取回被截断结果的全文，分窗返回并给出续读位置；只读存档，不重跑原工具。'],
  },
]

/** 取出上一个工具的结果，图片另存成文件 */
async function record(entry: Entry & { args: Args }, request: ModelRequest): Promise<Capture> {
  const result = request.messages.at(-1)!.content.find((part) => part.type === 'tool_result')!
  const blocks = (
    typeof result.content === 'string' ? [{ type: 'text', text: result.content }] : result.content
  ) as { type: string; text?: string; source?: { media_type: string; data: string } }[]
  const images: Capture['images'] = []
  for (const { source } of blocks) {
    if (!source) continue
    const bytes = Buffer.from(source.data, 'base64')
    const file = `images/${entry.id}-${images.length + 1}.${source.media_type.split('/')[1]}`
    await writeFile(join(OUT, file), bytes)
    images.push({ file, mime: source.media_type, bytes: bytes.length })
  }
  const text = blocks.map((block) => block.text ?? '').join('')
  const archiveId = /call read_archived_result\("([^"]+)"\)\]/.exec(text)?.[1]
  return { ...entry, isError: result.is_error === true, text, images, archiveId }
}

/** 所有 __ 开头的键都是给读者的注释，其余是真实内容 */
function buildDocument(captures: Capture[], registered: string[]) {
  const names = (list: Capture[]) => [...new Set(list.map(({ tool }) => tool))]
  const captured = names(captures)
  return {
    __whatThisFileIs: [
      '助手的工具在一次真实调用里「模型实际看到的那部分」的逐条实录：调用参数、模型收到的正文、附带的图片。',
      '以 __ 开头的键是本文件的注释；args、text、isError 是工具的真实输入输出。',
    ],
    __howTheseOutputsWereProduced: [
      '真实前端（vite dev server）+ Chromium，走助手真实的对话循环；假模型只负责依次要求调用每个工具。',
      '每条正文取自下一次模型请求里的 tool_result 块，已经过参数校验、超时、字符上限截断和存档。',
      '页面类工具读的是注入的示例结果页（64×48 像素、3 个离子、12 行注释、5 个簇），工具代码和渲染都是真实的。',
      '外部库、文献和网页检索走真实网络；后端与模型由 e2e 离线夹具代替。',
    ],
    __images: [
      `这次有 ${names(captures.filter(({ images }) => images.length)).length} 个工具返回了图片。图片和正文在同一个 tool_result 里，模型按图片看到它们，不是转成文字。`,
      '请求里的形态：content = [ {type:"text"}, {type:"image", source:{type:"base64", media_type, data}} ]。这里把图片按原字节存成文件，路径见每条记录的 images。',
    ],
    __coverage: {
      registeredTools: registered.length,
      capturedTools: captured.length,
      notCaptured: registered.filter((name) => !captured.includes(name)),
      capturedAt: new Date().toISOString(),
    },
    __limitations: [
      'ask_user_question 要等用户回答，web_search 由模型端点执行，都不在这里抓取，见 agent.offline.spec.ts。',
      '列表、任务和配额来自离线夹具（没有数据），只代表格式。',
      '示例结果页的数值只用于展示格式与量级。',
      '外部库的结果是实时数据，重跑会得到不同条目（格式不变）。',
    ],
    tools: Object.fromEntries(
      Object.entries(GROUPS).map(([group, title]) => [
        title,
        captures
          .filter((capture) => capture.group === group)
          .map(({ id, tool, note, args, isError, text, archiveId, images }) => ({
            __id: id,
            __whatThisIs: note,
            tool,
            args,
            ...(isError ? { isError } : {}),
            textChars: text.length,
            ...(archiveId ? { __truncated: '正文超过上限被截断，全文在存档里' } : {}),
            text,
            ...(images.length ? { __imageShows: IMAGE_CONTENT[tool] ?? '工具附图', images } : {}),
          })),
      ]),
    ),
  }
}

test('captures what the model sees from every agent tool', async ({ page, backend }) => {
  test.setTimeout(900_000)
  await mkdir(join(OUT, 'images'), { recursive: true })

  const captures: Capture[] = []
  const queue = ENTRIES.filter(
    ({ tool }) => ONLY?.some((prefix) => tool.startsWith(prefix)) ?? true,
  )
  let running: (Entry & { args: Args }) | undefined
  // 每次请求都带回上一个工具的结果：记下来，再要求调用下一个
  backend.reply = async (route, request) => {
    if (running) captures.push(await record(running, request))
    running = undefined
    while (!running && queue.length) {
      const entry = queue.shift()!
      const args =
        typeof entry.args === 'function' ? entry.args(captures, request) : (entry.args ?? {})
      if (args) running = { ...entry, args }
    }
    await fulfillSse(
      route,
      running ? sseTool(running.tool, running.args, running.id) : sseText('Capture finished.'),
    )
  }

  await page.goto('/vizworkbench')
  await expect(page.getByText('No result selected')).toBeVisible()
  await page.evaluate(async () => {
    const { showSamplePage } = await import('/src/features/agent/__tests__/samplePage.ts')
    showSamplePage()
  })
  const panel = await openAgent(page)
  await panel.getByPlaceholder('Message SXO Harness Agent').fill('Call every tool once')
  await panel.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(panel.getByText('Capture finished.', { exact: true })).toBeVisible({
    timeout: 880_000,
  })

  const registered = backend.requests[0]!.tools!.map(({ name }) => name)
  await writeFile(
    join(OUT, 'tool-outputs.json'),
    JSON.stringify(buildDocument(captures, registered), null, 2),
  )
  for (const { id, isError, text, images } of captures)
    console.log(
      `${isError ? 'ERROR' : 'ok   '} ${id}: ${text.length} chars, ${images.length} images`,
    )
  console.log(`captured ${captures.length} tool outputs -> ${join(OUT, 'tool-outputs.json')}`)

  // 外部服务偶尔不可用，照实记录；页面类工具和用 CAPTURE_ONLY 点名的工具必须真的拿到数据
  const failed = captures.filter(({ group, isError }) => isError && (ONLY || group === 'page'))
  expect(failed.map(({ id, text }) => `${id}: ${text}`)).toEqual([])
})
