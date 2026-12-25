import {
  expect,
  test,
  type APIRequestContext,
  type Download,
  type Locator,
  type Page,
} from '@playwright/test'

/**
 * E2E 测试共享工具函数
 */

/** 登录态文件，auth.setup.ts 写入，已登录的用例共用 */
export const SESSION_FILE = '.auth/user.json'

/** 测试账号从环境变量读：CI 用 GitHub Secrets，本地在当前 shell 里 export */
function credentials(): { username: string; password: string } {
  const { E2E_USERNAME: username, E2E_PASSWORD: password } = process.env
  if (!username || !password) {
    throw new Error('缺少 E2E_USERNAME / E2E_PASSWORD，请在 CI secrets 或当前 shell 中 export；离线回归可运行 npm run test:e2e:offline')
  }
  return { username, password }
}

/** 在登录页用测试账号提交，结果由调用方断言 */
export async function signIn(page: Page): Promise<void> {
  const { username, password } = credentials()
  await page.fill('input[placeholder="Username"]', username)
  await page.fill('input[placeholder="Password"]', password)
  await page.click('button:has-text("Sign In")')
}

/** 在登录页登录，等落地页出来后把登录态写进 SESSION_FILE */
export async function signInAndSave(page: Page): Promise<void> {
  await signIn(page)
  // login() 在跳转前就写好了 token。不等 networkidle：落地页有远程预览图，
  // 卡住会让所有依赖登录态的用例一起不运行
  await page.waitForURL((url) => url.pathname !== '/login')
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 10_000 })
  await page.context().storageState({ path: SESSION_FILE })
}

/** 公开列表最前面的 count 个数据集；后端没有这么多时跳过当前用例 */
export async function publicFiles(
  request: APIRequestContext,
  count = 1,
): Promise<{ public_id: string; filename: string }[]> {
  const res = await request.post(`/api/files/list_files?page=1&size=${count}`, { data: {} })
  const files = res.ok() ? ((await res.json())?.data ?? []) : []
  test.skip(files.length < count, `需要 ${count} 个公开数据集`)
  return files
}

/**
 * 用接口建一个临时集合，交给 run 用完后删除，不依赖后端的存量集合。
 * request 不带页面的登录态，所以先登录拿 token。
 */
export async function withTemporaryCollection(
  request: APIRequestContext,
  name: string,
  memberCount: number,
  run: (publicId: string) => Promise<void>,
): Promise<void> {
  const members = await publicFiles(request, memberCount)
  const login = await request.post('/api/login', { form: credentials() })
  test.skip(!login.ok(), '登录失败，无法建临时集合')
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` }

  const created = await request.post('/api/collections', {
    headers,
    data: { name, file_public_ids: members.map((file) => file.public_id) },
  })
  const publicId = (await created.json())?.public_id
  test.skip(!publicId, '临时集合创建失败')
  try {
    await run(publicId)
  } finally {
    await request.delete(`/api/collections/${publicId}`, { headers })
  }
}

/**
 * 解析含 "X.X KB/MB/GB/TB" 的文本为 MB。
 * 无法解析时返回 Infinity，便于在过滤逻辑中直接跳过（sizeToMB(text) < max 恒为 false）。
 */
export function sizeToMB(text: string | null): number {
  if (!text) return Infinity
  const m = text.match(/([\d.]+)\s*(KB|MB|GB|TB)/i)
  if (!m) return Infinity
  const v = parseFloat(m[1])
  switch (m[2].toUpperCase()) {
    case 'KB': return v / 1024
    case 'MB': return v
    case 'GB': return v * 1024
    case 'TB': return v * 1024 * 1024
    default: return Infinity
  }
}

/**
 * 跑算法 / 可视化任务（explore raw-convert、new-analysis submit）用的真实数据集，
 * 按名称优先匹配（先后端搜 Ecoli，没有再搜 Human）。
 *
 * 不能用 1KB 合成 imzML（spectrumList count=0 + 随机 ibd）：后端解析必然失败，
 * 任务 Failed，等待 Completed 的断言会超时。必须换成后端上真实存在的 MSI 数据集。
 */
export const ALGO_DATASET_NAMES = [
  'a6e46f_Ecoli_Brain_MALDI_49_Negative',
  '69bdd1_Human_Kidney_DESI_50_Negative',
] as const

/**
 * 按任务编号单元格精确找行，避免 #2 命中 #20。
 * 不匹配整行文本：相邻单元格会拼成 "Process #269bdd1_Human..."，
 * 数字开头的数据集名会让 ID 后面的数字边界判断失效。
 */
export function processRow(page: Page, id: number): Locator {
  return page.getByRole('row').filter({
    has: page.getByRole('cell', { name: `Process #${id}`, exact: true }),
  })
}

/** 下载前的资料校验只等 GET /user，download_raw 也是毫秒级返回链接，20s 没结果就不用再等了 */
const LINK_TIMEOUT_MS = 20_000

/**
 * 点击真实下载按钮，等浏览器开始下载 imzML + ibd。
 *
 * 链路分三段：资料校验（拦截时只有 warning toast）→ GET download_raw 取 CDN 直链 → 隐藏 iframe
 * 打开链接。只等 download 事件的话，任何一段断掉都只能得到一句超时，所以这里逐段检查，
 * 失败信息写明卡在哪一段；CDN 那段会带上每个文件的响应状态（只记路径，不含查询参数）。
 *
 * @returns 已开始的下载；账号下载配额用完（403）时返回 null，属于环境因素，由调用方 skip
 */
export async function startRawDownload(page: Page, trigger: Locator, timeout = 90_000): Promise<Download[] | null> {
  const downloads: Download[] = []
  const network = new Map<string, string>()
  const pathOf = (url: string) => new URL(url).pathname
  page.on('download', (download) => downloads.push(download))
  page.on('response', (response) => network.set(pathOf(response.url()), `HTTP ${response.status()}`))
  page.on('requestfailed', (request) => {
    const path = pathOf(request.url())
    if (!network.has(path)) network.set(path, request.failure()?.errorText ?? 'failed')
  })

  const linked = page
    .waitForResponse((r) => /\/files\/\w+\/download_raw$/.test(pathOf(r.url())), { timeout: LINK_TIMEOUT_MS })
    .catch(() => null)
  const warning = page.locator('.toast .alert-warning').first()
  const refused = warning.waitFor({ timeout: LINK_TIMEOUT_MS }).then(() => 'refused' as const, () => null)
  await trigger.click()

  const outcome = await Promise.race([linked, refused])
  if (outcome === 'refused') throw new Error(`Download refused before requesting links: ${await warning.innerText()}`)
  if (!outcome) throw new Error(`GET download_raw did not answer within ${LINK_TIMEOUT_MS / 1000}s`)
  if (outcome.status() === 403) return null
  if (!outcome.ok()) throw new Error(`GET download_raw → HTTP ${outcome.status()}: ${await outcome.text()}`)

  const { files } = (await outcome.json()) as { files: { filename: string; url: string }[] }
  expect(files.length, 'download_raw should return imzML + ibd links').toBeGreaterThanOrEqual(2)
  // toast 3s 后自动消失，CDN 响应可能更慢，要在等下载事件之前断言
  await expect(page.getByText('Download started')).toBeVisible()
  try {
    await expect.poll(() => downloads.length, { timeout, intervals: [500, 1000, 2000] }).toBeGreaterThanOrEqual(files.length)
  } catch {
    const status = files.map((f) => `${f.filename}: ${network.get(pathOf(f.url)) ?? 'no response'}`).join('; ')
    throw new Error(`${downloads.length}/${files.length} downloads started within ${timeout / 1000}s (${status})`)
  }
  return downloads
}
