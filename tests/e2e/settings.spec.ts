import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
})

test('applies toolbar theme and layout selections and restores them on reload', async ({
  page,
}) => {
  await page.goto('/')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page
    .getByRole('group', { name: '文档布局' })
    .getByRole('button', { name: '仅源码' })
    .click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
  await page.waitForTimeout(600)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
})

test('falls back to default theme and layout for invalid configuration', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'markdown-studio.settings',
      JSON.stringify({ settings: { schemaVersion: 999 } }),
    )
  })
  await page.goto('/')
  await expect(page.locator('html')).not.toHaveAttribute('data-theme')
  await expect(page.locator('.workbench')).toHaveClass(/mode-split/)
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
  const bounds = await toDark.boundingBox()
  expect(bounds).not.toBeNull()
  await toDark.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect
    .poll(() =>
      page.evaluate(
        (expected) =>
          document
            .getAnimations()
            .some(
              (animation) =>
                animation.effect instanceof KeyframeEffect &&
                animation.effect.pseudoElement === '::view-transition-new(root)' &&
                animation.effect
                  .getKeyframes()
                  .some(
                    (frame) => frame.clipPath === `circle(0px at ${expected.x}px ${expected.y}px)`,
                  ),
            ),
        {
          x: Math.round((bounds!.x + bounds!.width / 2) * 1000) / 1000,
          y: Math.round((bounds!.y + bounds!.height / 2) * 1000) / 1000,
        },
      ),
    )
    .toBe(true)
  await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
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
  await toLight.hover()
  await expect(page.getByRole('tooltip', { name: '切换到浅色主题' })).toHaveCount(0)
  await toLight.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('synchronizes the native title bar at startup and on theme changes', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeThemeCalls: { label: string; value: 'light' | 'dark' | null }[] = []
    Object.assign(window, {
      isTauri: true,
      nativeThemeCalls,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(command: string, args: (typeof nativeThemeCalls)[number]) {
          if (command === 'plugin:window|set_theme') nativeThemeCalls.push(args)
        },
      },
    })
  })
  const nativeTheme = () =>
    page.evaluate(() => (window as unknown as { nativeThemeCalls: unknown[] }).nativeThemeCalls)

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/')
  await expect.poll(nativeTheme).toEqual([{ label: 'main', value: null }])

  await page.getByRole('button', { name: '切换到深色主题' }).click()
  await expect.poll(nativeTheme).toEqual([
    { label: 'main', value: null },
    { label: 'main', value: 'dark' },
  ])
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('markdown-studio.settings') ?? 'null')?.settings.theme,
      ),
    )
    .toBe('dark')
  await page.reload()
  await expect.poll(nativeTheme).toEqual([{ label: 'main', value: 'dark' }])

  await page.getByRole('button', { name: '切换到浅色主题' }).click()
  await expect.poll(nativeTheme).toEqual([
    { label: 'main', value: 'dark' },
    { label: 'main', value: 'light' },
  ])
})
