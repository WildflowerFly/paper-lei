import { expect, test, type Page } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

function preview(page: Page) {
  return page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
}

async function openSource(page: Page, source: string) {
  await openSampleDocuments(page)
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(source)
  return editor
}

test('click highlights a source range without enabling prose edits', async ({ page }) => {
  await openSource(page, '# Keep this\n\nFirst line\nsecond **bold** line\n\nFinal paragraph')
  const pane = preview(page)
  const block = pane.locator('p').filter({ hasText: 'First line' })
  await block.click()
  await expect(page.locator('.cm-source-highlight')).toHaveCount(2)
  await block.dblclick()
  await expect(pane.locator('textarea')).toHaveCount(0)
  await expect(pane.locator('strong')).toHaveText('bold')
})

test('keeps highlighted preview code read-only and updates it from the source pane', async ({
  page,
}) => {
  const editor = await openSource(
    page,
    '# Keep this\n\n```js\nconst initial = 1\n```\n\nFinal paragraph',
  )
  const pane = preview(page)
  await expect(pane.locator('pre code .syntax-keyword')).toHaveText('const')
  await expect(pane.locator('pre code')).toHaveCSS('font-size', '12px')
  await expect(pane.locator('.preview-code-language')).toHaveText('JavaScript')
  await pane.locator('pre code').dblclick()
  await expect(pane.locator('button, textarea, [contenteditable=true]')).toHaveCount(0)
  await editor.press('Control+A')
  await page.keyboard.insertText('# Keep this\n\n```js\nconst changed = 2\n```\n\nFinal paragraph')
  await expect(pane.locator('pre code')).toHaveText('const changed = 2')
  await expect(editor).toContainText('const changed = 2')
  await expect(editor).toContainText('```js')
  await expect(pane.locator('h1')).toHaveText('Keep this')
  await expect(pane.locator('p').last()).toHaveText('Final paragraph')
  await editor.click()
  await page.keyboard.press('Control+Z')
  await expect(pane.locator('pre code')).toHaveText('const initial = 1')
})

test('keeps the language at the top-right while wrapping long code', async ({ page }) => {
  const source = `  const longLine = "${'long'.repeat(140)}"\n\n  return longLine`
  await openSource(page, `\`\`\`js\n${source}\n\`\`\``)
  const card = preview(page).locator('.preview-code-block')
  await expect(card.locator('.preview-code-language')).toHaveText('JavaScript')
  expect(await card.locator('pre code').textContent()).toBe(`${source}\n`)
  const layout = await card.evaluate((element) => {
    const badge = element.querySelector('.preview-code-language')!
    const pre = element.querySelector('pre')!
    const label = badge.getBoundingClientRect()
    const bounds = element.getBoundingClientRect()
    return {
      topInset: label.top - bounds.top,
      rightInset: bounds.right - label.right,
      codeGap: pre.getBoundingClientRect().top - label.bottom,
      contentWidth: pre.scrollWidth,
      availableWidth: pre.clientWidth,
      height: pre.clientHeight,
      lineHeight: parseFloat(getComputedStyle(pre).lineHeight),
    }
  })
  expect(layout.topInset).toBeGreaterThan(0)
  expect(layout.topInset).toBeLessThan(16)
  expect(layout.rightInset).toBeGreaterThan(0)
  expect(layout.rightInset).toBeLessThan(20)
  expect(layout.codeGap).toBeGreaterThanOrEqual(0)
  expect(layout.contentWidth).toBeLessThanOrEqual(layout.availableWidth)
  expect(layout.height).toBeGreaterThan(layout.lineHeight * 4)
})

test('toggles Markdown tasks and strikes checked text in the preview', async ({ page }) => {
  const editor = await openSource(
    page,
    '- [ ] 校园失物\n- [x] 药品**管理**\n  - [ ] 子任务\n\n> 1. [ ] 引用任务',
  )
  const pane = preview(page)
  const first = pane.getByRole('checkbox', { name: '校园失物' })
  const checked = pane.getByRole('checkbox', { name: '药品管理' })
  await expect(checked).toBeChecked()
  await expect(checked).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(pane.getByText('药品管理')).toHaveCSS('text-decoration-line', 'line-through')
  await first.check()
  await expect(editor).toContainText('- [x] 校园失物')
  await expect(first).toBeFocused()
  const nested = pane.getByRole('checkbox', { name: '子任务' })
  await nested.press('Space')
  await expect(editor).toContainText('- [x] 子任务')
  const quoted = pane.getByRole('checkbox', { name: '引用任务' })
  await quoted.check()
  await expect(editor).toContainText('> 1. [x] 引用任务')
  await checked.uncheck()
  await expect(editor).toContainText('- [ ] 药品**管理**')
})

test('uses the declared language or auto-detects it without a preview edit control', async ({
  page,
}) => {
  const editor = await openSource(page, '```\ndef answer():\n    return 42\n```')
  const pane = preview(page)
  await expect(pane.locator('pre .hljs-keyword').first()).toHaveText('def')
  const keyword = pane.locator('pre .hljs-keyword').first()
  await expect(keyword).toHaveCSS('color', 'rgb(23, 71, 174)')
  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect(keyword).toHaveCSS('color', 'rgb(142, 185, 255)')
  await expect(pane.locator('.preview-code-language')).toHaveText('Python')
  await editor.press('Control+A')
  await page.keyboard.insertText('```python\ndef answer():\n    return 42\n```')
  await expect(pane.locator('pre code')).toHaveClass('language-python')
  await expect(pane.locator('.preview-code-header button')).toHaveCount(0)
})

test('highlights Markdown examples without interpreting their markup or trusting raw HTML mappings', async ({
  page,
}) => {
  await openSource(
    page,
    [
      'Original paragraph',
      '',
      '<p data-source-block="block-0" data-source-proof="impostor">Raw HTML</p>',
      '',
      '```text',
      '# <项目>实施任务清单',
      '## 执行约定',
      '```',
      '',
      '```markdown',
      '- [ ] **编写测试**',
      '```',
    ].join('\n'),
  )
  const pane = preview(page)
  await expect(pane.getByText('Raw HTML')).toBeVisible()
  await expect(pane.locator('[data-source-block]')).toHaveCount(3)
  await expect(pane.locator('pre .syntax-heading:not(.syntax-mark)').first()).toHaveText(
    '<项目>实施任务清单',
  )
  await expect(pane.locator('pre .syntax-strong:not(.syntax-mark)')).toHaveText('编写测试')
  await expect(pane.locator('h1, h2, input, button, textarea')).toHaveCount(0)
  await expect(pane.locator('.preview-code-language')).toHaveText(['text', 'Markdown'])
})
