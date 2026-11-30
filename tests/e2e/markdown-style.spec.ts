import { expect, test, type Page } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

const showcase = `# Markdown showcase

## GFM elements

- [ ] Pending task
- [x] Completed task

| Name | Value |
| --- | ---: |
| Alpha | 1 |
| Beta | 2 |

See [the docs](https://example.com) and a footnote.[^note]

> A readable quote.

${'```'}js
const value = 'keeps scrolling';
${'```'}

[^note]: Footnote content.`

async function setEditor(page: Page) {
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(showcase)
}

test('renders GitHub-style GFM elements and isolates markdown styles', async ({ page }) => {
  await openSampleDocuments(page)
  await setEditor(page)

  const preview = page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
  await expect(preview.locator('h1')).toHaveAttribute('id', 'user-content-markdown-showcase')
  await expect(preview.locator('.task-list-item-checkbox')).toHaveCount(2)
  await expect(preview.locator('.task-list-item-checkbox').first()).toBeEnabled()
  await expect(preview.locator('table')).toBeVisible()
  await expect(preview.locator('.footnotes')).toBeVisible()
  await expect(preview.locator('.heading-anchor')).toHaveCount(2)
  await expect(preview.locator('pre')).toBeVisible()

  const style = await page.locator('.preview-frame').evaluate((frame) => {
    const previewDocument = (frame as HTMLIFrameElement).contentDocument
    return {
      bodyBackground: previewDocument ? getComputedStyle(previewDocument.body).backgroundColor : '',
      appButtonColor: getComputedStyle(document.querySelector('button') ?? document.body).color,
    }
  })
  expect(style.bodyBackground).toBe('rgb(255, 255, 255)')
  expect(style.appButtonColor).not.toBe('')
})

test('switches isolated markdown preview between light and dark themes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  await page.getByRole('button', { name: '切换到深色主题' }).click()
  const preview = page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
  await expect(preview.locator('body')).toHaveCSS('background-color', 'rgb(13, 17, 23)')
  await page.getByRole('button', { name: '切换到浅色主题' }).click()
  await expect(preview.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})

test('uses compact preview code with the source font family and colors', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  const editor = page.locator('.cm-content')
  const line = "export const element: HTMLStyleElement = document.querySelector('style')"
  await editor.press('Control+A')
  await page.keyboard.insertText(`\`\`\`ts\n${line}\n\`\`\``)

  const preview = page.frameLocator('iframe[title="隔离的 Markdown 预览"]')
  const code = preview.locator('pre code')
  await expect(code).toHaveText(line)
  await expect(preview.locator('.markdown-body')).toHaveCSS('font-size', '16px')
  await expect(editor).toHaveCSS('font-size', '14px')
  await expect(code).toHaveCSS('font-size', '12px')
  for (const property of ['font-family', 'tab-size']) {
    await expect(code).toHaveCSS(
      property,
      await editor.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property,
      ),
    )
  }

  const sourceKeyword = editor.locator('.syntax-control').filter({ hasText: 'export' })
  const previewKeyword = code.locator('.syntax-control').filter({ hasText: 'export' })
  await expect(code.locator('.syntax-type')).toHaveText('HTMLStyleElement')
  await expect(sourceKeyword).toHaveCSS('color', 'rgb(118, 58, 170)')
  await expect(previewKeyword).toHaveCSS('color', 'rgb(118, 58, 170)')
  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect(sourceKeyword).toHaveCSS('color', 'rgb(208, 164, 237)')
  await expect(previewKeyword).toHaveCSS('color', 'rgb(208, 164, 237)')
  await page.emulateMedia({ media: 'print' })
  await expect(code).toHaveCSS('font-size', '14px')
})

test('wraps long text and unbroken words inside preview tables', async ({ page }) => {
  await openSampleDocuments(page)
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText(
    `| ${'x'.repeat(160)} | ${'y'.repeat(160)} |\n| --- | --- |\n| ${'a'.repeat(160)} | ${'b'.repeat(160)} |`,
  )
  await expect(
    page.frameLocator('iframe[title="隔离的 Markdown 预览"]').locator('table'),
  ).toBeVisible()
  const metrics = await page.locator('.preview-frame').evaluate((frame) => {
    const previewDocument = (frame as HTMLIFrameElement).contentDocument!
    const tableScroll = previewDocument.querySelector('.table-scroll')!
    const cell = tableScroll.querySelector('td')!
    return {
      available: tableScroll.clientWidth,
      content: tableScroll.scrollWidth,
      cellHeight: cell.getBoundingClientRect().height,
    }
  })
  expect(metrics.content).toBeLessThanOrEqual(metrics.available)
  expect(metrics.cellHeight).toBeGreaterThan(45)
})
