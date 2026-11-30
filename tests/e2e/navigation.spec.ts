import { expect, test } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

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

test('shows only the active sample folder and retains recent files and favorites', async ({
  page,
}) => {
  await openSampleDocuments(page)
  const files = page.getByRole('tabpanel', { name: '文件' })
  const folder = files.getByRole('button', { name: 'docs', exact: true })
  const docsReadme = files.getByRole('button', { name: 'README.md docs/README.md' })
  await expect(folder.locator('svg').first()).toBeVisible()
  await folder.click()
  await expect(folder).toHaveAttribute('aria-expanded', 'false')
  await expect(docsReadme).toBeHidden()
  await folder.click()
  await expect(files.locator('.file-entry > svg')).toHaveCount(2)
  await expect(files.locator('.nav-record:not(:has(> svg))')).toHaveCount(0)
  await expect(files.getByRole('button', { name: 'examples', exact: true })).toHaveCount(0)
  await expect(files.getByText('archive.md')).toHaveCount(0)
  await expect(docsReadme).toBeVisible()
  await expect(page.getByText('最近打开')).toBeVisible()
  await expect(page.getByText('收藏', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '新建标签' }).click()
  await expect(folder).toHaveCount(0)
  await expect(files.getByText('打开或保存文档后显示所在文件夹')).toBeVisible()
})

test('reuses an opened file and returns to welcome state after closing all tabs', async ({
  page,
}) => {
  await openSampleDocuments(page)
  await page.getByRole('button', { name: 'notes.md docs/notes.md' }).click()
  await expect(page.getByRole('tab', { name: /notes\.md/ })).toHaveCount(1)
  await page.getByLabel('关闭标签').first().click()
  await page.getByLabel('关闭标签').first().click()
  await expect(page.getByRole('region', { name: '欢迎页' })).toBeVisible()
  await expect(page.getByText('开始使用 PaperLei')).toBeVisible()
  await expect(page.getByRole('button', { name: '新建文档' })).toBeVisible()
})

test('centers the welcome content in the document area in every layout', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const workbench = page.getByRole('region', { name: '文档工作区' })
  const welcome = page.getByRole('region', { name: '欢迎页' })
  const group = page.getByRole('group', { name: '文档布局' })
  await expect(welcome).toBeVisible()
  for (const [layout, mode] of [
    ['仅源码', 'source'],
    ['仅预览', 'preview'],
    ['双栏', 'split'],
  ] as const) {
    await group.getByRole('button', { name: layout }).click()
    await expect(workbench).toHaveClass(new RegExp(`\\bmode-${mode}\\b`))
    const area = (await workbench.boundingBox())!
    const logo = (await welcome.locator('.welcome-logo').boundingBox())!
    const actions = (await welcome.locator('.empty-actions').boundingBox())!
    expect(Math.abs(logo.x + logo.width / 2 - (area.x + area.width / 2))).toBeLessThan(1)
    expect(
      Math.abs((logo.y + actions.y + actions.height) / 2 - (area.y + area.height / 2)),
    ).toBeLessThan(1)
  }
  await expect(page.getByRole('separator', { name: '调整预览和源码宽度' })).toHaveCount(0)
})

test('shows recent filenames with their paths on hover and reopens a closed document', async ({
  page,
}) => {
  await openSampleDocuments(page)
  await page.getByTitle('关闭 notes.md').click()
  const recent = page.locator('#nav-panel-files > .nav-record')
  const record = recent.and(page.getByRole('button', { name: 'notes.md', exact: true }))
  await expect(record).toHaveText('notes.md')
  await expect(record).toHaveAttribute('title', 'docs/notes.md')
  await record.hover()
  await expect(record).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await record.click()
  await expect(page.getByRole('tab', { name: 'notes.md' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cm-content')).toContainText('# Notes')
  await expect(recent.first()).toHaveAttribute('title', 'docs/notes.md')
})

test('favorites a document from its path, reopens it and persists the bookmark', async ({
  page,
}) => {
  await openSampleDocuments(page)
  await page.getByRole('tab', { name: /notes\.md/ }).click()
  const star = page.getByRole('button', { name: '收藏当前文档' })
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  const record = page.locator('.favorite-record').getByRole('button', {
    name: 'notes.md',
    exact: true,
  })
  await expect(record).toHaveText('notes.md')
  await expect(record).toHaveAttribute('title', 'docs/notes.md')
  await record.hover()
  await expect(record).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.getByTitle('关闭 notes.md').click()
  await record.click()
  await expect(page.getByRole('tab', { name: /notes\.md/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.reload()
  await expect(record).toBeVisible()
  await record.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await star.click()
  await expect(record).toHaveCount(0)
  await page.getByRole('button', { name: '新建标签' }).click()
  await expect(star).toBeDisabled()
})
