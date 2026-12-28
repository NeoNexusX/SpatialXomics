import type { Locator, Page } from '@playwright/test'
import { test, expect, fileRecord, CDN_ORIGIN } from './fixtures/offline.js'

const PUBLIC_ID = 'E2eDataset000001'

test('switching lists resets search, cards and personal actions without reloading', async ({ page, backend }) => {
  backend.files = [
    fileRecord(PUBLIC_ID, { filename: 'Shared.imzML' }),
    fileRecord('E2eDataset000002', { filename: 'Private sample.imzML', is_public: false }),
  ]
  await page.goto('/mydatasets')
  const privateCard = page.getByText('Private sample', { exact: true })
  const refresh = page.getByRole('button', { name: 'Refresh Status' })
  await expect(privateCard).toBeVisible()
  await expect(refresh).toBeVisible()
  await page.getByPlaceholder('Search my datasets').fill('personal query')

  // 通过站内导航复用路由组件，整页跳转无法覆盖状态残留。
  await page.locator('summary').filter({ hasText: 'Datahub' }).click()
  await page.getByRole('link', { name: 'Public Datasets', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Public Datasets' })).toBeVisible()
  await expect(page.getByPlaceholder('Search datasets')).toHaveValue('')
  await expect(page.getByText('Shared', { exact: true })).toBeVisible()
  await expect(privateCard).toHaveCount(0)
  await expect(refresh).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)

  await page.goBack()
  await expect(privateCard).toBeVisible()
  await expect(refresh).toBeVisible()
  await expect(page.getByPlaceholder('Search my datasets')).toHaveValue('')
})

test('collection ownership comes from is_owner and admin access stays separate', async ({ page, backend }) => {
  // 展示名故意与当前用户相同，防止前端退回用户名比较。
  const collection = {
    public_id: 'E2eCollection002', name: 'Shared Atlas', owner_username: 'e2e-user',
    is_owner: false, member_count: 0, members: [],
  }
  await page.route('**/api/collections/**', async (route) => {
    const list = new URL(route.request().url()).pathname.endsWith('/list_all')
    await route.fulfill({ json: list ? { data: [collection] } : collection })
  })
  await page.goto('/collections')
  await expect(page.getByText('Public Collection', { exact: true })).toBeVisible()
  await expect(page.getByText('My Collection', { exact: true })).toHaveCount(0)
  await page.goto(`/collections/overview/${collection.public_id}`)
  await expect(page.getByRole('heading', { name: collection.name })).toBeVisible()
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  await expect(edit).toHaveCount(0)
  backend.profile.identity = 'admin'
  await page.reload()
  await expect(edit).toBeVisible()
})

// 放不下时换排版，图片不缩小
test.describe('narrow layouts', () => {
  const box = async (locator: Locator) => (await locator.boundingBox())!
  const bottom = (b: { y: number; height: number }) => b.y + b.height

  test('cards stack name, picture, details and actions by their own width', async ({ page, backend }) => {
    backend.files = [fileRecord(PUBLIC_ID)]
    await page.goto('/datasets')
    const share = page.getByRole('button', { name: 'Share', exact: true })
    await expect(share).toBeVisible()
    const measure = async () => ({
      name: await box(page.locator('h3[aria-label^="Dataset name:"]')),
      picture: await box(page.locator('figure')),
      details: await box(page.locator('p', { hasText: 'Human (Homo sapiens)' })),
      share: await box(share),
    })

    // 平板是两列，每张卡片和手机上一样窄
    for (const width of [390, 820]) {
      await page.setViewportSize({ width, height: 1000 })
      const { name, picture, details, share } = await measure()
      expect(picture.y).toBeGreaterThanOrEqual(bottom(name))
      expect(details.y).toBeGreaterThanOrEqual(bottom(picture))
      expect(share.y).toBeGreaterThanOrEqual(bottom(details))
      expect(picture.width).toBeGreaterThan(300)
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    const { picture, details, share: action } = await measure()
    expect(details.x).toBeGreaterThanOrEqual(picture.x + picture.width)
    expect(action.x).toBeGreaterThanOrEqual(details.x + details.width)
    expect(picture.width).toBeGreaterThan(240)
  })

  test('collection members stack on phones and are removed from a bottom bar', async ({ page }) => {
    let members = ['A', 'B', 'C', 'D'].map((id) =>
      fileRecord(`E2eMember000000${id}`, { filename: `Section_${id}.imzML` }),
    )
    await page.route('**/api/collections/**', async (route) => {
      if (route.request().method() === 'DELETE') {
        const { file_public_ids: removed } = route.request().postDataJSON() as { file_public_ids: string[] }
        members = members.filter((member) => !removed.includes(member.public_id))
        return route.fulfill({ json: { removed, skipped: [] } })
      }
      await route.fulfill({ json: {
        public_id: 'E2eCollection001', name: 'Atlas', owner_username: 'e2e-user',
        is_owner: !!route.request().headers().authorization, member_count: members.length, members,
      } })
    })
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/collections/overview/E2eCollection001')

    // 名称和下载按钮之间隔着整行宽的大图
    const name = page.getByText('Section_A.imzML')
    await expect(name).toBeVisible()
    const download = await box(page.getByRole('button', { name: 'Download Section_A.imzML' }))
    expect(download.y - bottom(await box(name))).toBeGreaterThan(200)

    const remove = page.getByRole('button', { name: /^Remove Selected/ })
    await expect(remove).toHaveCount(0)
    await page.getByRole('checkbox', { name: 'Select Section_A.imzML' }).check()
    await expect(remove).toHaveText('Remove Selected (1)')
    await expect(remove).toBeInViewport()
    await remove.click()
    await expect(name).toHaveCount(0)
    await expect(page.getByText('Section_B.imzML')).toBeVisible()
    await expect(remove).toHaveCount(0)
  })
})

test.describe('guest access', () => {
  test.use({ signedIn: false })

  test('asks guests to sign in before downloading a shared dataset', async ({ page, backend }) => {
    await page.route(`**/api/files/${PUBLIC_ID}/metadata`, (route) => route.fulfill({ status: 401 }))
    await page.goto(`/s/${PUBLIC_ID}`)
    await expect(page.getByText('Sign in to view dataset details')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
    expect(backend.rawDownloads).toEqual([])
  })

  test('allows browsing the public list and asks for sign-in on upload', async ({ page, backend }) => {
    backend.files = [fileRecord(PUBLIC_ID)]
    await page.goto('/datasets')
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Upload New Dataset' }).click()
    await expect(page).toHaveURL(/\/login\?redirect=\/datasets$/)
    await page.goto('/mydatasets')
    await expect(page).toHaveURL(/\/login\?redirect=\/mydatasets$/)
  })
})

test('a signed-in recipient can download both files from a private dataset link', async ({ page, backend }) => {
  await page.route(`**/api/files/${PUBLIC_ID}/metadata`, (route) => route.fulfill({
    json: fileRecord(PUBLIC_ID, { is_public: false, first_uploaded_by: 'other' }),
  }))
  await page.goto(`/s/${PUBLIC_ID}`)
  await expect(page.getByText(/Anyone with the share link/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make Public' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  await expect(page.getByText('Download started', { exact: true })).toBeVisible()
  expect(backend.rawDownloads).toEqual([PUBLIC_ID])
  await expect(page.locator(`iframe[src^="${CDN_ORIGIN}/"]`)).toHaveCount(2)
  await expect(page.locator('iframe[src*="sxauth=offline-grant"]')).toHaveCount(2)
})

/**
 * 下载链路的前端行为：取链接、触发、限流提示都不依赖 CDN 和账号配额，这里在各浏览器上确定地验证。
 * 真实后端返回链接和经真实 CDN 下载由 datasets.spec.ts 和 upload.spec.ts 覆盖。
 * /datasets 孪生路径已删（2026-12-03）：与 /mydatasets 同组件同链路同失败模式。
 */
for (const path of ['/mydatasets'] as const) {
  test.describe(`downloads on ${path}`, () => {
    test.beforeEach(({ backend }) => {
      backend.files = [fileRecord(PUBLIC_ID)]
    })

    test('requests one pair of CDN links, opens both files, then enforces the cooldown', async ({ page, backend, browserName }) => {
      // 只等 Chromium 的 download 事件：Linux WebKit 的 headless 下载不稳定，Firefox 由 upload.spec 的真实下载覆盖
      const downloads = browserName === 'chromium'
        ? Promise.all([
            page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.imzML')),
            page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.ibd')),
          ])
        : null
      await page.goto(path)
      const download = page.getByRole('button', { name: 'Download', exact: true })
      await download.click()
      await expect(page.getByText('Download started', { exact: true })).toBeVisible()
      expect(backend.rawDownloads).toEqual([PUBLIC_ID])
      await expect(page.locator(`iframe[src^="${CDN_ORIGIN}/"]`)).toHaveCount(2)
      await downloads

      await download.click()
      await expect(page.getByText(/^Download is limited/)).toBeVisible()
      expect(backend.rawDownloads).toEqual([PUBLIC_ID])
    })

  })
}

/**
 * 服务端拒绝与资料校验是状态分支，只在公开列表验一次，不按两个路径重复跑。
 * 这些分支没有对应的单测，提示文案与拦截逻辑以这里的断言为准。
 */
test.describe('download guards', () => {
  test.beforeEach(({ backend }) => {
    backend.files = [fileRecord(PUBLIC_ID)]
  })

  test('maps server refusals to local messages without starting a cooldown', async ({ page, backend }) => {
    await page.goto('/datasets')
    const download = page.getByRole('button', { name: 'Download', exact: true })
    // 403 = 账号下载次数用完，503 = 服务端未配置 CDN：后端原文换成本地文案，失败不进入冷却
    const refusals = [
      [403, 'Download limit reached'],
      [503, 'Downloads are temporarily unavailable. Please try again later or contact the administrator'],
    ] as const
    for (const [status, message] of refusals) {
      backend.rawDownloadStatus = status
      await download.click()
      await expect(page.getByText(message, { exact: true })).toBeVisible()
    }
    await expect(page.locator('iframe')).toHaveCount(0)

    backend.rawDownloadStatus = 200
    await download.click()
    await expect(page.getByText('Download started', { exact: true })).toBeVisible()
    expect(backend.rawDownloads).toEqual([PUBLIC_ID, PUBLIC_ID, PUBLIC_ID])
  })

  test('asks for a complete profile before requesting download links', async ({ page, backend }) => {
    backend.profile = { region: '' }
    await page.goto('/datasets')
    await page.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(page.getByText(/^Please complete your institution/)).toBeVisible()
    expect(backend.rawDownloads).toEqual([])
  })
})

test.describe('editing metadata', () => {
  test.beforeEach(({ backend }) => {
    backend.files = [fileRecord(PUBLIC_ID, { first_uploaded_by: 'alice' })]
  })

  /** 点卡片的 Edit 改物种并保存，确认弹窗关闭、卡片更新 */
  async function editOrganism(page: Page, asAdmin: boolean) {
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit Metadata' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('As an administrator, you are editing a dataset uploaded by alice.')).toHaveCount(Number(asAdmin))
    await dialog.locator('[data-field="organism"] select').selectOption('Rat (Rattus norvegicus)')
    await dialog.getByRole('button', { name: 'Save Changes' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Rat (Rattus norvegicus)', { exact: true })).toBeVisible()
  }

  test('an administrator edits a dataset uploaded by someone else', async ({ page, backend }) => {
    backend.profile = { identity: 'admin' }
    await page.goto('/datasets')
    await editOrganism(page, true)
    expect(backend.files[0]!.organism).toBe('Rat (Rattus norvegicus)')
    // 管理员只多出编辑，不能从公开列表删除
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  })

  test('the owner edits from My Datasets without the administrator notice', async ({ page }) => {
    await page.goto('/mydatasets')
    await editOrganism(page, false)
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
  })

  test('other users get no Edit button', async ({ page }) => {
    await page.goto('/datasets')
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  })
})

test('an old human record can stay without an ethics approval number, a saved one cannot be cleared', async ({ page, backend }) => {
  backend.files = [fileRecord(PUBLIC_ID)]
  await page.goto('/mydatasets')
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Edit Metadata' })
  const number = dialog.getByRole('textbox', { name: 'Ethics Approval Number' })
  const save = dialog.getByRole('button', { name: 'Save Changes' })

  await edit.click()
  await dialog.locator('[data-field="condition"] select').selectOption('Cancer')
  await save.click()
  await expect(dialog).toBeHidden()

  await edit.click()
  await number.fill('伦审2023研第045号')
  await save.click()
  await expect(dialog).toBeHidden()
  expect(backend.files[0]).toMatchObject({ condition: 'Cancer', ethics_approval_number: '伦审2023研第045号' })

  await edit.click()
  await expect(number).toHaveValue('伦审2023研第045号')
  await number.fill('')
  await expect(dialog.getByText('Required for human samples.')).toBeVisible()
  await expect(save).toBeDisabled()
})

test('upload normalizes custom text on blur and clears it when reopened', async ({ page }) => {
  await page.goto('/mydatasets?upload=1')
  const source = page.getByRole('combobox', { name: 'Ionisation Source' })
  await source.selectOption('Other')
  const custom = page.getByRole('textbox', { name: 'Ionisation Source' })
  await custom.fill('  AP－MALDI  ')
  await custom.blur()
  await expect(custom).toHaveValue('AP-MALDI')
  await expect(page.getByText('Matrix Solvent', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Upload New Dataset', exact: true }).click()
  await expect(source).toHaveValue('')
  await expect(custom).toHaveCount(0)
})

test('edits a legacy instrument and keeps a manual source override', async ({ page, backend }) => {
  backend.files = [fileRecord(PUBLIC_ID, { analyzer: 'timsTOF fleX', ionisation_source: 'ESI' })]
  await page.goto('/mydatasets')
  await expect(page.getByText('Q-TOF', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Metadata' })
  const model = dialog.getByRole('combobox', { name: 'Instrument Model' })
  const source = dialog.getByRole('combobox', { name: 'Ionisation Source' })
  const analyzer = dialog.getByRole('combobox', { name: 'Analyzer' })
  await expect(model).toHaveValue('timsTOF fleX')
  await expect(source).toHaveValue('ESI')
  await model.selectOption('iMScope TRIO')
  await expect(analyzer).toHaveValue('IT-TOF')
  await expect(source).toHaveValue('AP-MALDI')
  await source.selectOption('MALDI')
  await dialog.getByRole('button', { name: 'Save Changes' }).click()
  await expect(dialog).toBeHidden()
  expect(backend.files[0]).toMatchObject({
    instrument_model: 'iMScope TRIO', analyzer: 'IT-TOF', ionisation_source: 'MALDI',
  })
  await expect(page.getByText('iMScope TRIO', { exact: true })).toBeVisible()
})

for (const status of ['processing', 'completed', 'failed'] as const) {
  test(`stays on the dataset page after a ${status} direct conversion response`, async ({ page, backend }) => {
    const run = '0AbC12345678XyZ9'
    const path = status === 'processing' ? '/datasets' : '/mydatasets'
    backend.files = [fileRecord(PUBLIC_ID)]
    await page.route('**/api/processes/raw-convert', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ file_public_id: PUBLIC_ID })
      await route.fulfill({ json: { public_id: run, status } })
    })
    await page.goto(path)
    const explore = page.getByRole('button', { name: 'Explore', exact: true })
    const visualize = page.getByRole('button', { name: 'Visualize', exact: true })
    await explore.click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Prepare Visualization' })
    await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
    await expect(dialog).toBeHidden()
    const feedback = {
      processing: 'Preparing the visualization.',
      completed: 'The result is ready.',
      failed: 'Could not prepare the visualization.',
    }
    await expect(page.getByText(feedback[status])).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(path)
    if (status !== 'completed') {
      await expect(explore).toBeVisible()
      await expect(visualize).toHaveCount(0)
    }
    if (status === 'processing') {
      backend.files[0]!.default_run_public_id = run
      await page.reload()
    }
    if (status !== 'failed') await expect(visualize).toBeVisible()
  })
}
