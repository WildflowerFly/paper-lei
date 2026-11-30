import { randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'
import tauriConfig from '../../src-tauri/tauri.conf.json' with { type: 'json' }

async function applyDesktopPolicy(page: Page) {
  const nonce = randomBytes(16).toString('base64')
  await page.route('/', async (route) => {
    const response = await route.fetch()
    const html = await response.text()
    const csp = tauriConfig.app.security.csp.replace('style-src ', `style-src 'nonce-${nonce}' `)
    await route.fulfill({
      status: response.status(),
      contentType: 'text/html; charset=utf-8',
      headers: { 'content-security-policy': csp },
      body: html.replace(
        '<style id="app-style-nonce">',
        `<meta property="csp-nonce" nonce="${nonce}"><style id="app-style-nonce" nonce="${nonce}">`,
      ),
    })
  })
}

test('keeps the editor gutter beside the source under the desktop CSP', async ({ page }) => {
  await applyDesktopPolicy(page)
  await openSampleDocuments(page)
  await page.getByRole('tab', { name: /notes\.md/ }).click()
  const scroller = page.locator('.cm-scroller')
  await expect(scroller.locator('.cm-content')).toContainText('# Notes')
  await expect(scroller).toHaveCSS('display', 'flex')
  const gutter = await scroller.locator('.cm-gutters').boundingBox()
  const content = await scroller.locator('.cm-content').boundingBox()
  expect(gutter).not.toBeNull()
  expect(content).not.toBeNull()
  expect(Math.abs(gutter!.y - content!.y)).toBeLessThan(1)
  expect(content!.x).toBeGreaterThan(gutter!.x)
})

test('renders the preview with its code, controls and table styles under the desktop CSP', async ({
  page,
}) => {
  await applyDesktopPolicy(page)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  const source = [
    '```text',
    '# 原样保留标题',
    '```',
    '',
    '```markdown',
    '- [ ] **保留复选框示例**',
    '```',
    '',
    '| 名称 | 示例 |',
    '| --- | --- |',
    `| 内容 | ${'longtext'.repeat(30)} |`,
    '',
    '- [x] 真正的任务项',
  ].join('\n')
  await page.getByRole('textbox', { name: '源码编辑器' }).press('Control+A')
  await page.keyboard.insertText(source)

  const frame = page.frameLocator('.preview-frame')
  const cards = frame.locator('.preview-code-block')
  const badges = cards.locator('.preview-code-language')
  await expect(frame.locator('pre code').nth(1)).toHaveText('- [ ] **保留复选框示例**')
  await expect(cards.first()).toHaveCSS('background-color', 'rgb(246, 248, 250)')
  await expect(badges).toHaveText(['text', 'Markdown'])
  await expect(badges.first()).toHaveCSS('color', 'rgb(89, 99, 110)')
  await expect(frame.getByRole('checkbox')).toHaveCount(1)
  await expect(frame.getByRole('checkbox')).toHaveCSS('appearance', 'none')
  await expect(frame.locator('td').last()).toHaveCSS('overflow-wrap', 'anywhere')
  await expect(frame.locator('pre code').first()).toHaveCSS('font-size', '12px')
  await expect(frame.locator('pre code').last()).toHaveCSS('font-size', '12px')
  await expect(frame.locator('pre .syntax-strong:not(.syntax-mark)')).toHaveText('保留复选框示例')
  await expect(cards.locator('button')).toHaveCount(0)

  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(13, 17, 23)')
  await expect(cards.first()).toHaveCSS('background-color', 'rgb(22, 27, 34)')
  await expect(badges.first()).toHaveCSS('color', 'rgb(157, 167, 179)')
})

test('uses distinct VS Code-style syntax colors in the desktop source pane', async ({ page }) => {
  await applyDesktopPolicy(page)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.press('Control+A')
  await page.keyboard.insertText(
    [
      '# 项目实施规范',
      '',
      '[设计说明](./ui.md) 和 `PaperLei`',
      '',
      '| 项目 | 内容 |',
      '| --- | --- |',
      '| 版本 | 1 |',
      '',
      '```js',
      'const answer = "hello"',
      '```',
    ].join('\n'),
  )
  const heading = editor.locator('.syntax-heading').filter({ hasText: '项目实施规范' })
  await expect(heading).toHaveCSS('color', 'rgb(175, 36, 57)')
  await expect(heading).toHaveCSS('text-decoration-line', 'none')
  await expect(editor.locator('.syntax-link').filter({ hasText: '设计说明' })).toBeVisible()
  await expect(editor.locator('.syntax-url').filter({ hasText: './ui.md' })).toBeVisible()
  await expect(editor.locator('.syntax-string').filter({ hasText: 'PaperLei' })).toBeVisible()
  await expect(editor.locator('.syntax-mark').first()).toBeVisible()
  await expect(editor.locator('.syntax-fence').first()).toBeVisible()
  await expect(editor.locator('.syntax-keyword').filter({ hasText: 'const' })).toBeVisible()
  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect(heading).toHaveCSS('color', 'rgb(255, 123, 136)')
})

test('wraps long source lines within the available width', async ({ page }) => {
  await applyDesktopPolicy(page)
  await openSampleDocuments(page)
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.press('Control+A')
  await page.keyboard.insertText('不能挤出源码面板的长行'.repeat(50))

  const scroller = page.locator('.cm-scroller')
  const widths = await scroller.evaluate((element) => ({
    client: element.clientWidth,
    scroll: element.scrollWidth,
  }))
  expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1)
})
