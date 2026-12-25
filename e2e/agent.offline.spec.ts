import { devices, type Locator, type Page } from '@playwright/test'
import { test, expect, openAgent, fulfillSse, sseText, sseTool, sseWebSearch, PNG, type OfflineBackend } from './fixtures/offline.js'

/** 会话恢复时输入框已可编辑，但此时按 Enter 不会发送。省略 text 时提交已有草稿。 */
async function sendWithEnter(panel: Locator, text?: string) {
  const input = panel.getByPlaceholder('Message SXO Harness Agent')
  if (text !== undefined) await input.fill(text)
  await expect(panel.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await input.press('Enter')
}

/** 选一张图发出去，并确认它进了模型请求；结束时输入区已清空 */
async function sendImage(page: Page, backend: OfflineBackend) {
  const panel = await openAgent(page)
  const chooser = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Add images' }).click()
  await (await chooser).setFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') })
  await expect(panel.getByRole('button', { name: 'Remove image' })).toBeVisible()
  await panel.getByPlaceholder('Message SXO Harness Agent').fill('Describe this image')
  await panel.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(panel.getByText('E2E answer ready.', { exact: true })).toBeVisible()
  await expect.poll(() => backend.requests.length).toBe(1)
  await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  expect(backend.requests[0]!.messages.at(-1)!.content).toContainEqual(expect.objectContaining({ type: 'image' }))
  await expect(panel.getByRole('button', { name: 'Remove image' })).toHaveCount(0)
}

/** 第二次请求带回模型的那一个工具结果，以及它的文字 */
function toolResult(backend: OfflineBackend) {
  const results = backend.requests[1]!.messages.flatMap((m) => m.content).filter((part) => part.type === 'tool_result')
  expect(results).toHaveLength(1)
  const { content } = results[0]!
  const text = typeof content === 'string' ? content : (content as { text: string }[])[0]!.text
  return { result: results[0]!, text }
}

test.describe('Agent browser journeys', () => {
  test('applies the saved output limit and effort and restores automatic settings', async ({
    page,
    backend,
  }) => {
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    const settings = panel.getByRole('button', { name: 'Connection', exact: true })
    await settings.click()
    await panel.getByRole('button', { name: 'Fetch models' }).click()
    const save = panel.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeEnabled()
    await expect(panel.getByText(/Default · 1M · 1,048,576/)).toBeVisible()
    await panel.locator('#sxo-effort').selectOption('max')
    await expect(panel.locator('#sxo-output option:checked')).toContainText('128K')
    await panel.locator('#sxo-output').selectOption('custom')
    await panel.locator('#sxo-output-custom').fill('393217')
    await expect(save).toBeDisabled()
    await panel.locator('#sxo-output-custom').fill('393216')
    await save.click()
    await sendWithEnter(panel, 'First question')
    await expect(panel.getByText('E2E answer ready.', { exact: true })).toBeVisible()
    expect(backend.requests[0]).toMatchObject({
      max_tokens: 393216,
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'max' },
    })
    await settings.click()
    await expect(panel.locator('#sxo-effort')).toHaveValue('max')
    await panel.getByRole('button', { name: 'Restore defaults' }).click()
    await save.click()
    backend.reply = (route) =>
      route.fulfill({
        status: 422,
        headers: { 'access-control-allow-origin': '*' },
        json: {
          error: { type: 'invalid_request_error', message: 'thinking.display is unsupported' },
          request_id: 'req-chat',
        },
      })
    await sendWithEnter(panel, 'Second question')
    await expect(panel.getByText(/e2e-vision.*422.*thinking.display.*req-chat/)).toBeVisible()
    expect(backend.requests).toHaveLength(2)
    expect(backend.requests[1]).toMatchObject({
      max_tokens: 65536,
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'high' },
    })
  })

  test('shows a rejected vision probe and retests only when explicitly requested', async ({
    page,
    backend,
  }) => {
    const efforts: (string | undefined)[] = []
    backend.probe = async (route, req) => {
      if (req.model !== 'e2e-blind') return fulfillSse(route, sseText('green'))
      efforts.push(req.output_config?.effort)
      expect(req.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
      if (req.output_config?.effort === 'low') return fulfillSse(route, sseText('green'))
      await route.fulfill({
        status: 400,
        headers: { 'access-control-allow-origin': '*' },
        json: {
          error: { type: 'invalid_request_error', message: 'output_config.effort is not supported' },
          request_id: 'req-probe',
        },
      })
    }
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    await panel.getByRole('button', { name: 'Connection', exact: true }).click()
    await panel.getByPlaceholder('Enter a model ID').fill('e2e-blind')
    await panel.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(
      panel
        .getByRole('alert')
        .filter({ hasText: /e2e-blind.*400.*output_config.effort.*req-probe/ }),
    ).toBeVisible()
    expect(efforts).toEqual(['high'])
    await panel.getByRole('button', { name: 'Edit settings' }).click()
    await panel.getByRole('button', { name: 'Fetch models' }).click()
    await expect(panel.getByRole('radiogroup').getByText('e2e-vision')).toBeVisible()
    const active = await page.evaluate(() => JSON.parse(localStorage.getItem('assistant_connection')!).model)
    expect(active).toBe('e2e-vision')
    expect(efforts).toEqual(['high'])
    await panel.locator('#sxo-effort').selectOption('low')
    await panel.getByRole('button', { name: 'Save settings and retest' }).click()
    await expect(panel.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
    expect(efforts).toEqual(['high', 'low'])
  })

  test('keeps drafts across settings and sends multiline input exactly once', async ({ page, backend }) => {
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    const input = panel.getByPlaceholder('Message SXO Harness Agent')
    await expect(panel.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
    await input.fill('Summarize the data')
    await input.press('Shift+Enter')
    await input.pressSequentially('Include metadata')
    await expect(input).toHaveValue('Summarize the data\nInclude metadata')
    const draft = await input.inputValue()
    await panel.getByRole('button', { name: 'Connection', exact: true }).click()
    await panel.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(input).toHaveValue(draft)
    await sendWithEnter(panel)
    await expect(panel.getByText('E2E answer ready.', { exact: true })).toBeVisible()
    await expect(input).toHaveValue('')
    expect(backend.requests).toHaveLength(1)
    expect(backend.requests[0]!.messages.at(-1)!.content).toContainEqual({ type: 'text', text: draft.trim() })
  })

  test('executes a real registered tool and passes its result back to the model', async ({ page, backend }) => {
    backend.reply = (route) => fulfillSse(route, backend.requests.length === 1
      ? sseTool('get_page') : sseText('Page state inspected.'))
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    await panel.getByPlaceholder('Message SXO Harness Agent').fill('Inspect the current page')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText('Page state inspected.', { exact: true })).toBeVisible()
    expect(backend.requests).toHaveLength(2)
    expect(backend.requests[0]!.tools).toContainEqual(expect.objectContaining({ name: 'get_page' }))
    const { result, text } = toolResult(backend)
    expect(result).toMatchObject({ tool_use_id: 'e2e-tool-call' })
    expect(result.is_error).not.toBe(true)
    // The rendered tool result is the get_page JSON payload (header/dataset/ion/...).
    expect(JSON.parse(text)).toHaveProperty('header')
  })

  test('shows a search the endpoint ran and sends its blocks back unchanged', async ({ page, backend }) => {
    const source = { title: 'MALDI methods', url: 'https://example.org/methods' }
    backend.reply = (route) => fulfillSse(route, backend.requests.length === 1
      ? sseWebSearch('MALDI imaging methods', [source], 'Found the methods page.')
      : sseText('Follow-up answer.'))
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    const composer = panel.getByPlaceholder('Message SXO Harness Agent')
    await composer.fill('Find MALDI imaging methods')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText('Found the methods page.', { exact: true })).toBeVisible()
    expect(backend.requests[0]!.tools).toContainEqual({ type: 'web_search_20250305', name: 'web_search', max_uses: 20 })
    expect(backend.requests[0]!.tools).toContainEqual(expect.objectContaining({ name: 'exa_web_search' }))
    const step = panel.getByRole('button', { name: /web_search/ })
    await expect(step).toContainText('"MALDI imaging methods" · 1 source')
    await step.click()
    await expect(panel.getByRole('link', { name: 'MALDI methods' })).toHaveAttribute('href', source.url)

    await composer.fill('And the protocol?')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText('Follow-up answer.', { exact: true })).toBeVisible()
    const replayed = backend.requests[1]!.messages[1]!.content
    expect(replayed.map((block) => block.type)).toEqual(['server_tool_use', 'web_search_tool_result', 'text'])
    expect(replayed[0]).toMatchObject({ id: 'e2e-search', name: 'web_search', input: { query: 'MALDI imaging methods' } })
    expect(replayed[1]).toMatchObject({
      tool_use_id: 'e2e-search',
      content: [{ type: 'web_search_result', ...source, encrypted_content: 'e2e-enc', page_age: null }],
    })
  })

  test('asks the user in place of the composer and returns the answers to the model', async ({ page, backend }) => {
    const questions = [
      {
        id: 'adduct', header: 'Adduct', question: 'Which adduct should the annotation assume?',
        options: [{ label: '[M+H]+ (Recommended)', description: 'Most common in positive mode.' }, { label: '[M+Na]+' }],
      },
      { id: 'regions', question: 'Which regions should be compared?', multi_select: true, options: [{ label: 'Cortex' }, { label: 'Hippocampus' }] },
    ]
    backend.reply = (route) => fulfillSse(route, backend.requests.length === 1
      ? sseTool('ask_user_question', { questions }) : sseText('Answers received.'))
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    const input = panel.getByPlaceholder('Message SXO Harness Agent')
    await sendWithEnter(panel, 'Annotate the selected ion')

    const adduct = panel.getByRole('group', { name: 'Which adduct should the annotation assume?' })
    await expect(adduct).toBeVisible()
    await expect(input).toBeHidden()
    await expect(adduct.getByRole('radio', { name: /\[M\+H\]\+/ })).toBeChecked()
    await expect(panel.getByText('Recommended', { exact: true })).toBeVisible()
    // 用鼠标点单选项，直接进入下一题
    await adduct.getByRole('radio', { name: /\[M\+Na\]\+/ }).click()
    const regions = panel.getByRole('group', { name: 'Which regions should be compared?' })
    await expect(regions).toBeVisible()
    await regions.getByRole('checkbox', { name: 'Cortex' }).click()
    await regions.getByRole('checkbox', { name: 'Hippocampus' }).click()
    await panel.getByRole('button', { name: 'Submit', exact: true }).click()

    await expect(panel.getByText('Answers received.', { exact: true })).toBeVisible()
    await expect(input).toBeVisible()
    await expect(panel.getByText('Which regions should be compared?')).toBeVisible()
    expect(backend.requests).toHaveLength(2)
    expect(backend.requests[0]!.tools).toContainEqual(expect.objectContaining({ name: 'ask_user_question' }))
    expect(JSON.parse(toolResult(backend).text)).toEqual({
      answers: [
        { id: 'adduct', selected: ['[M+Na]+'] },
        { id: 'regions', selected: ['Cortex', 'Hippocampus'] },
      ],
    })
  })

  test('reports a permanent endpoint error and regenerates without duplicating the question', async ({ page, backend }) => {
    backend.reply = (route) => route.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, json: {
      type: 'error', error: { type: 'authentication_error', message: 'Invalid API key' },
    } })
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    await panel.getByPlaceholder('Message SXO Harness Agent').fill('Retry this question')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByRole('alert')).toContainText('Invalid key (HTTP 401)')
    expect(backend.requests).toHaveLength(1)
    backend.reply = (route) => fulfillSse(route, sseText('Recovered answer.'))
    await panel.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(panel.getByText('Recovered answer.', { exact: true })).toBeVisible()
    await expect(panel.getByRole('log').getByText('Retry this question', { exact: true })).toHaveCount(1)
    await expect(panel.getByText('Invalid key (HTTP 401)', { exact: false })).toHaveCount(0)
    expect(backend.requests).toHaveLength(2)
  })

  test('stops an outstanding request and prevents its late reply from entering a new conversation', async ({ page, backend }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    backend.reply = async (route) => {
      await held
      await fulfillSse(route, sseText('Late cancelled answer.')).catch(() => {})
    }
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    await panel.getByPlaceholder('Message SXO Harness Agent').fill('Wait for cancellation')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => backend.requests.length).toBe(1)
    await panel.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect(panel.getByText('Stopped', { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: 'New chat', exact: true }).click()
    release()
    backend.reply = (route) => fulfillSse(route, sseText('New conversation answer.'))
    await panel.getByPlaceholder('Message SXO Harness Agent').fill('Start fresh')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText('New conversation answer.', { exact: true })).toBeVisible()
    await expect(panel.getByText('Late cancelled answer.', { exact: true })).toHaveCount(0)
    expect(JSON.stringify(backend.requests[1]!.messages)).not.toContain('Wait for cancellation')
  })

  test('restores OPFS messages and makes the same conversation read-only in a second tab', async ({ page, context, opfs }) => {
    test.skip(!opfs, 'Linux WebKit has no navigator.storage')
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    await panel.getByPlaceholder('Message SXO Harness Agent').fill('Remember this conversation')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText('E2E answer ready.', { exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'New chat', exact: true })).toBeEnabled()
    // Closing the document releases the write lease; reopening must replay the durable log.
    await page.goto('about:blank')
    await page.goto('/vizworkbench')
    const restored = await openAgent(page)
    await expect(restored.getByRole('log').getByText('Remember this conversation', { exact: true })).toBeVisible()
    await expect(restored.getByRole('log').getByText('E2E answer ready.', { exact: true })).toBeVisible()

    const other = await context.newPage()
    await other.goto('/vizworkbench')
    const readOnly = await openAgent(other)
    await expect(readOnly.getByText('This conversation is open in another tab and is read-only here.')).toBeVisible()
    await expect(readOnly.getByRole('log').getByText('E2E answer ready.', { exact: true })).toBeVisible()
    await readOnly.getByPlaceholder('Message SXO Harness Agent').fill('Must not send')
    await expect(readOnly.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
    await other.close()
  })

  test('sends image attachments through the adapter', async ({ page, backend }) => {
    await page.goto('/vizworkbench')
    await sendImage(page, backend)
  })

  test('restores image artifacts from OPFS after reopening', async ({ page, backend, opfs }) => {
    test.skip(!opfs, 'Linux WebKit has no navigator.storage')
    await page.goto('/vizworkbench')
    await sendImage(page, backend)
    await page.goto('about:blank')
    await page.goto('/vizworkbench')
    const restored = await openAgent(page)
    const image = restored.getByRole('img', { name: 'Image', exact: true })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  })
})

test('puts the drawer and the button menu away when the agent opens and on sign out', async ({ page }) => {
  await page.goto('/vizworkbench')
  const drawer = page.locator('.drawer-side nav')
  const menuItem = page.locator('button[data-tip="Toggle theme"]')
  const openMenu = async () => {
    await page.getByRole('button', { name: 'Open menu', exact: true }).click()
    await expect(drawer).toBeVisible()
    await expect(menuItem).toBeVisible()
  }
  await openMenu()
  await page.locator('button[data-tip="SXO-Harness"]').click()
  const agent = page.getByRole('dialog', { name: 'SXO Harness Agent', exact: true })
  await expect(agent).toBeVisible()
  await expect(drawer).toBeHidden()
  await expect(menuItem).toBeHidden()

  // The assistant window covers the navigation button.
  await agent.getByRole('button', { name: 'Close', exact: true }).click()
  await openMenu()
  await page.locator('button[data-tip="Sign out"]').click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(drawer).toBeHidden()
  await expect(menuItem).toBeHidden()
})

// 手机和平板上没有助手入口。看的是设备，电脑上的窄窗口不算
test.describe('Agent entry by device', () => {
  test('stays in a phone-sized window on a computer', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/vizworkbench')
    await openAgent(page)
  })

  for (const name of ['Pixel 7', 'iPad (gen 7) landscape']) {
    const { viewport, userAgent, isMobile, hasTouch } = devices[name]!
    test.describe(`on ${name}`, () => {
      test.skip(({ browserName }) => browserName === 'firefox', 'Firefox 不能模拟移动设备')
      test.use({ viewport, userAgent, isMobile, hasTouch })

      test('has no agent entry', async ({ page }) => {
        await page.goto('/vizworkbench')
        await page.getByRole('button', { name: 'Open menu', exact: true }).tap()
        await expect(page.locator('button[data-tip="Toggle theme"]')).toBeVisible()
        await expect(page.locator('button[data-tip="SXO-Harness"]')).toHaveCount(0)
      })
    })
  }
})

test.describe('Agent storage fallback', () => {
  test.use({ temporaryStorage: true })

  test('continues chatting when OPFS is unavailable and explains that reload clears history', async ({ page }) => {
    await page.goto('/vizworkbench')
    const panel = await openAgent(page)
    await expect(panel.getByText('Temporary conversation. Reloading clears it.')).toBeVisible()
    await panel.getByPlaceholder('Message SXO Harness Agent').fill('Temporary question')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText('E2E answer ready.', { exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    await page.reload()
    const restored = await openAgent(page)
    await expect(restored.getByText('Temporary conversation. Reloading clears it.')).toBeVisible()
    await expect(restored.getByText('Temporary question', { exact: true })).toHaveCount(0)
  })
})

test('shows weighted cache reads for a turn and the whole conversation', async ({ page, backend }) => {
  await page.goto('/vizworkbench')
  const panel = await openAgent(page)
  let step = 0
  backend.reply = (route) => {
    step++
    const sse = step === 1 ? sseTool('list_figures') : sseText('Answer ' + step)
    return fulfillSse(route, sse.replace('"input_tokens":50', '"input_tokens":50,"cache_read_input_tokens":' + (step === 2 ? 100 : 0)))
  }
  await sendWithEnter(panel, 'Read the figure catalog')
  await panel.getByRole('button', { name: 'View turn usage, cache hit rate 50%' }).click()
  const popover = page.locator('[data-slot="popover-content"]')
  await expect(popover).toContainText('Turn total')
  await expect(popover).toContainText('50%')
  await page.keyboard.press('Escape')
  await sendWithEnter(panel, 'Follow up')
  await expect(panel.getByRole('button', { name: 'View turn usage, cache hit rate 0%' })).toBeVisible()
  await panel.getByRole('button', { name: /[\d,]+ \/ [\d,]+ tokens/ }).click()
  await expect(popover).toContainText('Session total')
  await expect(popover).toContainText('40%')
  await expect(popover).toContainText('Requests 3')
  expect(backend.requests[2]!.system).toEqual(backend.requests[0]!.system)
  expect(backend.requests[2]!.tools).toEqual(backend.requests[0]!.tools)
  expect(backend.requests[2]!.messages.slice(0, backend.requests[1]!.messages.length))
    .toEqual(backend.requests[1]!.messages)
  await page.goto('about:blank')
  await page.goto('/vizworkbench')
  const restored = await openAgent(page)
  await restored.getByRole('button', { name: /[\d,]+ \/ [\d,]+ tokens/ }).click()
  await expect(popover).toContainText('40%')
  await expect(popover).toContainText('Requests 3')
})
