import { expect, test, type Page } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

async function enterSource(page: Page, source: string) {
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.press('Control+a')
  await page.keyboard.insertText(source)
}

test('renders Mermaid links and decisions as local images and can show the source', async ({
  page,
}) => {
  await openSampleDocuments(page)
  await enterSource(
    page,
    '```mermaid\ngraph LR\nU[用户] -->|一对多| C[对话]\nC --> M[消息]\n```\n\n```mermaid\nflowchart TD\nA[需要什么数据] --> B{是否为业务数据}\nB -->|是| C[关系库]\nB -->|否| D[评估时序库]\n```',
  )
  const preview = page.frameLocator('.preview-frame')
  const images = preview.getByRole('img', { name: 'Mermaid 流程图' })
  await expect(images).toHaveCount(2, { timeout: 12_000 })
  await expect(images.nth(1)).toBeVisible({ timeout: 12_000 })
  const svg = decodeURIComponent(
    (await images.nth(1).getAttribute('src'))!.split(',').slice(1).join(','),
  )
  expect(svg).toContain('是否为业务数据')
  expect(svg).toContain('<polygon')
  expect(svg).toContain('marker-end=')
  await expect(page.locator('.diagram-renderer-frame')).toHaveAttribute('sandbox', 'allow-scripts')
  const card = preview.locator('.preview-diagram').first()
  await expect(card.locator('.preview-code-language')).toHaveText('Mermaid')
  await card.locator('.preview-code-header').getByRole('button', { name: '查看源码' }).click()
  await expect(card.locator('pre')).toContainText('graph LR')
  await expect(card.locator('img')).toBeHidden()
  await preview.getByRole('button', { name: '查看图形' }).click()
  await expect(card.locator('img')).toBeVisible()
})

test('invalid Mermaid keeps the source and reports a local error', async ({ page }) => {
  await openSampleDocuments(page)
  await enterSource(page, '```mermaid\nflowchart TD\nB-->[\n```\n\n旁边的正常段落')
  const preview = page.frameLocator('.preview-frame')
  await expect(preview.getByRole('status')).toContainText('无法绘制 Mermaid', { timeout: 12_000 })
  await expect(preview.locator('pre')).toBeVisible()
  await expect(preview.getByText('旁边的正常段落')).toBeVisible()
})

test('updates the outline from actual headings and jumps in both panes', async ({ page }) => {
  await openSampleDocuments(page)
  await page.getByRole('tab', { name: '大纲' }).click()
  const outline = page.getByRole('tabpanel', { name: '大纲' })
  const content = Array.from({ length: 50 }, (_, index) => `段落 ${index}`).join('\n\n')
  await enterSource(
    page,
    `# 第一章\n\n${content}\n\n## **第二节**\n\n\`\`\`text\n# 不是标题\n\`\`\`\n\n${content}`,
  )
  await expect(outline.getByRole('button')).toHaveText(['第一章', '第二节'])
  const target = outline.getByRole('button', { name: '第二节' })
  await expect(target).toHaveAttribute('style', /--outline-depth: 1/)
  await target.click()
  await expect(page.locator('.cm-source-highlight')).toContainText('第二节')
  await expect(page.frameLocator('.preview-frame').locator('h2')).toBeInViewport()
  await page.getByRole('tab', { name: /notes\.md/ }).click()
  await expect(outline.getByRole('button')).toHaveText(['Notes'])
  await enterSource(page, '不带标题的正文')
  await expect(outline.getByText('这篇文档还没有标题')).toBeVisible()
})
