import { expect, test } from '@playwright/test'

test('supports keyboard switching between the files and outline tabs', async ({ page }) => {
  await page.goto('/')
  const navTabs = page.getByRole('tablist', { name: '导航页签' }).getByRole('tab')
  await expect(navTabs).toHaveText(['文件', '大纲'])
  await navTabs.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(navTabs.nth(1)).toBeFocused()
  await expect(page.getByRole('tabpanel', { name: '大纲' })).toBeVisible()
  await expect(page.getByRole('tabpanel', { name: '文件' })).toBeHidden()
  await page.keyboard.press('Home')
  await expect(navTabs.first()).toBeFocused()
  await expect(page.getByRole('tabpanel', { name: '文件' })).toBeVisible()
  if (process.env.UI_EVIDENCE) {
    await page.screenshot({
      path: `docs/verification/UI-04/${process.env.UI_THEME ?? 'light'}.png`,
      fullPage: true,
    })
  }
})

test('groups files in collapsible folders and retains recent/favorite and missing-file feedback', async ({
  page,
}) => {
  await page.goto('/')
  const files = page.getByRole('tabpanel', { name: '文件' })
  const folder = files.getByRole('button', { name: 'docs', exact: true })
  const docsReadme = files.getByRole('button', { name: 'README.md docs/README.md' })
  await expect(folder.locator('svg').first()).toBeVisible()
  await folder.click()
  await expect(folder).toHaveAttribute('aria-expanded', 'false')
  await expect(docsReadme).toBeHidden()
  await folder.click()
  await expect(files.locator('.file-entry > svg')).toHaveCount(4)
  await expect(files.locator('.nav-record:not(:has(> svg))')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'README.md examples/README.md' })).toBeVisible()
  await expect(docsReadme).toBeVisible()
  await expect(page.getByText('最近打开')).toBeVisible()
  await expect(page.getByText('收藏')).toBeVisible()
  await page.getByRole('button', { name: 'archive.md docs/archive.md' }).click()
  await expect(page.getByRole('status', { name: '命令反馈' })).toContainText('文件不存在')
})

test('reuses an opened file and returns to welcome state after closing all tabs', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'notes.md docs/notes.md' }).click()
  await expect(page.getByRole('tab', { name: /notes\.md/ })).toHaveCount(1)
  await page.getByLabel('关闭标签').first().click()
  await page.getByLabel('关闭标签').first().click()
  await expect(page.getByRole('region', { name: '欢迎页' })).toBeVisible()
  await expect(page.getByText('开始使用 PaperLei')).toBeVisible()
  await expect(page.getByRole('button', { name: '新建文档' })).toBeVisible()
})
