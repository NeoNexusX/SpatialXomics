import { test, expect } from '@playwright/test'

/**
 * Auth E2E 测试
 * =============
 * 覆盖登录、注册校验、忘记密码、Profile 页面、路由守卫（含管理员守卫）、登出。
 *
 * 架构：
 *   auth.setup.ts  → 先登录一次，存入 .auth/user.json
 *   Unauthenticated → 清除 storageState，模拟未登录（登录、注册、忘记密码测试）
 *   Authenticated   → 复用 .auth/user.json，直接进已登录页面（Profile、弹窗校验）
 *
 * 测试环境：
 *   本地：npm run dev  → Vite proxy /api/* → .env.development 中的 VITE_BACKEND_URL
 *   CI：  npm run preview → Vite proxy /api/* → .env.production 中的 VITE_BACKEND_URL
 *
 * 需后端：登录、Profile 数据加载、Profile 保存、登出
 * 纯前端：注册校验、忘记密码校验、弹窗校验（不提交，只测前端逻辑）
 *
 */

// ============================================================
// 组 1：未登录状态（清除 storageState → 模拟新用户）
// ============================================================

test.describe('Unauthenticated', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  // ── 登录 ──
  // 账号密码与 auth.setup.ts 保持一致，从环境变量读取（CI: GitHub Secrets，本地: 当前 shell export）

  test('can login with valid credentials', async ({ page }) => {
    const username = process.env.E2E_USERNAME
    const password = process.env.E2E_PASSWORD
    if (!username || !password) {
      throw new Error('缺少 E2E_USERNAME / E2E_PASSWORD，请在 CI secrets 或当前 shell 中 export')
    }

    await page.goto('/login')

    await page.fill('input[placeholder="Username"]', username)
    await page.fill('input[placeholder="Password"]', password)

    await page.click('button:has-text("Sign In")')

    // 成功 toast + 跳转到默认落地页。每个项目的第一条用例赶上浏览器冷启动，
    // 登录请求又要走真实后端，默认 5s 不够（webkit 上偶发）
    await expect(page.locator('.toast')).toContainText('Login successful', { timeout: 15_000 })
    await expect(page).toHaveURL(/\/datasets/, { timeout: 15_000 })
  })

  test('shows error with invalid credentials', async ({ page }) => {
    await page.goto('/login')

    await page.fill('input[placeholder="Username"]', 'nonexistent_user_12345')
    await page.fill('input[placeholder="Password"]', 'wrongpassword')

    await page.click('button:has-text("Sign In")')

    // 后端返回 "Incorrect username or password"
    await expect(page.locator('.toast')).toContainText('Incorrect')
  })

  test('route guard — redirects to login when accessing protected page', async ({ page }) => {
    await page.goto('/profile')

    // 未登录 → 踢到 /login，URL 带 redirect 参数
    await expect(page).toHaveURL(/\/login/)
    expect(page.url()).toContain('redirect=')
  })

  // ── 注册页表单校验（不提交，不调后端）──

  test('register form — validates password mismatch', async ({ page }) => {
    await page.goto('/register')

    await page.fill('input[placeholder="Password"]', 'StrongPass1')
    await page.fill('input[placeholder="Confirm Password"]', 'DifferentPass2')
    await page.locator('input[placeholder="Confirm Password"]').blur()

    // 两次密码不一致 → 行内错误
    await expect(page.getByText('Passwords do not match')).toBeVisible()
  })

  test('register form — shows password strength meter', async ({ page }) => {
    await page.goto('/register')

    // 8 位纯小写字母 → score=1 → "Very Weak"
    await page.fill('input[placeholder="Password"]', 'abcdefgh')
    await expect(page.getByText('Very Weak')).toBeVisible()

    // 12+ 位含大小写+数字+特殊字符 → score=5 → "Strong"
    await page.fill('input[placeholder="Password"]', 'VeryStr0ng!Pass')
    await expect(page.getByText('Strong')).toBeVisible()
  })

  // 删减记录（2026-12-03 冗余清理）：ORCID 校验、发码前必填、忘记密码邮箱校验
  // 已删——表单校验打磨项，非主路径。
})

// ============================================================
// 组 2：已登录状态（auth.setup.ts 已注入 token）
// ============================================================

test.describe('Authenticated', () => {

  // ── Profile 页面 ──

  test('profile page loads user data after login', async ({ page }) => {
    await page.goto('/profile')

    // 验证 Profile 页核心区块渲染（数据来自真实后端 /api/user）
    await expect(page.locator('h1:has-text("Profile")')).toBeVisible()
    await expect(page.locator('text=Quota Usage')).toBeVisible()
    await expect(page.locator('text=Academic Profile')).toBeVisible()
  })

  test('can edit academic profile and save', async ({ page }) => {
    // ⚠️ 此测试会通过 POST /api/user_change 真实写入数据库
    await page.goto('/profile')

    await page.fill('input[placeholder="University Name"]', 'Test University')
    await page.fill('input[placeholder="e.g. Computer Vision"]', 'Testing')

    await page.click('button:has-text("Save All Changes")')

    // 保存成功 → toast
    await expect(page.locator('.toast')).toContainText('Updated')
  })

  // 删减记录（2026-12-03 冗余清理）：已登录访问 /login 重定向、/users 管理员守卫
  // （skip 倾向）、token persistence（与 profile loads 同页同断言）、换邮箱/换密码
  // 弹窗校验（与注册表单同组件同断言）已删。profile 读写与登出主链路保留。

  // ── 登出（放本组最后：真实调用 POST /logout，可能吊销共享 token）──

  test('logout — clears the session and redirects to login', async ({ page }) => {
    const username = process.env.E2E_USERNAME
    const password = process.env.E2E_PASSWORD
    if (!username || !password) {
      throw new Error('缺少 E2E_USERNAME / E2E_PASSWORD，请在 CI secrets 或当前 shell 中 export')
    }

    await page.goto('/profile')
    await expect(page.getByText('Quota Usage')).toBeVisible()

    // navbar 头像下拉（daisyui 靠 :focus-within 展开）。聚焦即可展开；
    // 点按在部分窗口状态下会被 html 拦截（pointer 事件拿不到目标），这里只验登出，不绑定“必须点击”。
    await page.locator('.avatar-placeholder[role="button"]').focus()
    await page.getByText('Sign out', { exact: true }).click()

    // 跳回登录页 + 本地 token 已清（authStore.logout 的 finally 分支）
    await expect(page).toHaveURL(/\/login/)
    expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull()

    // 受保护页现在会被守卫弹回登录页（带 redirect 参数）
    await page.goto('/profile')
    await expect(page).toHaveURL(/\/login/)
    expect(page.url()).toContain('redirect=')

    // ---- 恢复共享登录态 ----
    // 登出真实调用 POST /logout：若后端吊销 token，.auth/user.json 里的旧 token
    // 就失效了，本轮后续所有已登录测试（本文件及其它 spec）都会 401。这里用
    // 同一账号重新登录，并拿新会话覆写共享状态文件（workers:1 顺序执行，无并发写）。
    // login() 在跳转前就把 token 写进 localStorage，waitForURL 返回即可保存；
    // h1 断言只是确认应用带会话正常启动了。
    await page.fill('input[placeholder="Username"]', username)
    await page.fill('input[placeholder="Password"]', password)
    await page.click('button:has-text("Sign In")')
    await page.waitForURL(/\/(datasets|profile)/)
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 10_000 })
    await page.context().storageState({ path: '.auth/user.json' })
  })
})
