import { test, expect, type Page } from '@playwright/test'
import { sizeToMB, startRawDownload } from './utils.js'

const MAX_DOWNLOAD_MB = 300

// 删减记录（2026-12-03 冗余清理）：Public 侧的 per-page 镜像、排序、下载、
// 随机 Overview 与 My 侧共用同一实现/同一失败模式，各留 My 一份即可；
// My 侧 visualize 入口与 new-analysis 的结果页用例同组件（且跑过 PA 后必
// skip）；each-card-shows 与 page loads 同页连坐。findVisualizableDatasetCard
// 与 expectFileSizeSortApplied 共用体随之移除。

/**
 * 真实下载（/mydatasets）：后端真实返回 CDN 直链 + 浏览器真实经 CDN 下载，
 * 只在 chromium 上跑。按钮、限流提示、资料校验这些前端行为在各浏览器上由
 * datasets.offline.spec.ts 确定地验证，这里不再重复，也不多耗账号的下载配额。
 */
async function expectRealDownloadStarts(page: Page, path: '/mydatasets' | '/datasets') {
  await page.goto(path)
  await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

  const downloadBtns = page.locator('button').filter({ hasText: /Download/ })
  await downloadBtns.first().waitFor({ state: 'visible', timeout: 10_000 })

  // 选第一张 < 300MB 的卡，失败时可复现
  let pick = -1
  for (let i = 0, count = await downloadBtns.count(); i < count && pick < 0; i++) {
    const sizeText = await downloadBtns.nth(i).locator('..').locator('..').locator('p:has-text("File Size:")').innerText()
    if (sizeToMB(sizeText) < MAX_DOWNLOAD_MB) pick = i
  }
  test.skip(pick < 0, `No card under ${MAX_DOWNLOAD_MB}MB on this backend`)

  // 卡片里还有一个内联的 Share Dataset 确认弹窗（h3 常驻 DOM），
  // 用 aria-label 前缀钉死数据集名那个 h3
  const card = downloadBtns.nth(pick).locator('..').locator('..')
  const cardName = (await card.locator('h3[aria-label^="Dataset name:"]').innerText()).replace('Dataset name: ', '').trim()
  expect(cardName).not.toBe('')

  // 只验证下载已开始：不等文件下完，后面立刻取消，省 CDN 流量
  const downloads = await startRawDownload(page, downloadBtns.nth(pick))
  test.skip(downloads === null, 'Account download quota exhausted (HTTP 403)')
  for (const download of downloads!) expect(download.suggestedFilename()).toContain(cardName)
  await Promise.all(downloads!.map((download) => download.cancel().catch(() => {})))
}

/**
 * 打开列表页第一张卡的 Overview（新标签页），验证内容后按 backLabel 返回。
 * My/Public 两套端点与返回按钮文案不同，其余流程逐行相同，共用这一份实现。
 */
async function expectOverviewRoundTrip(
  page: Page,
  path: '/mydatasets' | '/datasets',
  backLabel: 'Back to My Datasets' | 'Back to Public Datasets',
) {
  await page.goto(path)
  await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

  const overviewBtns = page.getByRole('button', { name: 'Overview' })
  await overviewBtns.first().waitFor({ state: 'visible', timeout: 10_000 })
  const count = await overviewBtns.count()
  const pick = count > 1 ? Math.floor(Math.random() * count) : 0
  const [popup] = await Promise.all([page.waitForEvent('popup'), overviewBtns.nth(pick).click()])
  await expect(popup).toHaveURL(/\/overview\/[A-Za-z0-9_-]+/)
  await expect(popup.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 })
  await expect(popup.locator('h1:has-text("Dataset Overview")')).toBeVisible()

  const hasContent = await popup
    .getByRole('button', { name: 'Download' })
    .isVisible()
    .catch(() => false)
  if (hasContent) {
    await expect(popup.getByText('Size', { exact: true })).toBeVisible()
    await expect(popup.getByText(/Sample Info/)).toBeVisible()
    await expect(popup.getByText('File Information')).toBeVisible()
  }

  await popup.getByRole('button', { name: backLabel }).click()
  await expect(popup).toHaveURL(new RegExp(path))
  await expect(popup.getByText('Organism:').first()).toBeVisible()
}

/**
 * Datasets E2E 测试 — 真实后端
 * ==============================
 * PublicDatasets：公开页 /datasets（依赖已有公开数据）
 * MyDatasets：需登录 /mydatasets（基于后端已有真实数据集）
 */

// ============================================================
// My Datasets（需登录，基于后端已有真实数据集）
// ============================================================

test.describe('My Datasets', () => {
  /**
   * 页面加载：quota bar + 数据集卡片
   */
  test('page loads with quota bar and dataset cards', async ({ page }) => {
    await page.goto('/mydatasets')

    await expect(page.locator('h1:has-text("My Datasets")')).toBeVisible()
    await expect(page.getByPlaceholder('Search my datasets')).toBeVisible()

    await expect(page.getByText(/Storage \d/)).toBeVisible()
    await expect(page.getByText(/Files \d/)).toBeVisible()
    await expect(page.getByText(/Processing \d/)).toBeVisible()
    await expect(page.getByText(/Downloads \d/)).toBeVisible()

    await expect(page.getByRole('button', { name: 'Upload New Dataset' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Refresh Status' })).toBeVisible()

    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByText('Organism:').first()).toBeVisible()
  })

  /**
   * 卡片状态/可见性/按钮与 page loads 同页同链路连坐，已删（2026-12-03）。
   */

  test('download — starts the real imzML + ibd download', { tag: '@chromium-only' }, async ({ page }) => {
    // 后端排队实测可到 55s+，留足单次下载的等待
    test.setTimeout(120_000)
    await expectRealDownloadStarts(page, '/mydatasets')
  })

  /** Overview 在新标签页打开，public_id 进路径参数（刷新不丢），可读取 private 数据。 */
  test('overview — opens in a new tab, shows content, then back', async ({ page }) => {
    await expectOverviewRoundTrip(page, '/mydatasets', 'Back to My Datasets')
  })

  /**
   * 服务端排序共用体已删（2026-12-03）：与 Public 侧同实现同失败模式。
   */

  /**
   * Edit 元数据弹窗（非破坏性）：打开即预填文件名、未改动时 Save 保持禁用
   * （差量提交的 dirty 门控）、Cancel 关闭不保存。
   */
  test('edit metadata — opens prefilled dialog, save disabled until dirty, cancel closes', async ({ page }) => {
    await page.goto('/mydatasets')
    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

    const editBtn = page.getByRole('button', { name: 'Edit' }).first()
    await editBtn.waitFor({ state: 'visible', timeout: 10_000 })
    // 在卡片内取数据集名，弹窗副标题应回显它
    const card = editBtn.locator('..').locator('..')
    const cardName = (await card.locator('h3[aria-label^="Dataset name:"]').innerText())
      .replace('Dataset name: ', '')
      .trim()

    await editBtn.click()

    const dialog = page.locator('dialog.modal-open .modal-box')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('h3')).toHaveText('Edit Metadata')
    await expect(dialog.getByText(cardName)).toBeVisible()

    // 刚打开、未改任何字段：差量提交无内容可发 → Save 禁用
    await expect(dialog.getByRole('button', { name: 'Save Changes' })).toBeDisabled()

    // 只读的文件格式字段不再展示；可编辑的仪器参数仍正常显示
    await expect(dialog.locator('[data-field="spectrum_mode"]')).toHaveCount(0)
    await expect(dialog.locator('[data-field="storage_mode"]')).toHaveCount(0)
    await expect(dialog.locator('[data-field="polarity"] select')).toBeVisible()
    await expect(dialog.locator('[data-field="mz"] input')).toBeVisible()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('dialog.modal-open')).toHaveCount(0)
  })

  // visualize 入口用例已删（2026-12-03）：结果页断言由 new-analysis 的 PA 链路
  // 覆盖同套组件，且该入口跑过一次 PA 后必然 skip。
})

// ============================================================
// Public Datasets（依赖已有的公开数据）
// ============================================================

test.describe('Public Datasets', () => {
  test('page loads and renders dataset cards with metadata', async ({ page }) => {
    await page.goto('/datasets')

    await expect(page.locator('h1:has-text("Public Datasets")')).toBeVisible()
    await expect(page.getByPlaceholder('Search datasets')).toBeVisible()

    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

    await expect(page.getByText('Organism:').first()).toBeVisible()
    await expect(page.getByText('Organism Part:').first()).toBeVisible()
    await expect(page.getByText('Ionisation Source:').first()).toBeVisible()
    await expect(page.getByText('Analyzer:').first()).toBeVisible()
    await expect(page.getByText('File Size:').first()).toBeVisible()
    await expect(page.getByText('Submitted by:').first()).toBeVisible()
    await expect(page.getByText('Submit Time:').first()).toBeVisible()
  })

  test('pagination shows page info and can go to next page', async ({ page }) => {
    await page.goto('/datasets')
    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

    const perPageSelect = page.locator('label:has-text("Per page")').locator('..').locator('select')
    // 每页条数选项来自 config.json（pagination.pageSizeOptions），不写死具体数值
    const firstSize = await perPageSelect.locator('option').first().getAttribute('value')
    await perPageSelect.selectOption(firstSize!)

    const summary = page.getByText(/Page 1 of \d+/).first()
    await expect(summary).toBeVisible()
    await expect(page.getByText(/records/)).toBeVisible()

    // 公开数据可能只有一页；PaginationBar 的 Next 只用 class 视觉禁用（无原生 disabled），
    // Playwright 的 isEnabled() 恒为 true，所以按总页数判断而不是按钮状态。
    const totalPages = Number((await summary.innerText()).match(/of\s+(\d+)/)?.[1] ?? 1)
    if (totalPages > 1) {
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })
      await expect(page.getByText('Organism:').first()).toBeVisible()
    }
  })

  // 已删（2026-12-03，与 My 侧同实现/同失败模式或被包含）：per-page 镜像
  // config、服务端排序、真实下载、随机 Overview、filter 面板开关。

  /**
   * Filter 真实生效（服务端）：filename 单值模糊匹配。用第一张卡的名字片段
   * （含 hash 前缀，唯一命中）做筛选——先确认请求体带上 filename（防「面板只改
   * UI 不发请求」的假阳性），再验证卡片确实只剩命中的；Reset 后请求体清空、
   * 列表恢复原样（默认排序不变，首卡应回到原来的名字）。
   */
  test('filter — filename applies server-side and Reset restores the list', async ({ page }) => {
    await page.goto('/datasets')
    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

    const firstName = (
      await page.locator('h3[aria-label^="Dataset name:"]').first().innerText()
    ).replace('Dataset name: ', '').trim()
    // 取 "hash_物种_器官" 三段：足够唯一，又不绑死完整文件名
    const fragment = firstName.split('_').slice(0, 3).join('_')

    await page.getByRole('button', { name: 'Add filter' }).click()
    await page.getByPlaceholder('Filename', { exact: true }).fill(fragment)

    const [applyResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/files/list_files')),
      page.getByRole('button', { name: 'Apply' }).click(),
    ])
    // 过滤条件在 POST body（分页/排序在 query string，见 datasetApi.listFilePage）
    expect(applyResp.request().postDataJSON()).toMatchObject({ filename: fragment })
    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

    const names = await page.locator('h3[aria-label^="Dataset name:"]').allInnerTexts()
    expect(names.length, '按第一张卡的片段筛选，至少命中它自己').toBeGreaterThanOrEqual(1)
    for (const n of names) expect(n).toContain(fragment)

    // Reset：面板重开（Apply 后自动关闭），请求体回到无筛选
    await page.getByRole('button', { name: 'Add filter' }).click()
    const [resetResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/files/list_files')),
      page.getByRole('button', { name: 'Reset' }).click(),
    ])
    expect(resetResp.request().postDataJSON().filename ?? '').toBe('')
    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 })

    await expect(page.locator('h3[aria-label^="Dataset name:"]').first()).toHaveText(firstName)
  })
})
