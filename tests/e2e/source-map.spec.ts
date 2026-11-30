import { expect, test } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

test('clicking a mapped preview block reveals its source line without editing', async ({
  page,
}) => {
  await openSampleDocuments(page)
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(
    '# Heading\n\nParagraph to locate\n\n- one\n- two\n\n```\ncode\n```',
  )

  const preview = page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
  const code = preview.locator('.preview-code-block')
  await expect(preview.locator('[data-source-block="block-1"]')).toHaveText('Paragraph to locate')
  await expect(preview.locator('[data-source-block]')).toHaveCount(4)
  await expect(code).toHaveAttribute('data-source-block', 'block-3')
  await expect(code.locator('.preview-code-language')).toHaveText('text')
  const before = await editor.textContent()

  await code.locator('.preview-code-language').click()
  await expect(page.locator('.cm-source-highlight')).toHaveCount(0)
  await code.locator('pre code').click()
  await expect(page.locator('.cm-source-highlight')).toHaveCount(3)

  await preview.locator('[data-source-block="block-1"]').click()
  await expect(page.locator('.cm-source-highlight')).toHaveCount(1)
  await expect(editor).toHaveText(before ?? '')
})

test('preview interactions do not trigger source positioning', async ({ page }) => {
  await openSampleDocuments(page)
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(
    '[external](https://example.com)\n\n![image](https://example.com/image.png)',
  )

  const preview = page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
  await expect(preview.locator('a')).toHaveAttribute('href', 'https://example.com')
  await expect(preview.locator('img')).toHaveCount(0)
  await preview.locator('a').click()
  await expect(page.locator('.cm-source-highlight')).toHaveCount(0)
})
