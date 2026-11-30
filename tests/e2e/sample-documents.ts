import type { Page } from '@playwright/test'

export async function openSampleDocuments(page: Page) {
  await page.addInitScript(() => {
    const key = 'markdown-studio.settings'
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ recent: ['docs/README.md', 'docs/notes.md'] }))
    }
  })
  await page.goto('/')
  const recent = page.locator('#nav-panel-files > .nav-record')
  await recent.and(page.getByTitle('docs/README.md', { exact: true })).click()
  await recent.and(page.getByTitle('docs/notes.md', { exact: true })).click()
  await page.getByRole('tab', { name: 'README.md', exact: true }).click()
}
