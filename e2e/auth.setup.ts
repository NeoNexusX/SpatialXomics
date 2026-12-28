import { test as setup } from '@playwright/test'
import { signInAndSave } from './utils.js'

/**
 * Auth Setup — 全局登录初始化
 * ============================
 * 在所有测试之前运行（playwright.config.ts 中 setup project），
 * 只跑一次，用真实账号登录后把 token/localStorage/cookie 保存到 .auth/user.json。
 *
 * 使用场景：
 *   - Authenticated 组的测试通过 storageState: '.auth/user.json' 复用此登录态
 *   - Unauthenticated 组的测试通过 storageState: { cookies: [], origins: [] } 清除
 *
 * .auth/ 目录已加入 .gitignore，不会提交。
 *
 * 账号密码不硬编码，从环境变量读取：
 *   - CI：由 GitHub Secrets（E2E_USERNAME / E2E_PASSWORD）注入
 *   - 本地：运行 Playwright 前 export（Vite 的 env/ 文件不会注入测试进程）
 */
setup('authenticate', async ({ page }) => {
  await page.goto('/login')
  await signInAndSave(page)
})
