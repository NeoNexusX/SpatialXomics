import { test, expect, fileRecord, processRecord } from './fixtures/offline.js'
import { processRow } from './utils.js'

test('entry links navigate below the analysis quota and ignore direct conversions', async ({ page, backend }) => {
  // 总共六条记录，但两条直转不占配额；入口行为不依赖 CI 账号遗留了多少任务。
  backend.processes = [
    ...Array.from({ length: 4 }, (_, index) => processRecord(index + 1)),
    processRecord(5, { params_json: '__RAW_CONVERT__' }),
    processRecord(6, { params_json: '__RAW_CONVERT__' }),
  ]
  await page.goto('/workspace')
  await page.getByRole('button', { name: 'New Task', exact: true }).click()
  await expect(page).toHaveURL(/\/workspace\/new$/)
  await expect(page.getByRole('heading', { name: 'Create New Analysis', exact: true })).toBeVisible()

  await page.goto('/workspace')
  await page.getByRole('link', { name: 'Go to MyDatasets', exact: true }).click()
  await expect(page).toHaveURL(/\/mydatasets$/)
  await expect(page.getByRole('heading', { name: 'My Datasets', exact: true })).toBeVisible()
})

// 删减记录（2026-12-03 冗余清理）：以下四条已删——
// - 配额提醒弹窗（useAnalysisQuota 单测覆盖 accept/dismiss 契约）
// - 搜索提交/分页重置/清空过滤（useWorkspaceDashboard 单测逐条覆盖）
// - 删除失败保留行可重试（formatErrorMessage 单测覆盖错误提升）
// - 参数清空拦截提交（useAnalysisBuilder 单测同一契约）
// 离线 PA 镜像保留：与真实 PA journey 同链路但失败模式不同（前端链路 vs 后端
// 契约），是真实用例红时的前后端归因判别器。

test('deletes only after confirmation and falls back when the last row of a page is removed', async ({ page, backend }) => {
  backend.processes = [processRecord(1), processRecord(2), processRecord(3)]
  await page.goto('/workspace')
  await expect(page.getByRole('row').filter({ hasText: 'Brain_1' })).toBeVisible()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  const row = page.getByRole('row').filter({ hasText: 'Brain_3' })
  await row.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: 'Delete Result' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(backend.deleted).toEqual([])
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Delete', exact: true }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('row').filter({ hasText: 'Brain_1' })).toBeVisible()
  await expect(row).toHaveCount(0)
  expect(backend.deleted).toEqual([3])
  expect(backend.lists.at(-1)?.page).toBe(1)
  const completed = page.getByText('Successfully completed', { exact: true }).locator('..')
  await expect(completed.getByText('2', { exact: true })).toBeVisible()
})

test('shows failed-task details and limits actions on running tasks', async ({ page, backend }) => {
  backend.processes = [
    processRecord(1, { status: 'failed', error_message: 'Invalid mass axis in source data' }),
    processRecord(2, { status: 'processing', finished_at: null }),
  ]
  await page.goto('/workspace')
  await page.getByRole('row').filter({ hasText: 'Brain_1' }).getByRole('button', { name: 'View', exact: true }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: 'Invalid mass axis in source data' })
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/workspace$/)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  const running = page.getByRole('row').filter({ hasText: 'Brain_2' })
  await expect(running.getByText('Running', { exact: true })).toBeVisible()
  await expect(running.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)
  await expect(running.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
})

test('sends an expired session to login and returns to the page after signing in', async ({ page, backend }) => {
  backend.userStatus = 401
  await page.goto('/workspace')
  await expect(page).toHaveURL(/\/login\?redirect=\/workspace$/)
  await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull()

  backend.userStatus = 200
  await page.getByPlaceholder('Username').fill('e2e-user')
  await page.getByPlaceholder('Password').fill('e2e-password')
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  await expect(page).toHaveURL(/\/workspace$/)
})

test('drops the methods a dataset cannot run instead of submitting hidden selections', async ({ page, backend }) => {
  // 未选数据集时五组方法全部可见，而 centroid + continuous 只支持归一化。
  backend.files = [fileRecord('E2eDataset000001', { filename: '69bdd1_Human_Kidney_DESI_50_Negative.imzML', spectrum_mode: 'centroid', storage_mode: 'continuous' })]
  await page.goto('/workspace/new')
  await page.locator('.tab:has-text("My Datasets")').click()
  const method = (text: RegExp) => page.locator('details[open] label').filter({ hasText: text })
  for (const name of [/Savitzky/, /SNIP/, /Standard Peak Detection/, /Default/]) await method(name).click()

  await page.locator('li').filter({ hasText: '69bdd1_Human_Kidney' }).click()
  await expect(page.getByText(/centroid \+ continuous/)).toBeVisible()

  // 界面上只剩归一化且尚未勾选：被隐藏的勾选不能继续让按钮可点
  await expect(page.getByRole('button', { name: 'Start Analysis', exact: true })).toBeDisabled()

  await method(/\bTIC\b/).click()
  await page.getByRole('button', { name: 'Start Analysis', exact: true }).click()
  await expect(page).toHaveURL(/\/workspace$/)
  expect(backend.created).toEqual([
    { file_public_id: 'E2eDataset000001', algorithms: { normalization: expect.anything() } },
  ])
})

test('creates a Peak Alignment task from a dataset and follows it to completion', async ({ page, backend }) => {
  // 新建的是 #2，旁边保留 #20；文件名以数字开头，覆盖 ID 前缀和跨单元格文本拼接。
  backend.processes = [processRecord(20)]
  backend.files = [fileRecord('E2eDataset000001', { filename: '69bdd1_Human_Kidney_DESI_50_Negative.imzML', spectrum_mode: 'centroid', storage_mode: 'processed' })]
  await page.goto('/workspace/new')
  await expect(page.getByRole('button', { name: 'Start Analysis', exact: true })).toBeDisabled()
  await page.locator('.tab:has-text("My Datasets")').click()
  await page.locator('li').filter({ hasText: '69bdd1_Human_Kidney' }).click()
  await page.locator('details[open] label').filter({ hasText: 'Default' }).click()
  await page.getByRole('button', { name: 'Start Analysis', exact: true }).click()

  await expect(page).toHaveURL(/\/workspace$/)
  expect(backend.created).toEqual([{ file_public_id: 'E2eDataset000001', algorithms: { peak_align: expect.anything() } }])
  const row = processRow(page, 2)
  await expect(row.getByText('Running', { exact: true })).toBeVisible()
  await expect(row).toContainText('Peak Alignment')
  await expect(row.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)

  backend.processes[0]!.status = 'completed'
  backend.processes[0]!.finished_at = new Date().toISOString()
  await page.reload()
  await expect(row.getByText('Completed', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', { name: 'View', exact: true })).toBeVisible()
})
