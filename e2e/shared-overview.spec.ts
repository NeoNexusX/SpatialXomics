import { test, expect } from '@playwright/test'
import { publicFiles, SESSION_FILE } from './utils.js'

/**
 * 公开 Overview 分享链接 E2E — 真实后端
 * ====================================
 * 路由 /s/:token（router/index.ts 的 SharedDatasetOverview）。
 * token 是 16 位 public_id 明文。
 *
 * 后端契约：分享内容也需要登录态——匿名访问 401，页面就地渲染
 * 「登录 / 注册」引导（useDatasetDetail.requiresAuth），不再直接出内容。
 * 因此分两组：
 *   - 未登录（默认清空登录态）：登录引导 / 无效链接 / Back 回公开列表
 *   - 已登录：分享链接打开内容；合法格式但后端无此文件 → No data
 */

/** 刻意拼一个格式合法（16 位 base62）但后端不存在的 public_id */
const NONEXISTENT_PUBLIC_ID = 'NoSuChId00000000'

test.describe('Shared Dataset Overview — signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('shows a sign-in gate instead of dataset content', async ({ page, request }) => {
    const [file] = await publicFiles(request)
    await page.goto(`/s/${file!.public_id}`)
    await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 })

    // 匿名 401 → 登录/注册引导；数据内容不出现在页面或 a11y 树里。
    // 导航栏里也有 Sign in，所以限定在 main 里找
    const main = page.getByRole('main')
    await expect(
      main.getByRole('heading', { name: 'Sign in to view dataset details' }),
    ).toBeVisible()
    await expect(main.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Register' })).toBeVisible()
    await expect(page.getByText(file!.filename)).toHaveCount(0)
    await expect(page.getByText('Invalid share link')).toHaveCount(0)
  })

  // 「Back to Public Datasets」返回用例已删（2026-12-03）：与 datasets.spec
  // overview 的 Back 断言同链路同文案。
})

test.describe('Shared Dataset Overview — signed in', () => {
  // 后端要求分享内容也带登录态；这组复用 auth setup 存的登录态
  test.use({ storageState: SESSION_FILE })

  test('opens a shared dataset and shows its content', async ({ page, request }) => {
    const [file] = await publicFiles(request)
    await page.goto(`/s/${file!.public_id}`)
    await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 })

    await expect(page.locator('h1:has-text("Dataset Overview")')).toBeVisible()
    await expect(page.getByText(file!.filename).first()).toBeVisible()
    await expect(page.getByText('File Information')).toBeVisible()
    await expect(page.getByText('Invalid share link')).toHaveCount(0)
  })

  test('reports a link that decodes but points nowhere', async ({ page }) => {
    // 格式合法、后端无此公开文件 → 不是「链接无效」，而是「查不到数据」
    await page.goto(`/s/${NONEXISTENT_PUBLIC_ID}`)

    await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByText('No data', { exact: true })).toBeVisible()
  })
})
