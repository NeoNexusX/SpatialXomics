import { expect, test, type Page } from '@playwright/test'

const mobileViewport = { width: 390, height: 844 }
const emptyStorage = { cookies: [], origins: [] }

async function expectNoHorizontalPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    )
    .toBe(true)
}

// 删减记录（2026-12-03 冗余清理）：首页 hero 移动端、auth 表单移动端两条已删
// （首页类 E2E 按用户决定整组下线；auth 表单与 auth.spec 同页仅维度不同）。
// 保留公开数据集控件可读性——数据集浏览是主功能，移动端控件被挤没是真回归。

test.describe('mobile responsive layout', () => {
  test.use({ storageState: emptyStorage, viewport: mobileViewport })

  test('keeps dataset controls readable without page overflow', async ({ page }) => {
    await page.goto('/datasets')

    await expect(page.getByRole('heading', { name: 'Public Datasets' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Search' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add filter' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Upload New Dataset' })).toBeVisible()

    // 排序下拉的 option value 是「字段:方向」复合值（DatasetFilterBar），
    // 不再是裸的 submission_time；用前缀匹配避免方向字面量写死在这里。
    const sort = page
      .locator('select')
      .filter({ has: page.locator('option[value^="submission_time"]') })
    await expect(sort).toBeVisible()
    expect((await sort.boundingBox())!.width).toBeGreaterThan(120)
    await expectNoHorizontalPageOverflow(page)
  })
})

// 已登录壳页移动端 loop（/mydatasets、/workspace、/workspace/new、/profile ×4）
// 已删（2026-12-03）：与各页冒烟用例页面级重复，仅断言维度不同。
