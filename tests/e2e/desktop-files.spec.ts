import { expect, test } from '@playwright/test'
import { openSampleDocuments } from './sample-documents'

type DesktopFileControls = {
  desktopCalls: { command: string; args?: Record<string, unknown> }[]
  updateMeetingOnDisk: (text: string, options?: { notify?: boolean; replace?: boolean }) => void
  holdNextDocumentRead?: boolean
  finishDocumentRead?: () => void
  dropDocuments: (...names: string[]) => void
  previewDocumentDrag: (preview: { name: string; count: number } | null) => void
  moveDocumentDrag: (position: { x: number; y: number }) => void
  failPartialSave?: boolean
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const desktop = window as unknown as DesktopFileControls & {
      __TAURI_INTERNALS__: Record<string, unknown>
      cancelExport?: boolean
      failSave?: boolean
      requestNativeClose?: () => unknown
    }
    desktop.desktopCalls = []
    function documentResult(token: string, name: string, folder: string, text: string) {
      return {
        token,
        name,
        displayPath: `\\\\?\\C:\\${folder}\\${name}`,
        identity: { volume: 1, index: token },
        text,
        metadata: { bom: false, lineEndings: [], trailingNewline: false },
        readOnly: false,
        diskVersion: { fileId: token, hash: text, length: text.length, modified: 1 },
      }
    }
    const meeting = documentResult('meeting-token', '会议.md', '我的工作区\\项目', '# 会议记录')
    const agenda = documentResult('agenda-token', '议程.MARKDOWN', '我的工作区\\项目', '# 议程')
    const journal = documentResult('journal-token', '日志.md', '日记', '# 日志')
    const saved = documentResult('saved-token', '新稿.md', '草稿', '# 日志')
    const pendingDrops: (typeof meeting)[] = []
    let launchFixture = new URLSearchParams(location.search).get('native-launch-fixture')
    const markdownEntry = (name: string) => ({ name, isDirectory: false })
    const meetingPath = meeting.displayPath.slice(4)
    const callbacks = new Map<
      number,
      (event: { id: number; event: string; payload?: unknown }) => unknown
    >()
    let notifyMeetingChanged: (() => unknown) | undefined
    let notifyIncomingDocuments: (() => unknown) | undefined
    desktop.previewDocumentDrag = () => {}
    desktop.dropDocuments = (...names) => {
      for (const name of names) {
        const document = [meeting, journal, agenda].find((candidate) => candidate.name === name)
        if (document) pendingDrops.push(document)
      }
      desktop.previewDocumentDrag(null)
      notifyIncomingDocuments?.()
    }
    desktop.updateMeetingOnDisk = (text, { notify = true, replace = false } = {}) => {
      const modified = meeting.diskVersion.modified + 1
      if (replace) meeting.identity = { ...meeting.identity, index: `replacement-${modified}` }
      meeting.text = text
      meeting.diskVersion = {
        fileId: meeting.identity.index,
        hash: text,
        length: text.length,
        modified,
      }
      if (notify) notifyMeetingChanged?.()
    }
    desktop.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback(callback: (event: { id: number; event: string }) => unknown) {
        const id = callbacks.size + 1
        callbacks.set(id, callback)
        return id
      },
      async invoke(command: string, args?: Record<string, unknown>) {
        desktop.desktopCalls.push({ command, args })
        if (command === 'plugin:event|listen') {
          if (args?.event === 'tauri://close-requested') {
            desktop.requestNativeClose = () =>
              callbacks.get(Number(args.handler))?.({ id: 1, event: 'tauri://close-requested' })
          }
          if (args?.event === 'document-changed') {
            notifyMeetingChanged = () =>
              callbacks.get(Number(args.handler))?.({
                id: 1,
                event: 'document-changed',
                payload: meeting.token,
              })
          }
          if (args?.event === 'incoming-documents') {
            notifyIncomingDocuments = () =>
              callbacks.get(Number(args.handler))?.({ id: 1, event: 'incoming-documents' })
          }
          if (args?.event === 'document-drag-preview') {
            desktop.previewDocumentDrag = (payload) =>
              callbacks.get(Number(args.handler))?.({
                id: 1,
                event: 'document-drag-preview',
                payload,
              })
          }
          if (args?.event === 'document-drag-position') {
            desktop.moveDocumentDrag = (payload) =>
              callbacks.get(Number(args.handler))?.({
                id: 1,
                event: 'document-drag-position',
                payload,
              })
          }
          return 1
        }
        if (command === 'choose_and_open_documents') {
          sessionStorage.setItem('native-history-fixture', meetingPath)
          return [meeting, journal]
        }
        if (command === 'open_pending_documents') {
          const launch = launchFixture
          launchFixture = null
          return {
            documents: [...(launch === 'document' ? [agenda] : []), ...pendingDrops.splice(0)],
            errors: launch === 'missing' ? [{ code: 'NOT_FOUND' }] : [],
          }
        }
        if (command === 'save_document_as') return saved
        if (command === 'save_document' && args?.token === meeting.token) {
          if (desktop.failPartialSave) {
            desktop.updateMeetingOnDisk(String(args.text).slice(0, 4))
            throw { code: 'DISK_FULL' }
          }
          if (desktop.failSave) throw { code: 'DISK_FULL' }
          desktop.updateMeetingOnDisk(String(args.text), { replace: true })
          return structuredClone({ identity: meeting.identity, diskVersion: meeting.diskVersion })
        }
        if (command === 'read_latest_document') {
          const snapshot = structuredClone(
            [meeting, journal, agenda, saved].find(({ token }) => token === args?.token),
          )
          if (desktop.holdNextDocumentRead && args?.token === meeting.token) {
            desktop.holdNextDocumentRead = false
            await new Promise<void>((resolve) => {
              desktop.finishDocumentRead = resolve
            })
          }
          return snapshot
        }
        if (command === 'choose_and_open_folder') {
          return {
            name: '我的工作区',
            token: 'folder-token',
            entries: [{ name: '项目', isDirectory: true }],
          }
        }
        if (command === 'open_document_folder') {
          if (args?.token === journal.token) {
            return { name: '日记', token: 'journal-folder', entries: [markdownEntry(journal.name)] }
          }
          if (args?.token === saved.token) {
            return { name: '草稿', token: 'draft-folder', entries: [markdownEntry(saved.name)] }
          }
          return {
            name: '项目',
            token: 'project-folder',
            entries: [markdownEntry(meeting.name), markdownEntry(agenda.name)],
          }
        }
        if (command === 'list_folder') {
          if (args?.token === 'project-folder') {
            return [markdownEntry(meeting.name), markdownEntry('新文档.md')]
          }
          return args?.relativePath === '' ? [] : [markdownEntry(meeting.name)]
        }
        if (command === 'open_folder_document') {
          return args?.relativePath === agenda.name ? agenda : meeting
        }
        if (command === 'open_document' && args?.token === meeting.token) return meeting
        if (command === 'reopen_remembered_document') {
          if (args?.displayPath === sessionStorage.getItem('native-history-fixture')) return meeting
          throw { code: 'INVALID_TOKEN', message: '此历史记录尚未授权' }
        }
        if (command === 'export_document') {
          return desktop.cancelExport ? null : `${args?.name}.pdf`
        }
      },
    }
  })
})

test('shows the welcome page when launched without a document', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('region', { name: '欢迎页' })).toBeVisible()
  await expect(page.getByRole('tablist', { name: '打开的文档' }).getByRole('tab')).toHaveCount(0)
})

test('opens a Markdown document passed at launch without showing the file picker', async ({
  page,
}) => {
  await page.goto('/?native-launch-fixture=document')
  const tabs = page.getByRole('tablist', { name: '打开的文档' })
  await expect(tabs.getByRole('tab', { name: '议程.MARKDOWN' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByRole('region', { name: '欢迎页' })).toHaveCount(0)
  await expect(
    page.frameLocator('iframe.preview-frame').getByRole('heading', { name: '议程' }),
  ).toBeVisible()

  const calls = await page.evaluate(
    () => (window as unknown as { desktopCalls: { command: string }[] }).desktopCalls,
  )
  expect(calls.filter(({ command }) => command === 'open_pending_documents')).toEqual([
    { command: 'open_pending_documents' },
  ])
  expect(calls.some(({ command }) => command === 'choose_and_open_documents')).toBe(false)
})

test('returns to the welcome page with feedback if a launch document is missing', async ({
  page,
}) => {
  await page.goto('/?native-launch-fixture=missing')
  await expect(page.getByRole('region', { name: '欢迎页' })).toBeVisible()
  await expect(page.getByRole('status', { name: '命令反馈' })).toContainText('文件已不存在或被移动')
})

test('opens dropped Markdown directly and reuses an existing document tab', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('region', { name: '欢迎页' })).toBeVisible()
  const tabs = page.getByRole('tablist', { name: '打开的文档' })
  const preview = page.frameLocator('iframe.preview-frame')
  const dropHint = page.getByRole('status', { name: 'Markdown 拖放提示' })
  const marker = page.locator('.document-drag-marker')
  const moveDrag = (x: number, y: number) =>
    page.evaluate(
      (point) =>
        (window as unknown as DesktopFileControls).moveDocumentDrag({
          x: point.x * devicePixelRatio,
          y: point.y * devicePixelRatio,
        }),
      { x, y },
    )
  const showDropHint = (name: string, count: number) =>
    page.evaluate(
      (payload) => (window as unknown as DesktopFileControls).previewDocumentDrag(payload),
      { name, count },
    )

  await moveDrag(100, 100)
  await expect(marker).toHaveCount(0)
  await showDropHint('议程.MARKDOWN', 1)
  await expect(dropHint).toBeVisible()
  await expect(dropHint.locator('svg')).toBeVisible()
  await expect(dropHint).toContainText('议程.MARKDOWN')
  await expect(dropHint.getByText(/个 Markdown 文件/)).toHaveCount(0)
  await moveDrag(100, 100)
  await expect(marker).toHaveCSS('left', '116px')
  await expect(marker).toHaveCSS('pointer-events', 'none')
  await moveDrag(200, 180)
  await expect(marker).toHaveCSS('left', '216px')
  await expect(marker).toHaveCSS('top', '196px')
  await page.evaluate(() => (window as unknown as DesktopFileControls).previewDocumentDrag(null))
  await expect(dropHint).toHaveCount(0)
  await expect(marker).toHaveCount(0)

  await showDropHint('议程.MARKDOWN', 2)
  await expect(dropHint).toContainText('共 2 个 Markdown 文件')
  await moveDrag(200, 180)
  await expect(marker).toBeVisible()
  await page.evaluate(() =>
    (window as unknown as DesktopFileControls).dropDocuments('议程.MARKDOWN', '会议.md'),
  )
  await expect(dropHint).toHaveCount(0)
  await expect(marker).toHaveCount(0)
  await expect(tabs.getByRole('tab')).toHaveCount(2)
  await expect(preview.getByRole('heading', { name: '会议记录' })).toBeVisible()

  await page.evaluate(() =>
    (window as unknown as DesktopFileControls).dropDocuments('议程.MARKDOWN'),
  )
  await expect(tabs.getByRole('tab', { name: '议程.MARKDOWN' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(tabs.getByRole('tab')).toHaveCount(2)
  await expect(preview.getByRole('heading', { name: '议程' })).toBeVisible()
  const calls = await page.evaluate(() => (window as unknown as DesktopFileControls).desktopCalls)
  expect(calls.filter(({ command }) => command === 'open_pending_documents')).toEqual([
    { command: 'open_pending_documents' },
    { command: 'open_pending_documents' },
    { command: 'open_pending_documents' },
  ])
  expect(calls.some(({ command }) => command === 'choose_and_open_documents')).toBe(false)
})

test('keeps edits off disk until manual save and discards changes only on confirmation', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  await page.getByRole('tab', { name: '会议.md' }).click()
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  const status = page.getByRole('status', { name: '文档保存状态' })
  const writes = () =>
    page.evaluate(() =>
      (
        window as unknown as { desktopCalls: { command: string; args?: { text?: string } }[] }
      ).desktopCalls.filter(({ command }) => command === 'save_document'),
    )

  await editor.press('Control+A')
  await page.keyboard.insertText('# 手动保存的版本')
  await expect(status).toHaveText('会议.md · 未保存')
  await page.getByRole('tab', { name: '日志.md' }).click()
  await page.getByRole('tab', { name: /会议\.md/ }).click()
  await expect(editor).toHaveText('# 手动保存的版本')
  await page.waitForTimeout(1100)
  expect(await writes()).toHaveLength(0)

  await page.keyboard.press('Control+S')
  await expect(status).toHaveText('会议.md · 已保存')
  expect(await writes()).toMatchObject([{ args: { text: '# 手动保存的版本' } }])

  await editor.press('Control+End')
  await page.keyboard.insertText(' 未保存的追加')
  const close = page.getByTitle('关闭 会议.md')
  const prompt = page.getByRole('dialog', { name: '保存未保存的更改？' })
  await close.click()
  await expect(prompt).toContainText('会议.md')
  await prompt.getByRole('button', { name: '取消' }).click()
  await expect(editor).toContainText('未保存的追加')
  await close.click()
  await prompt.getByRole('button', { name: '不保存', exact: true }).click()
  await expect(page.getByRole('tab', { name: /会议\.md/ })).toHaveCount(0)
  await page.locator('#nav-panel-files > .nav-record').getByText('会议.md', { exact: true }).click()
  await expect(editor).toHaveText('# 手动保存的版本')
  expect(await writes()).toHaveLength(1)

  await editor.press('Control+End')
  await page.keyboard.insertText(' 关闭时保存')
  await close.click()
  await page.evaluate(() => Object.assign(window, { failSave: true }))
  await prompt.getByRole('button', { name: '保存', exact: true }).click()
  await expect(prompt.getByRole('alert')).toContainText('磁盘空间不足')
  await page.evaluate(() => Object.assign(window, { failSave: false }))
  await prompt.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('tab', { name: /会议\.md/ })).toHaveCount(0)
  expect((await writes()).at(-1)?.args?.text).toBe('# 手动保存的版本 关闭时保存')
})

test('manual save overwrites the disk version even during a pending external refresh', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  await page.getByRole('tab', { name: '会议.md' }).click()
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.press('Control+A')
  await page.keyboard.insertText('# 本地保存版本')

  await page.evaluate(() => {
    const desktop = window as unknown as DesktopFileControls
    desktop.holdNextDocumentRead = true
    desktop.updateMeetingOnDisk('# 保存前的外部版本', { replace: true })
  })
  await page.waitForFunction(() => (window as unknown as DesktopFileControls).finishDocumentRead)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status', { name: '文档保存状态' })).toHaveText('会议.md · 已保存')

  const calls = await page.evaluate(() => {
    const desktop = window as unknown as DesktopFileControls
    const callsBeforeRefresh = [...desktop.desktopCalls]
    desktop.finishDocumentRead?.()
    return callsBeforeRefresh
  })
  expect(calls.filter(({ command }) => command === 'save_document')).toEqual([
    {
      command: 'save_document',
      args: {
        token: 'meeting-token',
        text: '# 本地保存版本',
        metadata: expect.any(Object),
        revision: expect.any(Number),
      },
    },
  ])
  await expect
    .poll(() =>
      page.evaluate(
        (offset) =>
          (window as unknown as DesktopFileControls).desktopCalls
            .slice(offset)
            .some(({ command }) => command === 'read_latest_document'),
        calls.length,
      ),
    )
    .toBe(true)
  await expect(editor).toHaveText('# 本地保存版本')
  await expect(page.getByRole('region', { name: '文件冲突对比' })).toHaveCount(0)
})

test('automatically refreshes source and preview when an open file changes or is replaced', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  await page.getByRole('tab', { name: '会议.md' }).click()
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  const preview = page.frameLocator('iframe.preview-frame')
  const status = page.getByRole('status', { name: '文档保存状态' })

  await page.evaluate(() =>
    (window as unknown as DesktopFileControls).updateMeetingOnDisk('# 第一次外部更新'),
  )
  await expect(editor).toHaveText('# 第一次外部更新')
  await expect(preview.getByRole('heading', { name: '第一次外部更新' })).toBeVisible()

  await editor.press('Control+End')
  await page.keyboard.insertText(' 有未保存的编辑')
  await expect(status).toHaveText('会议.md · 未保存')
  await page.evaluate(() =>
    (window as unknown as DesktopFileControls).updateMeetingOnDisk('# 外部替换版本', {
      replace: true,
    }),
  )
  await expect(editor).toHaveText('# 外部替换版本')
  await expect(preview.getByRole('heading', { name: '外部替换版本' })).toBeVisible()
  await expect(status).toHaveText('会议.md · 已保存')
  await expect(page.getByRole('region', { name: '文件冲突对比' })).toHaveCount(0)
  await editor.press('Control+Z')
  await expect(editor).toHaveText('# 第一次外部更新 有未保存的编辑')
  await expect(status).toHaveText('会议.md · 未保存')
})

test('a failed write does not reload the incomplete disk contents over the editor', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  await page.getByRole('tab', { name: '会议.md' }).click()
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  const status = page.getByRole('status', { name: '文档保存状态' })
  await editor.press('Control+A')
  await page.keyboard.insertText('# 写入中断后保留的完整内容')
  await page.evaluate(() => Object.assign(window, { failPartialSave: true }))
  await page.keyboard.press('Control+S')
  await expect(status).toHaveText('会议.md · 保存失败')
  await expect(editor).toHaveText('# 写入中断后保留的完整内容')
  await page.evaluate(() => Object.assign(window, { failPartialSave: false }))
  await page.getByRole('button', { name: '重试' }).click()
  await expect(status).toHaveText('会议.md · 已保存')
  await expect(editor).toHaveText('# 写入中断后保留的完整内容')
})

test('intercepts the native window close while there are unsaved changes', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { isTauri: true }))
  await openSampleDocuments(page)
  await page.getByRole('textbox', { name: '源码编辑器' }).press('Control+End')
  await page.keyboard.insertText('内存草稿')
  const requestClose = () =>
    page.evaluate(() =>
      (window as unknown as { requestNativeClose: () => unknown }).requestNativeClose(),
    )
  const commands = () =>
    page.evaluate(() =>
      (window as unknown as { desktopCalls: { command: string }[] }).desktopCalls.map(
        ({ command }) => command,
      ),
    )
  const prompt = page.getByRole('dialog', { name: '保存未保存的更改？' })
  await requestClose()
  await expect(prompt).toContainText('README.md')
  expect(await commands()).not.toContain('plugin:window|destroy')
  await prompt.getByRole('button', { name: '取消' }).click()
  await expect(page.getByRole('textbox', { name: '源码编辑器' })).toContainText('内存草稿')
  await requestClose()
  await prompt.getByRole('button', { name: '全部不保存' }).click()
  expect(await commands()).toContain('plugin:window|destroy')
  expect(await commands()).not.toContain('save_document_as')
})

test('browses a selected workspace, then follows and refreshes the opened document folder', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件夹/ }).click()
  const workspace = page.getByRole('region', { name: '工作区：我的工作区' })
  const directory = workspace.getByRole('button', { name: '项目' })
  await expect(directory).toHaveAttribute('aria-expanded', 'false')
  await directory.click()
  await workspace.getByRole('button', { name: '会议.md' }).click()
  await expect(page.getByRole('tab', { name: '会议.md' })).toBeVisible()
  await expect(page.locator('.cm-content')).toContainText('会议记录')
  const location = page.getByRole('navigation', { name: '当前文档路径' })
  await expect(location.locator('.document-path-part')).toHaveText([
    'C:',
    '我的工作区',
    '项目',
    '会议.md',
  ])
  await expect(
    page.locator('.nav-record').and(page.getByRole('button', { name: '会议.md', exact: true })),
  ).toHaveAttribute('title', String.raw`C:\我的工作区\项目\会议.md`)
  const calls = await page.evaluate(
    () => (window as unknown as { desktopCalls: unknown[] }).desktopCalls,
  )
  expect(calls).toEqual(
    expect.arrayContaining([
      { command: 'list_folder', args: { token: 'folder-token', relativePath: '项目' } },
      {
        command: 'open_folder_document',
        args: { token: 'folder-token', relativePath: '项目/会议.md' },
      },
    ]),
  )
  const documentFolder = page.getByRole('region', { name: '当前文档文件夹：项目' })
  await expect(workspace).toHaveCount(0)
  await expect(documentFolder.getByRole('button', { name: '会议.md' })).toHaveClass(/selected/)
  await documentFolder.getByRole('button', { name: '刷新文件夹' }).click()
  await expect(documentFolder.getByRole('button', { name: '新文档.md' })).toBeVisible()
})

test('follows directly opened documents, sibling files and Save As destinations', async ({
  page,
}) => {
  await page.goto('/')
  const fileMenu = page.getByRole('button', { name: '文件', exact: true })
  await fileMenu.click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  const journalFolder = page.getByRole('region', { name: '当前文档文件夹：日记' })
  const projectFolder = page.getByRole('region', { name: '当前文档文件夹：项目' })
  await expect(journalFolder.locator('.file-entry')).toHaveText(['日志.md'])
  await page.getByRole('tab', { name: '会议.md' }).click()
  await expect(journalFolder).toHaveCount(0)
  await expect(projectFolder.locator('.file-entry')).toHaveText(['会议.md', '议程.MARKDOWN'])
  await projectFolder.getByRole('button', { name: '议程.MARKDOWN' }).click()
  await expect(page.getByRole('tab', { name: '议程.MARKDOWN' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(projectFolder.getByRole('button', { name: '议程.MARKDOWN' })).toHaveClass(/selected/)

  await page.getByRole('tab', { name: '日志.md' }).click()
  await fileMenu.click()
  await page.getByRole('menuitem', { name: /另存为/ }).click()
  await expect(journalFolder).toHaveCount(0)
  const draftFolder = page.getByRole('region', { name: '当前文档文件夹：草稿' })
  await expect(draftFolder.locator('.file-entry')).toHaveText(['新稿.md'])
})

test('reopens an authorized desktop file from recent files and favorites without the picker', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  const tab = page.getByRole('tab', { name: '会议.md' })
  const close = page.getByTitle('关闭 会议.md')
  await tab.click()
  await page.getByRole('button', { name: '收藏当前文档' }).click()
  await close.click()

  const path = String.raw`C:\我的工作区\项目\会议.md`
  for (const selector of ['#nav-panel-files > .nav-record', '.favorite-record > .nav-record']) {
    const record = page.locator(selector).and(page.getByTitle(path))
    await expect(record).toHaveText('会议.md')
    await expect(tab).toHaveCount(0)
    await record.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.cm-content')).toContainText('会议记录')
    await close.click()
  }

  const commands = await page.evaluate(() =>
    (window as unknown as { desktopCalls: { command: string }[] }).desktopCalls.map(
      ({ command }) => command,
    ),
  )
  expect(commands.filter((command) => command === 'open_document')).toHaveLength(2)
  expect(commands.filter((command) => command === 'choose_and_open_documents')).toHaveLength(1)
})

test('reopens a recent document directly after the session reloads', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: /打开文件(?!夹)/ }).click()
  const path = String.raw`C:\我的工作区\项目\会议.md`
  const record = page.locator('#nav-panel-files > .nav-record').and(page.getByTitle(path))
  await expect(record).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        (name) => localStorage.getItem('markdown-studio.settings')?.includes(name),
        '会议.md',
      ),
    )
    .toBe(true)

  await page.reload()
  const tab = page.getByRole('tab', { name: '会议.md' })
  await expect(tab).toHaveCount(0)
  await record.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cm-content')).toContainText('会议记录')
  const commands = await page.evaluate(
    () => (window as unknown as { desktopCalls: { command: string }[] }).desktopCalls,
  )
  expect(commands).toContainEqual({
    command: 'reopen_remembered_document',
    args: { displayPath: path },
  })
  expect(commands.map(({ command }) => command)).not.toContain('choose_and_open_documents')
})

test('renews an old history entry only after the user chooses the file', async ({ page }) => {
  const path = String.raw`C:\我的工作区\项目\会议.md`
  await page.addInitScript((recentPath) => {
    localStorage.setItem(
      'markdown-studio.settings',
      JSON.stringify({ schemaVersion: 1, recent: [recentPath] }),
    )
  }, path)
  await page.goto('/')
  const record = page.locator('#nav-panel-files > .nav-record').and(page.getByTitle(path))
  const tab = page.getByRole('tab', { name: '会议.md' })
  const dialog = page.getByRole('dialog', { name: '重新选择历史文件' })
  const pickerCalls = () =>
    page.evaluate(
      () =>
        (window as unknown as { desktopCalls: { command: string }[] }).desktopCalls.filter(
          ({ command }) => command === 'choose_and_open_documents',
        ).length,
    )

  await record.click()
  await expect(dialog).toContainText('尚未获得读取「会议.md」的授权')
  await expect(tab).toHaveCount(0)
  expect(await pickerCalls()).toBe(0)
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  await expect(record).toBeFocused()
  expect(await pickerCalls()).toBe(0)

  await record.click()
  await dialog.getByRole('button', { name: '重新选择文件' }).click()
  await expect(dialog).toBeHidden()
  await expect(tab).toBeVisible()
  expect(await pickerCalls()).toBe(1)

  await page.reload()
  await record.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(dialog).toBeHidden()
  expect(await pickerCalls()).toBe(0)
})

test('exports an unsaved snapshot as PDF directly from the menu and toolbar', async ({ page }) => {
  await openSampleDocuments(page)
  const editor = page.getByRole('textbox', { name: '源码编辑器' })
  await editor.press('Control+A')
  await page.keyboard.insertText('# 并未保存\n\n- [ ] 任务\n\n<script>unsafeExport()</script>')

  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: '导出 PDF', exact: true }).click()
  const feedback = page.getByRole('status', { name: '命令反馈' })
  await expect(feedback).toContainText('已导出 README.pdf')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(editor).toContainText('并未保存')

  await page.evaluate(() => {
    ;(window as unknown as { cancelExport: boolean }).cancelExport = true
  })
  await page.getByRole('button', { name: '仅源码' }).click()
  await page.getByRole('tab', { name: /notes\.md/ }).click()
  await page.getByRole('button', { name: '导出 PDF', exact: true }).click()
  await expect(feedback).toContainText('已取消导出')
  const calls = await page.evaluate(() =>
    (
      window as unknown as {
        desktopCalls: { command: string; args?: { name?: string; html?: string } }[]
      }
    ).desktopCalls.filter(({ command }) => command === 'export_document'),
  )
  expect(calls.map(({ args }) => args?.name)).toEqual(['README', 'notes'])
  expect(calls[0]?.args).not.toHaveProperty('format')
  expect(calls[0]?.args?.html).toContain('并未保存')
  expect(calls[0]?.args?.html).toContain('disabled')
  expect(calls[0]?.args?.html).not.toContain('unsafeExport')
  expect(calls[0]?.args?.html).not.toContain('data-source-block=')
})
