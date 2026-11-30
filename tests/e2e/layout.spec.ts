import { expect, test } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

test('renders the desktop workbench with navigation, tabs, split panes and status', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSampleDocuments(page)
  await expect(page.getByRole('main', { name: 'PaperLei' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: '工作区导航' })).toBeVisible()
  await expect(page.getByRole('tablist', { name: '打开的文档' })).toBeVisible()
  const workbench = page.getByRole('region', { name: '文档工作区' })
  await expect(workbench).toBeVisible()
  const divider = page.getByRole('separator', { name: '调整预览和源码宽度' })
  await expect(divider).toBeVisible()
  const bounds = (await workbench.boundingBox())!
  const path = (await page.locator('.document-path-primary').boundingBox())!
  const preview = (await workbench.locator('.preview-frame').boundingBox())!
  const source = (await workbench.locator('.markdown-editor').boundingBox())!
  const gutter = (await workbench.locator('.cm-gutters').boundingBox())!
  const splitter = (await divider.boundingBox())!
  expect(source.y).toBe(path.y)
  expect(gutter.y).toBe(source.y)
  expect(splitter.y).toBe(source.y)
  expect(path.x + path.width).toBeCloseTo(splitter.x, 0)
  expect(preview.y).toBe(path.y + path.height)
  expect(source.y + source.height).toBe(bounds.y + bounds.height)
  expect(preview.y + preview.height).toBe(bounds.y + bounds.height)
  await expect(page.locator('footer.status-bar')).toContainText('README.md · 已保存')
  const shell = page.locator('.app-shell')
  await expect(
    shell.evaluate((element) => getComputedStyle(element).gridTemplateRows.split(' ')[0]),
  ).resolves.toBe('40px')
  await expect(
    shell.evaluate((element) => getComputedStyle(element).gridTemplateRows.split(' ')[1]),
  ).resolves.toBe('36px')
  if (process.env.UI_EVIDENCE)
    await page.screenshot({ path: 'docs/verification/UI-02/desktop.png', fullPage: true })
})

test('supports keyboard split resizing and layout mode switching', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSampleDocuments(page)
  const separator = page.getByRole('separator', { name: '调整预览和源码宽度' })
  const initial = Number(await separator.getAttribute('aria-valuenow'))
  await separator.focus()
  await page.keyboard.press('ArrowRight')
  await expect(separator).toHaveAttribute('aria-valuenow', String(initial + 16))
  const layout = page.getByRole('group', { name: '文档布局' })
  const split = layout.getByRole('button', { name: '双栏' })
  await expect(split).toHaveAttribute('aria-pressed', 'true')
  await layout.getByRole('button', { name: '仅源码' }).click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
  await expect(page.locator('.source-pane')).toBeVisible()
  await layout.getByRole('button', { name: '仅预览' }).click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-preview/)
  await split.click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-split/)
})

test('switches document tabs with the keyboard and shows the active path', async ({ page }) => {
  await openSampleDocuments(page)
  const tabs = page.getByRole('tablist', { name: '打开的文档' })
  const path = page.getByRole('navigation', { name: '当前文档路径' })
  await expect(path).toHaveText('docsREADME.md')
  await tabs.getByRole('tab', { name: 'README.md' }).press('ArrowRight')
  await expect(tabs.getByRole('tab', { name: /notes\.md/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(path).toHaveText('docsnotes.md')
  await page.getByRole('button', { name: '新建标签' }).click()
  await expect(tabs.getByRole('tab', { name: /未命名 1/ })).toHaveAttribute('aria-selected', 'true')
  await expect(path).toHaveText('未命名 1')
})

test('stacks tabs on both sides and keeps the active document while moving and closing tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSampleDocuments(page)
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.press('Control+End')
  await page.keyboard.insertText('这是尚未保存的修改')
  const toggle = page.getByRole('button', { name: '堆叠标签页' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  const tabs = page.getByRole('tablist', { name: '打开的文档' })
  await expect(tabs).toHaveAttribute('aria-orientation', 'vertical')
  const notes = tabs.getByRole('tab', { name: /notes\.md/ })
  const readme = tabs.getByRole('tab', { name: /README\.md/ })
  await expect(tabs.locator('.stack-group-open')).toContainText('README.md')
  await expect(tabs.locator('.stack-group-peek-end')).toContainText('notes.md')
  await expect(readme).toHaveAttribute('aria-selected', 'true')
  await expect(editor).toContainText('这是尚未保存的修改')
  await notes.click()
  await expect(notes).toBeFocused()
  await expect(notes).toHaveAttribute('aria-selected', 'true')
  await notes.press('ArrowUp')
  await expect(readme).toBeFocused()
  await expect(editor).toContainText('这是尚未保存的修改')
  await tabs.getByTitle('关闭 notes.md').click()
  await expect(readme).toHaveAttribute('aria-selected', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(tabs).not.toHaveAttribute('aria-orientation', 'vertical')
  await expect(readme).toHaveAttribute('aria-selected', 'true')
  await expect(editor).toContainText('这是尚未保存的修改')
})

test('preserves the splitter without displaying the marked divider lines', async ({ page }) => {
  await openSampleDocuments(page)
  for (const selector of ['.app-toolbar', '.nav-tabs', '.document-path']) {
    await expect(page.locator(selector)).toHaveCSS('border-bottom-width', '0px')
  }
  const separator = page.getByRole('separator', { name: '调整预览和源码宽度' })
  await expect(separator).toBeVisible()
  await expect
    .poll(() => separator.evaluate((element) => getComputedStyle(element, '::after').opacity))
    .toBe('0')
  await separator.hover()
  await expect
    .poll(() => separator.evaluate((element) => getComputedStyle(element, '::after').opacity))
    .toBe('0.65')
})

test('slides stacked pages locally without repainting the file sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSampleDocuments(page)
  const shell = page.locator('.app-shell')
  const deck = page.locator('.document-deck')
  const sidebar = page.getByRole('complementary', { name: '工作区导航' })
  const status = page.locator('.status-bar')
  const toggle = page.getByRole('button', { name: '堆叠标签页' })
  await toggle.click()
  await expect(shell).toHaveClass(/is-stacked/)
  await expect(deck).not.toHaveAttribute('data-stack-motion')
  await expect(status.locator('.status-statistics')).toContainText('字符')
  const sidebarBefore = await sidebar.screenshot()
  const statusBefore = await status.screenshot()
  const motion = await deck.evaluate(async (element) => {
    element.querySelector<HTMLButtonElement>('#stack-tab-notes')?.click()
    for (let frame = 0; frame < 90; frame++) {
      await new Promise(requestAnimationFrame)
      const transitions = document.getAnimations().filter((animation) => {
        const effect = animation.effect
        return effect instanceof KeyframeEffect && effect.pseudoElement?.includes('view-transition')
      })
      if (!transitions.length) continue
      for (const animation of transitions) {
        animation.pause()
        animation.currentTime = 140
      }
      return {
        local: transitions.every(
          (animation) => (animation.effect as KeyframeEffect).target === element,
        ),
        slides: transitions.some((animation) => {
          const effect = animation.effect as KeyframeEffect
          return (
            effect.pseudoElement === '::view-transition-group(stack-preview-notes)' &&
            effect.getKeyframes().some((keyframe) => keyframe.transform)
          )
        }),
      }
    }
    return null
  })
  expect(motion).toEqual({ local: true, slides: true })
  await expect(deck).toHaveAttribute('data-stack-motion', 'forward')
  await expect(page.locator('html')).not.toHaveAttribute('data-stack-motion')
  expect(await sidebar.screenshot()).toEqual(sidebarBefore)
  expect(await status.screenshot()).toEqual(statusBefore)
  await sidebar.getByRole('tab', { name: '大纲' }).click()
  await expect(sidebar.getByRole('button', { name: 'PaperLei' })).toBeVisible()
  await deck.evaluate((element) => {
    for (const animation of document.getAnimations()) {
      if (
        (animation.effect as KeyframeEffect).target === element &&
        animation.playState === 'paused'
      )
        animation.play()
    }
  })
  await expect(deck).not.toHaveAttribute('data-stack-motion')
  await expect(sidebar.getByRole('button', { name: 'Notes' })).toBeVisible()
  await expect(status.getByRole('status', { name: '文档保存状态' })).toContainText('notes.md')
  await sidebar.getByRole('tab', { name: '文件' }).click()
  await expect(sidebar.getByRole('button', { name: 'notes.md docs/notes.md' })).toHaveClass(
    /selected/,
  )
  await page.getByRole('tab', { name: 'README.md' }).click()
  await expect(deck).toHaveAttribute('data-stack-motion', 'backward')
  await expect(deck).not.toHaveAttribute('data-stack-motion')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await toggle.click()
  await expect(shell).not.toHaveClass(/is-stacked/)
  await expect(page.locator('.stacked-tabs')).toHaveCount(0)
})

test('keeps the latest tab selection when stacking receives rapid clicks', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSampleDocuments(page)
  await page.getByRole('button', { name: '新建标签' }).click()
  await page.getByRole('tab', { name: 'README.md' }).click()
  const toggle = page.getByRole('button', { name: '堆叠标签页' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  const deck = page.locator('.document-deck')
  await expect(deck).not.toHaveAttribute('data-stack-motion')
  await deck.evaluate((element) => {
    for (const id of ['notes', 'readme', 'untitled-1']) {
      element.querySelector<HTMLButtonElement>(`#stack-tab-${id}`)?.click()
    }
  })
  await expect(page.getByRole('tab', { name: /未命名 1/ })).toHaveAttribute('aria-selected', 'true')
  await expect(deck).not.toHaveAttribute('data-stack-motion')
  await expect(page.getByRole('tab', { name: /未命名 1/ })).toBeFocused()
})

test('adaptive stack reveals more adjacent content on wider windows and collapses to spines', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1900, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  await page.getByRole('button', { name: '新建标签' }).click()
  await page.getByRole('tab', { name: /notes\.md/ }).click()
  await page.getByRole('button', { name: '堆叠标签页' }).click()
  await page
    .getByRole('group', { name: '文档布局' })
    .getByRole('button', { name: '仅预览' })
    .click()
  const peek = page.locator('.stack-page-peek-start')
  const secondary = page.locator('.secondary-pane')
  await expect(peek.frameLocator('iframe').locator('h1')).toHaveText('PaperLei')
  await expect(secondary).toBeVisible()
  const spine = page.locator('#stack-tab-readme').locator('..')
  await expect(spine).toHaveCSS('border-inline-start-width', '1px')
  await expect(spine).not.toHaveCSS('box-shadow', 'none')
  const readmeSpine = (await spine.boundingBox())!
  const neighboringPage = (await peek.locator('.peek-sheet').boundingBox())!
  expect(readmeSpine.x + readmeSpine.width).toBeCloseTo(neighboringPage.x, 0)
  expect(readmeSpine.y).toBe(neighboringPage.y)
  const wide = (await peek.boundingBox())!.width

  await page.setViewportSize({ width: 1350, height: 900 })
  await expect(secondary).toHaveCount(0)
  await expect.poll(async () => (await peek.boundingBox())?.width ?? 0).toBeLessThan(wide)
  await expect(peek).toBeVisible()
  await page.getByRole('button', { name: '展开 README.md' }).click()
  await expect(
    page.frameLocator('.preview-pane iframe').getByRole('heading', { name: 'PaperLei' }),
  ).toBeVisible()

  await page.setViewportSize({ width: 700, height: 800 })
  await expect(page.locator('.stack-page-peek')).toHaveCount(0)
  await expect(page.getByRole('tablist', { name: '打开的文档' }).getByRole('tab')).toHaveCount(3)
  await expect(page.getByRole('tab', { name: 'README.md' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
})

test('pairs two documents in stacked preview and source modes with independent edits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  const layout = page.getByRole('group', { name: '文档布局' })
  await page.getByRole('button', { name: '堆叠标签页' }).click()
  await layout.getByRole('button', { name: '仅预览' }).click()
  const firstPreview = page.frameLocator('.preview-pane iframe')
  const secondPreview = page.frameLocator('.secondary-pane iframe')
  await expect(firstPreview.getByRole('heading', { name: 'PaperLei' })).toBeVisible()
  await expect(secondPreview.getByRole('heading', { name: 'Notes' })).toBeVisible()
  const firstPane = page.locator('.preview-pane')
  const secondPane = page.locator('.secondary-pane')
  expect((await firstPane.boundingBox())!.x).toBeLessThan((await secondPane.boundingBox())!.x)

  await layout.getByRole('button', { name: '仅源码' }).click()
  const firstEditor = page.locator('.source-pane').getByRole('textbox', { name: '源码编辑器' })
  const secondEditor = secondPane.getByRole('textbox', { name: '源码编辑器' })
  await firstEditor.press('Control+End')
  await page.keyboard.insertText('主文档的修改')
  await secondEditor.press('Control+End')
  await page.keyboard.insertText('相邻文档的修改\n\n- [ ] 相邻任务')
  await expect(firstEditor).not.toContainText('相邻文档的修改')
  await expect(secondEditor).not.toContainText('主文档的修改')
  await secondEditor.press('Control+f')
  await expect(secondPane.getByRole('textbox', { name: '查找关键词' })).toBeVisible()

  await layout.getByRole('button', { name: '仅预览' }).click()
  await expect(firstPreview.getByText('主文档的修改')).toBeVisible()
  await expect(secondPreview.getByText('相邻文档的修改')).toBeVisible()
  await secondPreview.getByRole('checkbox', { name: '相邻任务' }).check()
  await page.getByRole('button', { name: '切换到 notes.md' }).click()
  await expect(firstPreview.getByText('相邻文档的修改')).toBeVisible()
  await expect(secondPreview.getByText('主文档的修改')).toBeVisible()
  await layout.getByRole('button', { name: '双栏' }).click()
  await expect(secondPane).toHaveCount(0)
  await expect(firstEditor).toContainText('相邻文档的修改')
  await expect(firstEditor).toContainText('- [x] 相邻任务')
  await expect(firstPreview.getByText('相邻文档的修改')).toBeVisible()
  await page.locator('.stacked-tabs').getByTitle('关闭 README.md').click()
  await page
    .getByRole('dialog', { name: '保存未保存的更改？' })
    .getByRole('button', { name: '不保存', exact: true })
    .click()
  await layout.getByRole('button', { name: '仅预览' }).click()
  await expect(secondPane).toHaveCount(0)
  await expect(firstPreview.getByRole('heading', { name: 'Notes' })).toBeVisible()
})

test('docks each spine against its own page and extends the split source to the top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openSampleDocuments(page)
  await page.getByRole('button', { name: '堆叠标签页' }).click()
  const layout = page.getByRole('group', { name: '文档布局' })
  const path = page.getByRole('navigation', { name: '当前文档路径' })
  const firstPane = page.locator('.preview-pane')
  const secondPane = page.locator('.secondary-pane')
  const notesSpine = page.locator('#stack-tab-notes').locator('..')
  const readmeSpine = page.locator('#stack-tab-readme').locator('..')
  const readmeEnd = async () => {
    const { x, width } = (await readmeSpine.boundingBox())!
    return x + width
  }

  await layout.getByRole('button', { name: '仅预览' }).click()
  await expect(page.getByRole('tablist', { name: '打开的文档' }).getByRole('tab')).toHaveCount(2)
  await expect(notesSpine).toHaveCSS('border-inline-start-width', '1px')
  await expect(notesSpine).not.toHaveCSS('box-shadow', 'none')
  const first = (await firstPane.boundingBox())!
  const second = (await secondPane.boundingBox())!
  const notes = (await notesSpine.boundingBox())!
  expect(first.x).toBeCloseTo(await readmeEnd(), 0)
  expect(first.x + first.width).toBeCloseTo(notes.x, 0)
  expect(notes.x + notes.width).toBeCloseTo(second.x, 0)
  expect(notes.y).toBe((await path.boundingBox())!.y)

  await page.getByRole('tab', { name: /notes\.md/ }).click()
  expect((await secondPane.boundingBox())!.x).toBeCloseTo(await readmeEnd(), 0)
  expect((await firstPane.boundingBox())!.x).toBeCloseTo(second.x, 0)

  await layout.getByRole('button', { name: '双栏' }).click()
  const source = (await page.locator('.source-pane').boundingBox())!
  const gutter = (await page.locator('.source-pane .cm-gutters').boundingBox())!
  const separator = (await page.locator('.split-resizer').boundingBox())!
  expect(source.y).toBe((await path.boundingBox())!.y)
  expect(gutter.y).toBe(source.y)
  expect(separator.y).toBe(source.y)
  expect(separator.x + separator.width).toBeCloseTo(source.x, 0)
})

test('hides navigation and provides preview/source switcher in a narrow window', async ({
  page,
}) => {
  await openSampleDocuments(page)
  await page.setViewportSize({ width: 800, height: 640 })
  await expect(page.getByRole('complementary', { name: '工作区导航' })).toBeHidden()
  await expect(page.getByRole('toolbar', { name: '窄窗区域切换' })).toBeVisible()
  await expect(page.getByRole('button', { name: '源码', exact: true }).last()).toBeVisible()
  await page.getByRole('button', { name: '源码', exact: true }).last().click()
  await expect(page.locator('.workbench')).toHaveClass(/mode-source/)
  await expect(page.getByRole('textbox', { name: '源码编辑器' })).toBeVisible()
  if (process.env.UI_EVIDENCE)
    await page.screenshot({ path: 'docs/verification/UI-02/narrow-source.png', fullPage: true })
})
