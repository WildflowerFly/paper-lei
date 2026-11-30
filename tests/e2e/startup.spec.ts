import { expect, test } from '@playwright/test'

for (const theme of ['light', 'dark'] as const) {
  test(`starts without remote requests in ${theme} mode`, async ({ page }) => {
    const external: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== 'http://127.0.0.1:1420') external.push(request.url())
    })
    await page.emulateMedia({ colorScheme: theme })
    await page.goto('/')
    await expect(page).toHaveTitle('PaperLei')
    await expect(page.getByRole('main', { name: 'PaperLei' })).toBeVisible()
    await expect(page.locator('.app-toolbar')).not.toContainText('PaperLei')
    await expect(page.getByRole('complementary', { name: '工作区导航' })).toBeVisible()
    const welcome = page.getByRole('region', { name: '欢迎页' })
    const logo = welcome.locator('.welcome-logo')
    await expect(logo).toBeVisible()
    await expect(logo).toHaveJSProperty('naturalWidth', 256)
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /paperlei-logo.*\.png$/)
    await expect(welcome.getByRole('heading')).toHaveText('开始使用 PaperLei')
    await expect(welcome.getByRole('button', { name: '新建文档' })).toBeEnabled()
    await expect(welcome.getByRole('button', { name: '打开文件' })).toBeEnabled()
    await expect(page.getByRole('tablist', { name: '打开的文档' }).getByRole('tab')).toHaveCount(0)
    await expect(page.getByRole('status', { name: '文档保存状态' })).toHaveText('未打开文档')
    await expect(page.getByText('暂无最近打开的文档')).toBeVisible()
    await expect(page.getByText('本地 Markdown 工作台')).toHaveCount(0)
    expect(external).toEqual([])
  })
}

test('starts at the welcome page without reopening old tabs and retains file history', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const key = 'markdown-studio.settings'
    if (!localStorage.getItem(key)) {
      localStorage.setItem(
        key,
        JSON.stringify({
          settings: { schemaVersion: 1, theme: 'dark', layout: { mode: 'source' } },
          session: { tabs: ['readme', 'untitled-4'], activeDocument: 'readme' },
          recent: ['docs/README.md'],
          favorites: ['docs/notes.md'],
        }),
      )
    }
  })
  await page.goto('/')

  const welcome = page.getByRole('region', { name: '欢迎页' })
  const tabs = page.getByRole('tablist', { name: '打开的文档' }).getByRole('tab')
  await expect(welcome).toBeVisible()
  await expect(tabs).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
  await expect(page.locator('#nav-panel-files > .nav-record')).toHaveText('README.md')
  await expect(page.locator('.favorite-record > .nav-record')).toHaveText('notes.md')

  await welcome.getByRole('button', { name: '新建文档' }).click()
  await expect(tabs).toHaveCount(1)
  await expect(tabs).toContainText('未命名 1')
  await expect(welcome).toHaveCount(0)
  await page.reload()
  await expect(welcome).toBeVisible()
  await expect(tabs).toHaveCount(0)
})
