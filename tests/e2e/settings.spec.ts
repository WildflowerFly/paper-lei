import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
})

test('applies theme and layout settings immediately and restores them on reload', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '打开设置' }).click()
  await page.getByRole('combobox', { name: '主题偏好' }).selectOption('dark')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('combobox', { name: '默认布局' }).selectOption('source')
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
  await page.waitForTimeout(600)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
})

test('falls back to defaults and surfaces a recovery notice for invalid configuration', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'markdown-studio.settings',
      JSON.stringify({ settings: { schemaVersion: 999 } }),
    )
  })
  await page.goto('/')
  await page.getByRole('button', { name: '打开设置' }).click()
  await expect(page.locator('.settings-warning')).toContainText('配置文件无法读取')
  await expect(page.getByRole('combobox', { name: '主题偏好' })).toHaveValue('system')
})

test('switches between light and dark with distinct animated icons', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await page.goto('/')
  const toDark = page.getByRole('button', { name: '切换到深色主题' })
  const toLight = page.getByRole('button', { name: '切换到浅色主题' })
  const moon = toDark.locator('.theme-moon')
  const sun = toLight.locator('.theme-sun')
  await expect(moon).toHaveCSS('opacity', '1')
  await expect(moon).toHaveCSS('transition-property', 'opacity, transform')
  await toDark.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(sun).toHaveCSS('opacity', '1')
  await toLight.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(moon).toHaveCSS('opacity', '1')
})

test('honors system theme changes and reduced motion', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.getByRole('button', { name: '切换到深色主题' })).toBeVisible()
  await page.emulateMedia({ colorScheme: 'dark' })
  const toLight = page.getByRole('button', { name: '切换到浅色主题' })
  await expect(toLight.locator('.theme-sun')).toHaveCSS('transition-property', 'none')
  await toLight.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})
