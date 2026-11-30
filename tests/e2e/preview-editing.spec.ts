import { expect, test, type Page } from '@playwright/test'

function preview(page: Page) {
  return page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
}

async function openSource(page: Page, source: string) {
  await page.goto('/')
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(source)
  return editor
}

test('click highlights a source range and double-click edits only that Markdown block', async ({
  page,
}) => {
  const editor = await openSource(
    page,
    '# Keep this\n\nFirst line\nsecond **bold** line\n\nFinal paragraph',
  )
  const pane = preview(page)
  const block = pane.locator('p').filter({ hasText: 'First line' })
  await block.click()
  await expect(page.locator('.cm-source-highlight')).toHaveCount(2)
  await block.dblclick()
  const draft = pane.getByRole('textbox', { name: '编辑 Markdown 块' })
  await expect(draft).toHaveValue('First line\nsecond **bold** line')
  await draft.fill('Changed with **formatting**')
  await pane.getByRole('button', { name: '应用', exact: true }).click()
  await expect(pane.locator('strong')).toHaveText('formatting')
  await expect(editor).toContainText('Changed with **formatting**')
  await expect(pane.locator('h1')).toHaveText('Keep this')
  await expect(pane.locator('p').last()).toHaveText('Final paragraph')
  await editor.click()
  await page.keyboard.press('Control+Z')
  await expect(pane.locator('strong')).toHaveText('bold')
})

test('chooses code language by name, highlights tokens, and can restore automatic detection', async ({
  page,
}) => {
  const editor = await openSource(page, '```\ndef answer():\n    return 42\n```')
  const pane = preview(page)
  await expect(pane.locator('pre .hljs-keyword').first()).toHaveText('def')
  const keyword = pane.locator('pre .hljs-keyword').first()
  const light = await keyword.evaluate((element) => getComputedStyle(element).color)
  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect(keyword).not.toHaveCSS('color', light)
  await pane.getByRole('button', { name: '选择代码语言：Python · 自动' }).click()
  const language = pane.getByRole('combobox', { name: '代码语言' })
  await language.fill('no-such-language')
  await language.press('Enter')
  await expect(pane.getByRole('status')).toContainText('不支持该语言')
  await language.fill('Python')
  await language.press('Enter')
  await expect(editor).toContainText('```python')
  await expect(pane.locator('pre code')).toHaveClass('language-python')
  await pane.getByRole('button', { name: '选择代码语言：Python', exact: true }).click()
  await language.fill('')
  await language.press('Enter')
  await expect(pane.getByRole('button', { name: '选择代码语言：Python · 自动' })).toBeVisible()
  await expect(editor).not.toContainText('```python')
})

test('keeps staged text if the source changed and ignores raw HTML mapping attributes', async ({
  page,
}) => {
  const editor = await openSource(
    page,
    'Original paragraph\n\n<p data-source-block="block-0" data-source-proof="impostor">Raw HTML</p>',
  )
  const pane = preview(page)
  await expect(pane.getByText('Raw HTML')).toBeVisible()
  await expect(pane.locator('[data-source-block]')).toHaveCount(1)
  await pane.getByText('Raw HTML').dblclick()
  await expect(pane.getByRole('textbox', { name: '编辑 Markdown 块' })).toHaveCount(0)
  await pane.getByText('Original paragraph').dblclick()
  const draft = pane.getByRole('textbox', { name: '编辑 Markdown 块' })
  await draft.fill('Still in the draft')
  await editor.click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('New ')
  await pane.getByRole('button', { name: '应用', exact: true }).click()
  await expect(pane.getByRole('status')).toContainText('源码已变化')
  await expect(draft).toHaveValue('Still in the draft')
  await expect(editor).toContainText('New Original paragraph')
  await pane.getByRole('button', { name: '取消', exact: true }).click()
  await expect(pane.getByText('New Original paragraph')).toBeVisible()
})
