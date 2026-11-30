import { expect, test } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

test('exposes six menus and keeps save/export disabled without an active document', async ({
  page,
}) => {
  await openSampleDocuments(page)
  await expect(page.getByRole('navigation', { name: '应用菜单' }).getByRole('button')).toHaveCount(
    6,
  )
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await expect(page.getByRole('menu', { name: '文件' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^保存 / })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: '导出 PDF', exact: true })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: /打印|关闭标签/ })).toHaveCount(0)
  await page.getByLabel('关闭标签').last().click()
  await page.getByLabel('关闭标签').first().click()
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: /^保存 / })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: '导出 PDF', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '保存' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '导出 PDF', exact: true })).toBeDisabled()
})

test('dispatches the same view command from menu, toolbar and shortcut', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '视图', exact: true }).click()
  await page.getByRole('menuitem', { name: '仅源码' }).click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
  const layout = page.getByRole('group', { name: '文档布局' })
  await expect(layout.getByRole('button', { name: '仅源码' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await layout.getByRole('button', { name: '双栏' }).click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-split/)
  await page.keyboard.press('Control+B')
  await expect(page.locator('.app-shell')).toHaveClass(/nav-collapsed/)
  await expect(page.getByRole('status', { name: '命令反馈' })).toContainText('已执行：导航')
})

test('dismisses menus when clicking outside, including inside the preview', async ({ page }) => {
  await openSampleDocuments(page)
  const trigger = page.getByRole('button', { name: '文件', exact: true })
  const menu = page.getByRole('menu', { name: '文件' })
  await trigger.click()
  await expect(menu).toBeVisible()
  await page.getByRole('textbox', { name: '源码编辑器' }).click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')

  await trigger.click()
  await page.frameLocator('.preview-frame').getByRole('heading', { name: 'PaperLei' }).click()
  await expect(menu).toBeHidden()

  await trigger.click()
  await page.getByRole('button', { name: '视图', exact: true }).click()
  await expect(menu).toBeHidden()
  await expect(page.getByRole('menu', { name: '视图' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: '视图' })).toBeHidden()
  await expect(page.getByRole('button', { name: '视图', exact: true })).toBeFocused()
})

test('places the Tabler layout switches before the other icon actions', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await openSampleDocuments(page)
  const actions = page.locator('.toolbar-actions')
  const layout = actions.getByRole('group', { name: '文档布局' })
  await layout.getByRole('button', { name: '双栏' }).focus()
  for (const name of ['仅预览', '仅源码', '切换导航栏', '保存', '导出 PDF', '切换到深色主题']) {
    await page.keyboard.press('Tab')
    const button = actions.getByRole('button', { name })
    await expect(button).toBeFocused()
    await expect(button).toHaveText('')
    await expect(button.locator('svg').first()).toBeVisible()
  }
  await expect(actions.getByRole('button', { name: '打开设置' })).toHaveCount(0)
  await page.getByRole('button', { name: '工具', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '设置' })).toHaveCount(0)
})
