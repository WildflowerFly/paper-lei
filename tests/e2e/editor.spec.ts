import { expect, test } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

test.beforeEach(async ({ page }) => {
  await openSampleDocuments(page)
})

test('renders a CodeMirror markdown editor with line numbers and wrapping', async ({ page }) => {
  await expect(page.locator('.cm-editor')).toBeVisible()
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true')
  await expect(page.locator('.cm-gutters')).toBeVisible()
  await expect(page.locator('.cm-lineNumbers')).toBeVisible()
  await expect(page.locator('.cm-content')).toContainText('PaperLei')
})

for (const [theme, focused, unfocused] of [
  ['light', 'rgb(224, 224, 224)', 'rgb(237, 237, 237)'],
  ['dark', 'rgb(60, 68, 77)', 'rgb(45, 51, 59)'],
] as const) {
  test(`keeps a multiline source selection visible in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await page.getByRole('tab', { name: /notes\.md/ }).click()
    const editor = page.getByRole('textbox', { name: '源码编辑器' })
    await editor.press('Control+End')
    await editor.press('Control+Shift+Home')

    const selection = page.locator('.cm-selectionBackground')
    const cursorLine = page.locator('.cm-line.cm-activeLine')
    await expect(selection.first()).toHaveCSS('background-color', focused)
    await expect(selection.last()).toHaveCSS('background-color', focused)
    await expect(cursorLine).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const firstCharacterLeft = await editor
      .locator('.cm-line')
      .first()
      .evaluate((line) => {
        const text = line.ownerDocument.createTreeWalker(line, 4).nextNode()!
        const character = line.ownerDocument.createRange()
        character.setStart(text, 0)
        character.setEnd(text, 1)
        return character.getBoundingClientRect().left
      })
    const firstHighlight = await selection.first().boundingBox()
    expect(firstHighlight).not.toBeNull()
    expect(Math.abs(firstHighlight!.x - firstCharacterLeft)).toBeLessThan(1)

    await page
      .getByRole('group', { name: '文档布局' })
      .getByRole('button', { name: '双栏' })
      .focus()
    await expect(selection.first()).toHaveCSS('background-color', unfocused)
    await editor.press('ArrowLeft')
    await expect(selection).toHaveCount(0)
    await expect(cursorLine).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  })
}

test('keeps each document text and dirty marker independent across tab switches', async ({
  page,
}) => {
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\nREADME change')
  await expect(page.locator('.document-tab').first()).toContainText('●')

  await page.getByRole('tab', { name: /notes\.md/ }).click()
  await expect(page.locator('.cm-content')).toContainText('独立的文档草稿')
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\nNotes change')

  await page.getByRole('tab', { name: /README\.md/ }).click()
  await expect(page.locator('.cm-content')).toContainText('README change')
  await expect(page.locator('.cm-content')).not.toContainText('Notes change')
  await editor.click()
  await page.keyboard.press('Control+Z')
  await expect(page.locator('.cm-content')).not.toContainText('README change')

  await page.getByRole('tab', { name: /notes\.md/ }).click()
  await expect(page.locator('.cm-content')).toContainText('Notes change')
})
