<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import UiButton from './components/ui/UiButton.vue'
import UiDialog from './components/ui/UiDialog.vue'
import UiIcon from './components/ui/UiIcon.vue'
import UiTooltip from './components/ui/UiTooltip.vue'
import DocumentTabItem from './features/workbench/DocumentTab.vue'
import StackPagePeek from './features/workbench/StackPagePeek.vue'
import WorkspaceTree from './features/documents/WorkspaceTree.vue'
import MarkdownEditor from './features/editor/MarkdownEditor.vue'
import {
  commandIsEnabled,
  commandMenus,
  commands,
  type CommandDefinition,
  type CommandId,
  type CommandMenu,
} from './features/workbench/commands'
import {
  applyTheme,
  normalizeWindowBounds,
  useSettingsStore,
  type LayoutMode,
  type ThemePreference,
} from './features/workbench/settings'
import { EditorRegistry } from './features/editor/editor-registry'
import { createPreviewFrameDocument } from './features/preview/render-safety'
import {
  RenderScheduler,
  type OutlineHeading,
  type RenderResult,
} from './features/preview/markdown-renderer'
import { SourceMapService } from './features/preview/source-map'
import { PreviewScroll } from './features/preview/preview-scroll'
import { PreviewContent } from './features/preview/preview-content'
import { MermaidPreview } from './features/preview/mermaid-preview'
import { createDocumentExport } from './features/documents/document-export'
import { fileDisplayPath, fileNameFromPath } from './features/documents/file-display-path'
import { getStackLayout, stackSpineWidth } from './features/workbench/stack-layout'
import { DocumentStatsScheduler, type DocumentStats } from './features/documents/document-stats'
import { SaveCoordinator, type SaveStatus } from './features/documents/save-coordinator'
import {
  createFileIpc,
  type OpenDocument,
  type OpenFolder,
  type TauriInvoke,
} from './platform/tauri/file-ipc'
import {
  createConflictSession,
  diskVersionChanged,
  type ConflictSession,
} from './features/documents/document-conflict'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isolateHistory } from '@codemirror/commands'

type NavTab = 'files' | 'outline'
type FileEntry = {
  id: string
  label: string
  path: string
}
type DocumentTab = {
  id: string
  label: string
  modified: boolean
  token?: OpenDocument['token']
  displayPath?: string
  identity?: OpenDocument['identity']
  metadata?: OpenDocument['metadata']
  readOnly?: boolean
  diskVersion?: OpenDocument['diskVersion']
}

const desktopInvoke = (
  globalThis as typeof globalThis & {
    __TAURI_INTERNALS__?: { invoke: TauriInvoke }
  }
).__TAURI_INTERNALS__?.invoke
const fileIpc = desktopInvoke ? createFileIpc(desktopInvoke) : undefined
const openingLaunchDocuments = ref(Boolean(fileIpc))
const documentDragPreview = ref<{ name: string; count: number } | null>(null)
const documentDragPoint = ref<{ x: number; y: number } | null>(null)
let readingIncomingDocuments = false
let incomingDocumentsQueued = false

const shell = useTemplateRef('shell')
const documentDeck = useTemplateRef('documentDeck')
const central = useTemplateRef('central')
const settingsStore = useSettingsStore()
settingsStore.hydrate()
const persisted = settingsStore.state
const navWidth = ref(persisted.settings.layout.navWidth)
const viewportWidth = ref(1440)
const centralWidth = ref(0)
const previewRatio = ref(persisted.settings.layout.previewRatio)
const navVisible = ref(persisted.settings.layout.navVisible)
const layoutMode = ref<LayoutMode>(persisted.settings.layout.mode)
const narrowPane = ref<'preview' | 'source'>(persisted.settings.layout.narrowPane)
const scrollSync = ref(persisted.settings.layout.scrollSync)
const themePreference = ref<ThemePreference>(persisted.settings.theme)
const systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(systemThemeQuery.matches)
const darkTheme = computed(() =>
  themePreference.value === 'system' ? systemDark.value : themePreference.value === 'dark',
)
const themeAction = computed(() => (darkTheme.value ? '切换到浅色主题' : '切换到深色主题'))
let themeTransition: ReturnType<typeof document.startViewTransition> | undefined
let stackTransition: ReturnType<typeof document.startViewTransition> | undefined
let stackSwitchSequence = 0
const stackAnimating = ref(false)
type StackMotion = 'layout' | 'forward' | 'backward'
const stackMotion = ref<StackMotion>()
let pendingStackChange: (() => void) | undefined
const editorRegistry = new EditorRegistry()
const renderScheduler = new RenderScheduler()
const statsScheduler = new DocumentStatsScheduler()
const sourceMapService = new SourceMapService()
const previewScroll = new PreviewScroll(editorRegistry)
const mermaidPreview = new MermaidPreview()
const previewShell = createPreviewFrameDocument()
const previewFrame = useTemplateRef('previewFrame')
const secondPreviewFrame = useTemplateRef('secondPreviewFrame')
const currentStats = ref<DocumentStats | undefined>()
const statsPending = ref(false)
const cursorPosition = ref({ line: 1, column: 1 })
const saveStates = ref<Record<string, SaveStatus>>({})
const saveErrors = ref<Record<string, string>>({})
const savingAs = new Set<string>()
const conflicts = ref<Record<string, ConflictSession | undefined>>({})
const saveCoordinator = new SaveCoordinator((documentId, status, error) => {
  saveStates.value = { ...saveStates.value, [documentId]: status }
  if (error) {
    saveErrors.value = {
      ...saveErrors.value,
      [documentId]: describeSaveError(error),
    }
  }
})
type PreviewResult = Pick<
  RenderResult,
  'documentId' | 'revision' | 'html' | 'blocks' | 'sourceProof'
>
let previewResult: PreviewResult | undefined
let secondPreviewResult: PreviewResult | undefined
const pagePreviews = ref(new Map<string, PreviewResult & { headings?: OutlineHeading[] }>())
const outline = ref<OutlineHeading[]>([])
const outlineReady = ref(false)
const displayedOutline = computed<{ headings: OutlineHeading[]; ready: boolean }>((previous) =>
  stackAnimating.value && previous
    ? previous
    : { headings: outline.value, ready: outlineReady.value },
)
const outlineBaseLevel = computed(() =>
  displayedOutline.value.headings.reduce((level, heading) => Math.min(level, heading.level), 6),
)
function createPreviewContent() {
  return new PreviewContent({
    renderDiagram: (source, isCurrent) => mermaidPreview.render(source, isCurrent),
    toggleTask(snapshot, block, checked) {
      const session = editorRegistry.get(snapshot.documentId)
      const column = block.taskColumn
      if (
        !session ||
        column === undefined ||
        (snapshot.documentId !== activeTab.value &&
          snapshot.documentId !== secondDocument.value?.id) ||
        session.revision !== snapshot.revision ||
        session.state.readOnly ||
        tabs.value.find((tab) => tab.id === snapshot.documentId)?.readOnly ||
        block.fromLine < 0 ||
        block.fromLine >= session.state.doc.lines
      )
        return false
      const line = session.state.doc.line(block.fromLine + 1)
      if (!/^\[[ xX]\]$/.test(line.text.slice(column - 1, column + 2))) return false
      editorRegistry.dispatch(snapshot.documentId, {
        changes: {
          from: line.from + column,
          to: line.from + column + 1,
          insert: checked ? 'x' : ' ',
        },
        annotations: isolateHistory.of('full'),
        userEvent: 'input.preview.task',
      })
      return true
    },
  })
}
const previewContent = createPreviewContent()
const secondPreviewContent = createPreviewContent()
const stopEditorSubscription = editorRegistry.subscribe(({ id, dirty }) => {
  const tab = tabs.value.find((item) => item.id === id)
  if (tab) tab.modified = dirty
  renderScheduler.schedule({
    documentId: id,
    revision: editorRegistry.get(id)?.revision ?? 0,
    source: editorRegistry.getText(id),
  })
  scheduleStats(id)
})
const activeNav = ref<NavTab>('files')
const fileEntries: FileEntry[] = [
  { id: 'readme', label: 'README.md', path: 'docs/README.md' },
  { id: 'readme-example', label: 'README.md', path: 'examples/README.md' },
  { id: 'notes', label: 'notes.md', path: 'docs/notes.md' },
]
const activeTab = ref<string | null>(null)
const tabs = ref<DocumentTab[]>([])
const editorTexts: Record<string, string> = {
  readme: '# PaperLei\n\n在右侧编辑 Markdown 源码。\n',
  notes: '# Notes\n\n这是一个独立的文档草稿。\n',
}
const stopCursorSubscription = editorRegistry.subscribeCursor((id) => {
  if (id === activeTab.value) cursorPosition.value = editorRegistry.cursorPosition(id)
})
const stopStatsSubscription = statsScheduler.subscribe((event) => {
  if (
    event.documentId === activeTab.value &&
    event.revision === editorRegistry.get(event.documentId)?.revision
  ) {
    currentStats.value = event.stats
    statsPending.value = false
  }
})
const stopRenderSubscription = renderScheduler.subscribe((result) => {
  const primary = result.documentId === activeTab.value
  const secondary = result.documentId === secondDocument.value?.id
  if (!tabs.value.some((tab) => tab.id === result.documentId)) return
  const rendered = {
    documentId: result.documentId,
    revision: result.revision,
    blocks: result.blocks,
    sourceProof: result.sourceProof,
    html: renderScheduler.sanitize(result.html),
    headings: result.headings,
  }
  pagePreviews.value.delete(result.documentId)
  pagePreviews.value.set(result.documentId, rendered)
  if (pagePreviews.value.size > 12)
    pagePreviews.value.delete(pagePreviews.value.keys().next().value!)
  if (primary) {
    outline.value = result.headings ?? []
    outlineReady.value = true
    previewResult = rendered
    updatePreview()
  } else if (secondary) {
    secondPreviewResult = rendered
    updateSecondPreview()
  }
})
const openMenu = ref<CommandMenu | null>(null)
const commandBar = useTemplateRef('commandBar')
const lastCommand = ref('')
const workspaceFolder = ref<OpenFolder>()
const documentFolder = ref<OpenFolder>()
const documentFolderActivePath = ref<string>()
const documentFolderMessage = ref('')
const sidebarFolder = computed(() => workspaceFolder.value ?? documentFolder.value)
let choosingFolder = false
const exportBusy = ref(false)
const dragging = ref(false)
const navTabs: { id: NavTab; label: string }[] = [
  { id: 'files', label: '文件' },
  { id: 'outline', label: '大纲' },
]
const layouts = [
  { mode: 'split', label: '双栏', command: 'view.split' },
  { mode: 'preview', label: '仅预览', command: 'view.preview' },
  { mode: 'source', label: '仅源码', command: 'view.source' },
] as const
const fileFolders = new Map<string, FileEntry[]>()
for (const file of fileEntries) {
  const folder = file.path.slice(0, file.path.lastIndexOf('/'))
  const entries = fileFolders.get(folder) ?? []
  entries.push(file)
  fileFolders.set(folder, entries)
}
const collapsedFolders = ref(new Set<string>())
const recentFiles = ref([...new Set(persisted.recent.map(fileDisplayPath))])
const favoriteFiles = ref([...new Set(persisted.favorites.map(fileDisplayPath))])
const knownFileTokens = new Map<string, OpenDocument['token']>()
const historyAccessPath = ref<string>()
const historyAccessDialogOpen = computed({
  get: () => historyAccessPath.value !== undefined,
  set: (open) => {
    if (!open) historyAccessPath.value = undefined
  },
})
const closeRequest = ref<{ kind: 'tab' | 'window'; ids: string[] }>()
const closeBusy = ref(false)
const closeError = ref('')
const closeDialogOpen = computed({
  get: () => Boolean(closeRequest.value),
  set: (open) => {
    if (!open && !closeBusy.value) {
      closeRequest.value = undefined
      closeError.value = ''
    }
  },
})
const closeDocuments = computed(() =>
  tabs.value.filter((tab) => closeRequest.value?.ids.includes(tab.id) && tab.modified),
)
const hasDocument = computed(() => activeTab.value !== null)
const activeDocument = computed(() => tabs.value.find((tab) => tab.id === activeTab.value))
const sidebarTab = ref(activeTab.value)
const sidebarDocument = computed(() => tabs.value.find((tab) => tab.id === sidebarTab.value))
const activeFilePath = computed(() => activeDocument.value && tabFilePath(activeDocument.value))
const sampleFolder = computed(() => {
  const tab = sidebarDocument.value
  const path = tab && tabFilePath(tab)
  return !tab?.token && path ? path.slice(0, path.lastIndexOf('/')) : undefined
})
const isFavorite = computed(() =>
  favoriteFiles.value.some((path) => samePath(path, activeFilePath.value)),
)
const displayedDocumentPath = computed(() => {
  const tab = activeDocument.value
  return tab && (activeFilePath.value ?? tab.label)
})
const documentPathParts = computed(
  () => displayedDocumentPath.value?.split(/[\\/]+/).filter(Boolean) ?? [],
)
let nextUntitled = 1
const saveStatus = computed(() => {
  const tab = activeDocument.value
  if (!tab) return ''
  const status = saveStates.value[tab.id]
  if (status === 'saving') return '正在保存…'
  if (status === 'error') return '保存失败'
  if (status === 'conflict') return '文件冲突'
  if (tab.readOnly) return '只读'
  return tab.modified || (tab.id.startsWith('untitled-') && !tab.token) ? '未保存' : '已保存'
})

const isNarrow = computed(() => viewportWidth.value - navWidth.value < 640)
const navCollapsed = computed(() => !navVisible.value || isNarrow.value)
const stackedTabs = ref(false)
const activeTabIndex = computed(() => tabs.value.findIndex((tab) => tab.id === activeTab.value))
const stackLayout = computed(() =>
  getStackLayout(
    workspaceWidth.value,
    tabs.value.length,
    activeTabIndex.value,
    layoutMode.value !== 'split',
  ),
)
const secondDocument = computed(() =>
  stackedTabs.value && stackLayout.value.secondary !== undefined
    ? tabs.value[stackLayout.value.secondary]
    : undefined,
)
const stackPeeks = computed(() => {
  if (!stackedTabs.value) return []
  const { startCandidate, endCandidate } = stackLayout.value
  return [
    { side: 'start', tab: tabs.value[startCandidate ?? -1] },
    { side: 'end', tab: tabs.value[endCandidate ?? -1] },
  ].flatMap(({ side, tab }) => (tab ? [{ side: side as 'start' | 'end', tab }] : []))
})
const focusedSource = ref<string>()
const stackGroups = computed(() => {
  const { first, end, startCandidate, endCandidate } = stackLayout.value
  const groups = [
    { slot: 'start', from: 0, to: startCandidate ?? first },
    { slot: 'peek-start', from: startCandidate ?? first, to: first },
    { slot: 'open', from: first, to: end },
    { slot: 'peek-end', from: end, to: endCandidate === undefined ? end : end + 1 },
    { slot: 'end', from: endCandidate === undefined ? end : end + 1, to: tabs.value.length },
  ]
  return groups
    .filter(({ from, to }) => from < to)
    .map(({ slot, from, to }) => ({ slot, offset: from, tabs: tabs.value.slice(from, to) }))
})
const primaryOnRight = computed(
  () => secondDocument.value && stackLayout.value.first < activeTabIndex.value,
)
const stackGroupsRef = useTemplateRef<HTMLElement[]>('stackGroup')
const workspaceWidth = computed(
  () => viewportWidth.value - (navCollapsed.value ? 0 : navWidth.value),
)
const compactWorkbench = computed(
  () =>
    (stackedTabs.value ? stackLayout.value.contentWidth : workspaceWidth.value) < 648 ||
    isNarrow.value,
)
const effectiveMode = computed<LayoutMode>(() => {
  if (layoutMode.value === 'split') return compactWorkbench.value ? narrowPane.value : 'split'
  return layoutMode.value
})
const documentStatus = computed(() => ({
  label: activeDocument.value?.label,
  saveStatus: saveStatus.value,
  cursor: cursorPosition.value,
  stats: currentStats.value,
  pending: statsPending.value,
  mode: effectiveMode.value,
}))
const displayedStatus = computed<typeof documentStatus.value>((previous) =>
  stackAnimating.value && previous ? previous : documentStatus.value,
)
const splitWidth = computed(() => centralWidth.value - (stackedTabs.value ? stackSpineWidth : 0))
const separatorMax = computed(() => Math.max(320, splitWidth.value - 328))
const previewPixels = computed(() =>
  Math.min(
    separatorMax.value,
    Math.max(320, Math.round((splitWidth.value * previewRatio.value) / 100)),
  ),
)
const shellStyle = computed(() => ({
  '--nav-width': `${navWidth.value}px`,
  '--preview-share': previewRatio.value / 100,
  '--stack-spine-width': `${stackSpineWidth}px`,
  '--stack-start-width': `${stackedTabs.value ? stackLayout.value.startWidth : 0}px`,
  '--stack-end-width': `${stackedTabs.value ? stackLayout.value.endWidth : 0}px`,
  '--stack-start-peek': `${stackedTabs.value && stackLayout.value.startPeek ? stackLayout.value.startPeek + stackSpineWidth : 0}px`,
  '--stack-end-peek': `${stackedTabs.value && stackLayout.value.endPeek ? stackLayout.value.endPeek + stackSpineWidth : 0}px`,
}))
applyTheme(themePreference.value)

function updateViewport() {
  viewportWidth.value = window.innerWidth
}

function scheduleActiveRender() {
  if (activeTab.value) scheduleDocumentRender(activeTab.value)
}

function scheduleDocumentRender(id: string) {
  renderScheduler.schedule({
    documentId: id,
    revision: editorRegistry.get(id)?.revision ?? 0,
    source: editorRegistry.getText(id),
  })
}

function cachedPreview(id?: string) {
  if (!id) return undefined
  const result = pagePreviews.value.get(id)
  return result?.revision === editorRegistry.get(id)?.revision ? result : undefined
}

function stackPageName(id: string, part: 'preview' | 'source' | 'spine' | 'path') {
  return stackMotion.value ? `stack-${part}-${id}` : undefined
}

function changeStack(id: string | null = null) {
  if (stackAnimating.value) {
    pendingStackChange = () => changeStack(id)
    return
  }
  const nextIndex =
    id === null ? activeTabIndex.value : tabs.value.findIndex((tab) => tab.id === id)
  if (nextIndex < 0 || (id !== null && (!stackedTabs.value || id === activeTab.value))) return
  const direction =
    id === null ? 'layout' : nextIndex > activeTabIndex.value ? 'forward' : 'backward'
  const change = () => {
    if (id === null) stackedTabs.value = !stackedTabs.value
    else activeTab.value = id
  }
  const deck = documentDeck.value as
    | (HTMLElement & {
        startViewTransition?: Document['startViewTransition']
      })
    | null
  if (
    themeTransition ||
    !deck?.startViewTransition ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    change()
    if (id !== null) focusDocumentTab(id)
    return
  }
  const sequence = ++stackSwitchSequence
  stackAnimating.value = true
  void animateStack()

  async function animateStack() {
    let changed = false
    function commit() {
      if (changed || sequence !== stackSwitchSequence) return
      changed = true
      change()
    }
    try {
      await prepareStackPreviews(nextIndex, id !== null || !stackedTabs.value)
      if (sequence !== stackSwitchSequence) return
      if (id !== null && !tabs.value.some((tab) => tab.id === id)) return
      if (themeTransition) {
        commit()
        return
      }
      stackMotion.value = direction
      await nextTick()
      if (!deck?.isConnected || sequence !== stackSwitchSequence) return
      const transition = deck.startViewTransition!(async () => {
        commit()
        await nextTick()
        updateCentralSize()
        await new Promise((resolve) => window.requestAnimationFrame(resolve))
      })
      stackTransition = transition
      void transition.ready.catch(() => {})
      await transition.finished
    } catch {
      commit()
    } finally {
      if (id !== null && activeTab.value === id) focusDocumentTab(id)
      if (sequence === stackSwitchSequence) {
        stackTransition = undefined
        stackMotion.value = undefined
        stackAnimating.value = false
        const next = pendingStackChange
        pendingStackChange = undefined
        next?.()
      }
    }
  }
}

async function prepareStackPreviews(index: number, nextStacked: boolean) {
  if (layoutMode.value === 'source') return
  const layout = nextStacked
    ? getStackLayout(workspaceWidth.value, tabs.value.length, index, layoutMode.value !== 'split')
    : undefined
  const missing = new Set<string>()
  for (const position of [index, layout?.secondary]) {
    const id = position === undefined ? undefined : tabs.value[position]?.id
    if (id && !cachedPreview(id)) missing.add(id)
  }
  if (!missing.size) return
  await new Promise<void>((resolve) => {
    const stop = renderScheduler.subscribe(({ documentId }) => {
      missing.delete(documentId)
      if (!missing.size) finish()
    })
    const deadline = window.setTimeout(finish, 160)
    function finish() {
      window.clearTimeout(deadline)
      stop()
      resolve()
    }
    for (const id of missing) scheduleDocumentRender(id)
  })
}

function scheduleStats(id: string) {
  if (id !== activeTab.value) return
  currentStats.value = undefined
  statsPending.value = true
  statsScheduler.schedule({
    documentId: id,
    revision: editorRegistry.get(id)?.revision ?? 0,
    source: editorRegistry.getText(id),
  })
}

function watchAuthorizedDocument(token: OpenDocument['token']) {
  void fileIpc?.watchDocument(token).catch(() => {
    lastCommand.value = '文件变更监听不可用；切回应用时仍会复核磁盘版本'
  })
}

function describeSaveError(error: unknown) {
  const payload = error as { code?: string; message?: string }
  if (payload?.code === 'CONFLICT_DURING_COMMIT') {
    const operationId = (error as { operationId?: string })?.operationId
    return `提交期间发现磁盘竞态，恢复副本已保留${operationId ? `（${operationId}）` : ''}`
  }
  if (payload?.code === 'CONFLICT') return '磁盘文件已变化；请另存为或处理冲突后再保存'
  if (payload?.code === 'READ_ONLY') return '文件为只读状态，当前编辑仍保留在内存中'
  if (payload?.code === 'DISK_FULL') return '磁盘空间不足，当前编辑仍保留在内存中'
  if (payload?.code === 'FILE_BUSY') return '文件正被其他程序占用，可重试或另存为'
  return payload?.message ?? '保存失败，当前编辑仍保留在内存中'
}

async function beginConflict(
  id: string,
  reason: 'modified' | 'missing' | 'replaced' | 'unavailable' = 'modified',
  message?: string,
) {
  const tab = tabs.value.find((item) => item.id === id)
  if (!tab?.token) return
  saveCoordinator.pause(id)
  const base = editorRegistry.getSavedText(id)
  let disk: OpenDocument | null = null
  if (fileIpc) {
    try {
      disk = await fileIpc.readLatestDocument(tab.token)
      reason =
        disk.identity.volume === tab.identity?.volume && disk.identity.index === tab.identity?.index
          ? reason
          : 'replaced'
    } catch (error) {
      reason = (error as { code?: string })?.code === 'NOT_FOUND' ? 'missing' : 'unavailable'
    }
  }
  if (!tabs.value.includes(tab)) return
  conflicts.value = {
    ...conflicts.value,
    [id]: createConflictSession(id, base, editorRegistry.getText(id), disk, reason),
  }
  showSourcePane()
  saveStates.value = { ...saveStates.value, [id]: 'conflict' }
  saveErrors.value = { ...saveErrors.value, [id]: message ?? describeConflict(reason) }
}

function describeConflict(reason: ConflictSession['reason']) {
  if (reason === 'missing') return '原文件已删除或移动；请另存为保留当前编辑'
  if (reason === 'unavailable') return '无法读取原文件；请另存为保留当前编辑'
  if (reason === 'replaced') return '原文件已被替换；请查看差异或明确覆盖'
  return '文件已在外部更新；请查看差异或明确处理'
}

async function reloadConflict(id: string) {
  const conflict = conflicts.value[id]
  const tab = tabs.value.find((item) => item.id === id)
  if (!conflict?.disk || !tab) return
  if (conflict.local !== editorRegistry.getSavedText(id)) {
    const confirmed = window.confirm('重新加载会丢弃当前本地编辑。是否继续？')
    if (!confirmed) return
  }
  const revision = editorRegistry.get(id)?.revision
  try {
    const adopted = fileIpc
      ? await fileIpc.adoptDocumentVersion(tab.token!, conflict.disk.diskVersion)
      : conflict.disk
    if (revision !== editorRegistry.get(id)?.revision) {
      await beginConflict(id)
      return
    }
    editorRegistry.reload(id, adopted.text)
    tab.metadata = adopted.metadata
    tab.diskVersion = adopted.diskVersion
    tab.identity = adopted.identity
    tab.readOnly = adopted.readOnly
    conflicts.value = { ...conflicts.value, [id]: undefined }
    delete saveErrors.value[id]
    saveCoordinator.resume(id)
    saveStates.value = { ...saveStates.value, [id]: 'saved' }
    lastCommand.value = '已重新加载磁盘版本'
  } catch {
    await beginConflict(id)
  }
}

function keepConflictEdits(id: string) {
  if (!conflicts.value[id]) return
  saveStates.value = { ...saveStates.value, [id]: 'conflict' }
  saveErrors.value = {
    ...saveErrors.value,
    [id]: '已保留当前编辑；如需保存，请另存为或明确覆盖',
  }
}

async function overwriteConflict(id: string) {
  const conflict = conflicts.value[id]
  const tab = tabs.value.find((item) => item.id === id)
  if (!conflict?.disk || !tab?.token || !fileIpc) return
  try {
    const revision = editorRegistry.get(id)?.revision
    const adopted = await fileIpc.adoptDocumentVersion(tab.token, conflict.disk.diskVersion)
    tab.identity = adopted.identity
    tab.diskVersion = adopted.diskVersion
    tab.metadata = adopted.metadata
    tab.readOnly = adopted.readOnly
    conflicts.value = { ...conflicts.value, [id]: undefined }
    delete saveErrors.value[id]
    saveCoordinator.resume(id)
    if (revision !== editorRegistry.get(id)?.revision) {
      await beginConflict(id)
      return
    }
    await saveDocument(id)
    if (!editorRegistry.isDirty(id)) lastCommand.value = '已确认覆盖最新磁盘版本'
  } catch (error) {
    await beginConflict(id, 'modified', describeSaveError(error))
    saveErrors.value = { ...saveErrors.value, [id]: describeSaveError(error) }
  }
}

async function saveDocument(id: string) {
  const tab = tabs.value.find((item) => item.id === id)
  if (!tab || savingAs.has(id)) return
  const session = editorRegistry.get(id)
  if (!session) return
  if (conflicts.value[id] || saveStates.value[id] === 'conflict') {
    lastCommand.value = '文档存在冲突，请先重新加载、另存为或确认覆盖'
    return
  }
  if (!tab.token || !tab.metadata || !tab.diskVersion) {
    await saveDocumentAs(id)
    return
  }
  if (!editorRegistry.isDirty(id)) return
  if (tab.readOnly) {
    lastCommand.value = '文件为只读状态，请使用另存为'
    return
  }
  const request = buildSaveRequest(id)
  if (!request) return
  await saveCoordinator.saveNow(request)
}

function buildSaveRequest(id: string) {
  const tab = tabs.value.find((item) => item.id === id)
  const session = editorRegistry.get(id)
  if (!tab?.token || !tab.metadata || !tab.diskVersion || !session) return undefined
  const revision = session.revision
  const text = editorRegistry.getText(id)
  return {
    documentId: id,
    revision,
    save: async () => {
      if (!fileIpc || !tab.token || !tab.metadata || !tab.diskVersion)
        throw new Error('桌面文件保存服务不可用')
      const result = await fileIpc.saveDocument(
        tab.token,
        text,
        tab.metadata,
        revision,
        tab.diskVersion,
      )
      tab.diskVersion = result.diskVersion
      tab.identity = result.identity
    },
    onSaved: () => {
      editorRegistry.markSaved(id, text)
      tab.modified = editorRegistry.isDirty(id)
      delete saveErrors.value[id]
    },
    onError: (error: unknown) => {
      saveErrors.value = { ...saveErrors.value, [id]: describeSaveError(error) }
      const code = (error as { code?: string })?.code
      if (code === 'CONFLICT' || code === 'CONFLICT_DURING_COMMIT' || code === 'NOT_FOUND')
        void beginConflict(
          id,
          code === 'NOT_FOUND' ? 'missing' : 'modified',
          describeSaveError(error),
        )
    },
  }
}

async function saveDocumentAs(id: string) {
  const tab = tabs.value.find((item) => item.id === id)
  const session = editorRegistry.get(id)
  if (!tab || !session || !fileIpc) {
    lastCommand.value = '另存为仅在桌面应用中可用'
    return
  }
  if (savingAs.has(id) || saveCoordinator.status(id) === 'saving') return
  savingAs.add(id)
  const previousStatus = saveStates.value[id] ?? 'idle'
  saveStates.value[id] = 'saving'
  const text = editorRegistry.getText(id)
  try {
    const saved = await fileIpc.saveDocumentAs(
      text,
      tab.metadata ?? { bom: false, lineEndings: [], trailingNewline: false },
      session.revision,
    )
    if (!saved) {
      saveStates.value[id] = previousStatus
      return
    }
    if (tab.token) void fileIpc.unwatchDocument(tab.token)
    tab.token = saved.token
    tab.label = saved.name
    tab.displayPath = fileDisplayPath(saved.displayPath)
    knownFileTokens.set(tab.displayPath.toLowerCase(), saved.token)
    rememberRecentFile(tab.displayPath)
    tab.identity = saved.identity
    tab.metadata = saved.metadata
    tab.diskVersion = saved.diskVersion
    tab.readOnly = saved.readOnly
    editorRegistry.markSaved(id, text)
    tab.modified = editorRegistry.isDirty(id)
    conflicts.value = { ...conflicts.value, [id]: undefined }
    delete saveErrors.value[id]
    saveCoordinator.resume(id)
    saveStates.value = { ...saveStates.value, [id]: 'saved' }
    watchAuthorizedDocument(saved.token)
  } catch (error) {
    saveErrors.value = { ...saveErrors.value, [id]: describeSaveError(error) }
    saveStates.value = { ...saveStates.value, [id]: 'error' }
  } finally {
    savingAs.delete(id)
  }
}

async function saveAllDocuments() {
  const dirtyTabs = tabs.value.filter((tab) => editorRegistry.isDirty(tab.id) && !tab.readOnly)
  for (const tab of dirtyTabs) await saveDocument(tab.id)
}

function handlePreviewClick(event: MouseEvent) {
  if (event.button !== 0) return
  const target = event.target as Element | null
  if (!target || typeof target.closest !== 'function') return
  const link = target.closest<HTMLAnchorElement>('a')
  if (link) {
    if (!link.getAttribute('href')?.startsWith('#')) event.preventDefault()
    return
  }
  if (target.ownerDocument.getSelection()?.toString()) return
  if (target.closest('button, input, img, summary, video, audio, .preview-code-header')) return
  const block = target.closest<HTMLElement>('[data-source-block]') ?? findNearestMappedBlock(target)
  if (!block) return
  const mapped = sourceMapService.getBlock(block.dataset.sourceBlock ?? '')
  if (
    !mapped ||
    !activeTab.value ||
    previewResult?.documentId !== activeTab.value ||
    previewResult.revision !== editorRegistry.get(activeTab.value)?.revision
  )
    return
  previewScroll.revealSource(mapped.fromLine, mapped.toLineExclusive)
}

function findNearestMappedBlock(target: Element) {
  const targetTop = target.getBoundingClientRect().top
  const candidates = [
    ...(target.closest('article')?.querySelectorAll<HTMLElement>('[data-source-block]') ?? []),
  ]
  return candidates.reduce<HTMLElement | null>((nearest, candidate) => {
    if (!nearest) return candidate
    return Math.abs(candidate.getBoundingClientRect().top - targetTop) <
      Math.abs(nearest.getBoundingClientRect().top - targetTop)
      ? candidate
      : nearest
  }, null)
}

function bindPreviewInteractions() {
  const frameDocument = previewFrame.value?.contentDocument
  if (!frameDocument) return
  frameDocument.addEventListener('pointerdown', dismissMenuOnOutsidePress, true)
  frameDocument.removeEventListener('click', handlePreviewClick)
  frameDocument.addEventListener('click', handlePreviewClick)
  previewScroll.attach(frameDocument)
  updatePreviewTheme()
  updatePreview()
}

function updatePreview() {
  const result = previewResult?.documentId === activeTab.value ? previewResult : undefined
  sourceMapService.setBlocks(result?.blocks ?? [])
  previewScroll.update(
    result?.documentId,
    result?.revision ?? -1,
    result?.html ?? '',
    result?.blocks ?? [],
  )
  const article =
    previewFrame.value?.contentDocument?.querySelector<HTMLElement>('article.markdown-body')
  if (article) previewContent.decorate(article, result, !activeDocument.value?.readOnly)
}

function updateSecondPreview() {
  const article =
    secondPreviewFrame.value?.contentDocument?.querySelector<HTMLElement>('article.markdown-body')
  if (!article) return
  const tab = secondDocument.value
  const result = secondPreviewResult?.documentId === tab?.id ? secondPreviewResult : undefined
  if (article.dataset.documentId !== tab?.id) {
    article.ownerDocument.defaultView?.scrollTo(0, 0)
    article.dataset.documentId = tab?.id ?? ''
  }
  article.innerHTML = result?.html ?? ''
  secondPreviewContent.decorate(article, result, !tab?.readOnly)
}

function bindSecondPreview() {
  secondPreviewFrame.value?.contentDocument?.addEventListener(
    'pointerdown',
    dismissMenuOnOutsidePress,
    true,
  )
  updatePreviewTheme()
  updateSecondPreview()
}

function updatePreviewTheme() {
  for (const frame of [previewFrame.value, secondPreviewFrame.value]) {
    const root = frame?.contentDocument?.documentElement
    if (!root) continue
    if (themePreference.value === 'system') delete root.dataset.theme
    else root.dataset.theme = themePreference.value
  }
}

function selectOutline(heading: OutlineHeading) {
  const id = activeTab.value
  if (
    !id ||
    id !== sidebarTab.value ||
    previewResult?.documentId !== id ||
    previewResult.revision !== editorRegistry.get(id)?.revision
  )
    return
  previewScroll.revealHeading(heading.blockId, heading.line)
}

function updateCentralSize() {
  centralWidth.value = central.value?.clientWidth ?? 0
  const leading = stackGroupsRef.value?.find((group) =>
    group.classList.contains('stack-rail-start'),
  )
  if (stackedTabs.value && leading) leading.scrollLeft = leading.scrollWidth
}

function setNavWidth(event: PointerEvent) {
  if (!shell.value) return
  const bounds = shell.value.getBoundingClientRect()
  navWidth.value = Math.min(360, Math.max(180, event.clientX - bounds.left))
}

function startNavResize(event: PointerEvent) {
  if (isNarrow.value) return
  dragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function stopResize() {
  dragging.value = false
}

function setPreviewRatio(event: PointerEvent) {
  const element = central.value
  if (!element || splitWidth.value <= 0) return
  const bounds = element.getBoundingClientRect()
  const spine = stackedTabs.value ? stackSpineWidth : 0
  const offset = event.clientX - bounds.left - spine
  previewRatio.value =
    (Math.min(separatorMax.value, Math.max(320, offset)) / splitWidth.value) * 100
}

function startSplitResize(event: PointerEvent) {
  if (effectiveMode.value !== 'split' || layoutMode.value !== 'split') return
  dragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value) return
  const target = event.target as HTMLElement | null
  if (target?.dataset.resize === 'nav') setNavWidth(event)
  if (target?.dataset.resize === 'split') setPreviewRatio(event)
}

function onKeyResize(event: KeyboardEvent) {
  if (!central.value || effectiveMode.value !== 'split' || layoutMode.value !== 'split') return
  const delta = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0
  if (!delta) return
  const nextPixels = Math.min(separatorMax.value, Math.max(320, previewPixels.value + delta))
  if (splitWidth.value > 0) previewRatio.value = (nextPixels / splitWidth.value) * 100
  event.preventDefault()
}

function toggleNav() {
  navVisible.value = !navVisible.value
}

function chooseMode(mode: LayoutMode) {
  layoutMode.value = mode
  if (mode !== 'split') narrowPane.value = mode
}

function chooseCompactPane(pane: 'preview' | 'source') {
  if (layoutMode.value === 'split') narrowPane.value = pane
  else chooseMode(pane)
}

function setThemePreference(theme: ThemePreference) {
  themePreference.value = theme
  settingsStore.setTheme(theme)
}

function toggleTheme(event?: MouseEvent) {
  stackTransition?.skipTransition()
  const theme = darkTheme.value ? 'light' : 'dark'
  const bounds = (event?.currentTarget as HTMLElement | null)?.getBoundingClientRect()
  if (
    !bounds ||
    !document.startViewTransition ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    setThemePreference(theme)
    return
  }
  themeTransition?.skipTransition()
  const originX = bounds.left + bounds.width / 2
  const originY = bounds.top + bounds.height / 2
  const radius = Math.hypot(
    Math.max(originX, window.innerWidth - originX),
    Math.max(originY, window.innerHeight - originY),
  )
  const root = document.documentElement
  root.classList.add('theme-reveal')
  const transition = document.startViewTransition(async () => {
    setThemePreference(theme)
    await nextTick()
  })
  themeTransition = transition
  void transition.ready
    .then(() => {
      root.animate(
        {
          clipPath: [
            `circle(0px at ${originX}px ${originY}px)`,
            `circle(${radius}px at ${originX}px ${originY}px)`,
          ],
        },
        {
          duration: 440,
          easing: 'cubic-bezier(.24,.7,.2,1)',
          fill: 'both',
          pseudoElement: '::view-transition-new(root)',
        },
      )
    })
    .catch(() => {})
  const clear = () => {
    if (themeTransition !== transition) return
    themeTransition = undefined
    root.classList.remove('theme-reveal')
  }
  void transition.finished.then(clear, clear)
}

function updateSystemTheme() {
  systemDark.value = systemThemeQuery.matches
}

function captureWindowState() {
  const current = persisted.session.window
  const bounds = normalizeWindowBounds(
    {
      x: Number.isFinite(window.screenX) ? window.screenX : current.x,
      y: Number.isFinite(window.screenY) ? window.screenY : current.y,
      width: window.outerWidth || window.innerWidth || current.width,
      height: window.outerHeight || window.innerHeight || current.height,
      maximized: current.maximized,
    },
    [
      {
        x: Number((window.screen as { availLeft?: number }).availLeft ?? 0),
        y: Number((window.screen as { availTop?: number }).availTop ?? 0),
        width: window.screen.availWidth,
        height: window.screen.availHeight,
      },
    ],
  )
  settingsStore.updateSession({ window: bounds })
}

function flushWindowState() {
  captureWindowState()
  settingsStore.flush()
}

function menuCommands(menu: CommandMenu) {
  return commands.filter((command) => command.menu === menu)
}

function commandEnabled(command: CommandDefinition) {
  if (command.id === 'file.export' && exportBusy.value) return false
  return commandIsEnabled(command, hasDocument.value)
}

function showSourcePane() {
  if (layoutMode.value === 'preview') layoutMode.value = 'source'
  narrowPane.value = 'source'
}

function dispatchCommand(id: CommandId, event?: MouseEvent) {
  const command = commands.find((item) => item.id === id)
  if (!command || !commandEnabled(command)) return
  const secondaryId = secondDocument.value?.id
  const target =
    effectiveMode.value === 'source' && secondaryId && focusedSource.value === secondaryId
      ? secondaryId
      : (activeTab.value ?? undefined)
  openMenu.value = null
  lastCommand.value = command.label
  switch (id) {
    case 'file.open':
      void chooseAndOpenDocuments()
      break
    case 'file.openFolder':
      void chooseWorkspaceFolder()
      break
    case 'file.save':
      if (target) void saveDocument(target)
      break
    case 'file.saveAll':
      void saveAllDocuments()
      break
    case 'file.saveAs':
      if (target) void saveDocumentAs(target)
      break
    case 'file.export':
      if (target && fileIpc) void exportCurrentDocument(target)
      else lastCommand.value = '请在桌面应用中导出 PDF'
      break
    case 'view.navigation':
      toggleNav()
      break
    case 'view.split':
      chooseMode('split')
      break
    case 'view.preview':
      chooseMode('preview')
      break
    case 'view.source':
      chooseMode('source')
      break
    case 'view.outline':
      activeNav.value = 'outline'
      break
    case 'view.scrollSync':
      scrollSync.value = !scrollSync.value
      lastCommand.value = scrollSync.value ? '开启滚动同步' : '关闭滚动同步'
      break
    case 'view.theme':
      toggleTheme(event)
      break
    case 'edit.undo':
      editorRegistry.undo(target)
      break
    case 'edit.redo':
      editorRegistry.redo(target)
      break
    case 'edit.find':
    case 'edit.replace':
      showSourcePane()
      void nextTick(() => editorRegistry.showSearch(id === 'edit.replace', target))
      break
    case 'format.heading':
    case 'format.bold':
    case 'format.italic':
    case 'format.strikethrough':
    case 'format.list':
    case 'format.quote':
    case 'format.code':
    case 'format.link':
    case 'format.image':
    case 'format.table':
      showSourcePane()
      void nextTick(() => editorRegistry.format(id, target))
      break
    case 'file.new': {
      const number = nextUntitled++
      const id = `untitled-${number}`
      tabs.value.push({ id, label: `未命名 ${number}`, modified: true })
      editorRegistry.register(id, '')
      activeTab.value = id
      break
    }
    default:
      break
  }
}

watch(
  [navWidth, previewRatio, navVisible, layoutMode, narrowPane, scrollSync],
  () =>
    settingsStore.updateLayout({
      navWidth: navWidth.value,
      previewRatio: previewRatio.value,
      navVisible: navVisible.value,
      mode: layoutMode.value,
      narrowPane: narrowPane.value,
      scrollSync: scrollSync.value,
    }),
  { flush: 'post' },
)
watch(
  activeTab,
  (id) => {
    focusedSource.value = undefined
    const cached = stackedTabs.value ? cachedPreview(id ?? undefined) : undefined
    outline.value = cached?.headings ?? []
    outlineReady.value = Boolean(cached)
    previewResult = cached
    if (!id) previewScroll.detach()
    updatePreview()
    previewScroll.attachSource()
    currentStats.value = undefined
    statsPending.value = false
    cursorPosition.value = id ? editorRegistry.cursorPosition(id) : { line: 1, column: 1 }
    if (id) scheduleStats(id)
    else statsScheduler.cancel()
    if (!cached) scheduleActiveRender()
  },
  { flush: 'post' },
)
watch(
  () => secondDocument.value?.id,
  (id) => {
    secondPreviewResult = cachedPreview(id)
    updateSecondPreview()
    if (id && !secondPreviewResult) scheduleDocumentRender(id)
  },
  { flush: 'post' },
)
watch(
  () => stackPeeks.value.map(({ tab }) => tab.id).join('\n'),
  () => {
    for (const { tab } of stackPeeks.value) {
      if (!cachedPreview(tab.id)) scheduleDocumentRender(tab.id)
    }
  },
  { flush: 'post' },
)
watch(themePreference, updatePreviewTheme)
if (isTauri()) {
  watch(
    themePreference,
    async (theme) => {
      try {
        await getCurrentWindow().setTheme(theme === 'system' ? null : theme)
      } catch (error) {
        console.warn('无法同步原生窗口主题', error)
      }
    },
    { immediate: true },
  )
}
watch(
  [scrollSync, effectiveMode],
  () => previewScroll.configure(scrollSync.value, effectiveMode.value === 'split'),
  { immediate: true },
)
watch(recentFiles, () => settingsStore.setRecent(recentFiles.value), { deep: true, flush: 'post' })
watch(favoriteFiles, () => settingsStore.setFavorites(favoriteFiles.value), {
  deep: true,
  flush: 'post',
})
watch([activeTab, stackAnimating], ([id, moving]) => {
  if (!moving) sidebarTab.value = id
})
watch([sidebarTab, () => sidebarDocument.value?.token], async ([, token], _, onCleanup) => {
  workspaceFolder.value = undefined
  documentFolderMessage.value = ''
  if (!fileIpc || !token) {
    documentFolder.value = undefined
    documentFolderActivePath.value = undefined
    return
  }
  let current = true
  onCleanup(() => (current = false))
  documentFolderMessage.value = '正在读取文档所在文件夹…'
  try {
    const folder = await fileIpc.openDocumentFolder(token)
    if (current) {
      documentFolder.value = folder
      documentFolderActivePath.value = sidebarDocument.value?.label
    }
  } catch (error) {
    if (current) {
      documentFolder.value = undefined
      documentFolderActivePath.value = undefined
      documentFolderMessage.value = `无法读取文档所在文件夹：${describeOpenError(error)}`
    }
  }
})

function closeTab(tabId: string) {
  if (saveStates.value[tabId] === 'saving') {
    lastCommand.value = '正在保存，请稍后关闭'
    return
  }
  if (editorRegistry.isDirty(tabId)) {
    closeError.value = ''
    closeRequest.value = { kind: 'tab', ids: [tabId] }
    return
  }
  removeTab(tabId)
}

function removeTab(tabId: string) {
  const position = tabs.value.findIndex((tab) => tab.id === tabId)
  if (position < 0) return
  openMenu.value = null
  lastCommand.value = '关闭标签'
  const [closing] = tabs.value.splice(position, 1)
  pagePreviews.value.delete(tabId)
  if (closing?.token) void fileIpc?.unwatchDocument(closing.token).catch(() => {})
  delete conflicts.value[tabId]
  delete saveErrors.value[tabId]
  saveCoordinator.resume(tabId)
  delete saveStates.value[tabId]
  if (activeTab.value === tabId) {
    activeTab.value = tabs.value[position]?.id ?? tabs.value[position - 1]?.id ?? null
  }
  if (!activeTab.value) stackedTabs.value = false
  else if (stackedTabs.value) focusDocumentTab(activeTab.value)
  void nextTick(() => {
    if (!tabs.value.some((tab) => tab.id === tabId)) editorRegistry.release(tabId)
  })
}

async function confirmClose(save: boolean) {
  const request = closeRequest.value
  if (!request || closeBusy.value) return
  closeError.value = ''
  closeBusy.value = true
  try {
    if (save) {
      for (const id of request.ids) {
        if (!editorRegistry.isDirty(id)) continue
        if (conflicts.value[id] || tabs.value.find((tab) => tab.id === id)?.readOnly)
          await saveDocumentAs(id)
        else await saveDocument(id)
        if (editorRegistry.isDirty(id)) {
          closeError.value = saveErrors.value[id] ?? '文档尚未保存，窗口保持打开'
          return
        }
      }
    }
    closeRequest.value = undefined
    if (request.kind === 'tab') removeTab(request.ids[0]!)
    else {
      flushWindowState()
      await getCurrentWindow().destroy()
    }
  } catch {
    lastCommand.value = '无法关闭应用'
  } finally {
    closeBusy.value = false
  }
}

function focusDocumentTab(id: string) {
  void nextTick(() => {
    const prefix = stackedTabs.value ? 'stack-tab' : 'document-tab'
    document.getElementById(`${prefix}-${id}`)?.focus()
  })
}

function selectStackTab(id: string) {
  changeStack(id)
}

function moveDocumentTab(event: KeyboardEvent, index: number) {
  const count = tabs.value.length
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? count - 1
        : event.key === 'ArrowRight' || (stackedTabs.value && event.key === 'ArrowDown')
          ? (index + 1) % count
          : event.key === 'ArrowLeft' || (stackedTabs.value && event.key === 'ArrowUp')
            ? (index - 1 + count) % count
            : -1
  const tab = tabs.value[next]
  if (!tab) return
  event.preventDefault()
  if (stackedTabs.value) selectStackTab(tab.id)
  else {
    activeTab.value = tab.id
    focusDocumentTab(tab.id)
  }
}

async function chooseAndOpenDocuments() {
  if (!fileIpc) {
    lastCommand.value = '原生文件对话框仅在桌面应用中可用'
    return
  }
  try {
    const documents = await fileIpc.chooseAndOpenDocuments()
    for (const document of documents) openAuthorizedDocument(document)
    if (documents.length) lastCommand.value = `已打开 ${documents.length} 个文件`
  } catch (error) {
    lastCommand.value = describeOpenError(error)
  }
}

async function openPendingDocuments() {
  if (!fileIpc) return
  incomingDocumentsQueued = true
  if (readingIncomingDocuments) return
  readingIncomingDocuments = true
  while (incomingDocumentsQueued) {
    incomingDocumentsQueued = false
    try {
      const { documents, errors } = await fileIpc.openPendingDocuments()
      for (const document of documents) openAuthorizedDocument(document)
      if (errors.length) {
        lastCommand.value = `无法打开文档：${describeOpenError(errors[0])}`
      } else if (documents.length === 1 && documents[0]) {
        lastCommand.value = `已打开 ${documents[0].name}`
      } else if (documents.length) {
        lastCommand.value = `已打开 ${documents.length} 个文件`
      }
    } catch (error) {
      lastCommand.value = `无法打开文档：${describeOpenError(error)}`
    } finally {
      openingLaunchDocuments.value = false
    }
  }
  readingIncomingDocuments = false
}

async function chooseWorkspaceFolder() {
  if (!fileIpc) {
    lastCommand.value = '请在桌面应用中打开文件夹'
    return
  }
  if (choosingFolder) return
  choosingFolder = true
  lastCommand.value = ''
  try {
    const folder = await fileIpc.chooseAndOpenFolder()
    if (!folder) return
    workspaceFolder.value = folder
    navVisible.value = true
    activeNav.value = 'files'
    lastCommand.value = `已打开文件夹：${folder.name}`
  } catch (error) {
    reportWorkspaceError(error)
  } finally {
    choosingFolder = false
  }
}

function reportWorkspaceError(error: unknown) {
  lastCommand.value = `无法读取文件夹：${describeOpenError(error)}`
}

async function loadWorkspaceEntries(relativePath: string) {
  const folder = sidebarFolder.value
  return fileIpc && folder ? fileIpc.listFolder(folder.token, relativePath) : []
}

async function openWorkspaceDocument(relativePath: string) {
  const folder = sidebarFolder.value
  if (!fileIpc || !folder) return
  try {
    const document = await fileIpc.openFolderDocument(folder.token, relativePath)
    if (sidebarFolder.value?.token !== folder.token) return
    openAuthorizedDocument(document)
    workspaceFolder.value = undefined
    lastCommand.value = `已打开 ${document.name}`
  } catch (error) {
    lastCommand.value = describeOpenError(error)
  }
}

async function exportCurrentDocument(id: string) {
  const tab = tabs.value.find((item) => item.id === id)
  if (!fileIpc || !tab || exportBusy.value) return
  const source = editorRegistry.getText(tab.id)
  const name = tab.label.replace(/\.(?:md|markdown)$/i, '')
  exportBusy.value = true
  lastCommand.value = '准备导出 PDF…'
  try {
    const html = await createDocumentExport(name, source, (code) =>
      mermaidPreview.render(code, () => true),
    )
    const output = await fileIpc.exportDocument(name, html)
    lastCommand.value = output ? `已导出 ${output}` : '已取消导出'
  } catch (error) {
    const detail = (error as { message?: string })?.message
    lastCommand.value = detail ? `导出失败：${detail}` : '导出失败，请重试'
  } finally {
    exportBusy.value = false
  }
}

function openAuthorizedDocument(document: OpenDocument) {
  const id = `file-${document.identity.volume}-${document.identity.index}`
  const displayPath = fileDisplayPath(document.displayPath)
  knownFileTokens.set(displayPath.toLowerCase(), document.token)
  rememberRecentFile(displayPath)
  const existing = tabs.value.find(
    (tab) =>
      tab.id === id ||
      (tab.identity?.volume === document.identity.volume &&
        tab.identity.index === document.identity.index) ||
      samePath(displayPath, tab.displayPath),
  )
  if (existing) {
    const hadConflict = editorRegistry.isDirty(existing.id)
    const changedOnDisk =
      existing.diskVersion && diskVersionChanged(existing.diskVersion, document.diskVersion)
    const identityReplaced =
      existing.identity?.volume !== document.identity.volume ||
      existing.identity.index !== document.identity.index
    if (existing.token && existing.token !== document.token)
      void fileIpc?.unwatchDocument(existing.token)
    existing.token = document.token
    existing.label = document.name
    existing.displayPath = displayPath
    if (hadConflict) {
      if (changedOnDisk) void beginConflict(existing.id, identityReplaced ? 'replaced' : 'modified')
    } else {
      editorRegistry.reload(existing.id, document.text)
      existing.metadata = document.metadata
      existing.readOnly = document.readOnly
      existing.diskVersion = document.diskVersion
      existing.identity = document.identity
      existing.modified = false
      saveCoordinator.resume(existing.id)
      saveStates.value = { ...saveStates.value, [existing.id]: 'saved' }
    }
    watchAuthorizedDocument(document.token)
    activeTab.value = existing.id
    return
  }
  tabs.value.push({
    id,
    label: document.name,
    modified: false,
    token: document.token,
    displayPath,
    identity: document.identity,
    metadata: document.metadata,
    readOnly: document.readOnly,
    diskVersion: document.diskVersion,
  })
  editorRegistry.register(id, document.text, document.text, document.readOnly)
  activeTab.value = id
  watchAuthorizedDocument(document.token)
}

function describeOpenError(error: unknown) {
  const payload = error as { code?: string; message?: string }
  if (payload?.code === 'UNSUPPORTED_ENCODING') {
    return '文件不是有效 UTF-8，已拒绝打开为可编辑文档'
  }
  if (payload?.code === 'PERMISSION_DENIED') return '没有权限读取此文件'
  if (payload?.code === 'NOT_FOUND') return '文件已不存在或被移动'
  return payload?.message ?? '打开文件失败'
}

function openFile(file: FileEntry) {
  const existing = tabs.value.find((tab) => tab.id === file.id)
  if (!existing) tabs.value.push({ id: file.id, label: file.label, modified: false })
  if (!editorRegistry.has(file.id)) {
    const text = editorTexts[file.id] ?? ''
    editorRegistry.register(file.id, text)
  }
  activeTab.value = file.id
  rememberRecentFile(file.path)
}

function samePath(path: string, other?: string) {
  return path.toLowerCase() === other?.toLowerCase()
}

function tabFilePath(tab: DocumentTab) {
  return tab.displayPath ?? fileEntries.find((file) => file.id === tab.id)?.path
}

function rememberRecentFile(path: string) {
  if (recentFiles.value[0] === path) return
  recentFiles.value = [
    path,
    ...recentFiles.value.filter((recent) => !samePath(recent, path)),
  ].slice(0, 50)
}

function removeFavorite(path: string) {
  favoriteFiles.value = favoriteFiles.value.filter((favorite) => !samePath(favorite, path))
  lastCommand.value = '已取消收藏'
}

function toggleFavorite() {
  const path = activeFilePath.value
  if (!path) return
  if (isFavorite.value) removeFavorite(path)
  else {
    favoriteFiles.value = [path, ...favoriteFiles.value].slice(0, 50)
    lastCommand.value = '已添加到收藏'
  }
}

async function openFileRecord(path: string) {
  const tab = tabs.value.find((item) => samePath(path, tabFilePath(item)))
  if (tab) {
    activeTab.value = tab.id
    rememberRecentFile(path)
    lastCommand.value = `已打开 ${tab.label}`
    return
  }
  const sample = fileEntries.find((file) => samePath(path, file.path))
  if (sample) {
    openFile(sample)
    lastCommand.value = `已打开 ${sample.label}`
    return
  }
  const key = path.toLowerCase()
  const token = knownFileTokens.get(key)
  if (!fileIpc) {
    lastCommand.value = '本地文件请在桌面应用中打开'
    return
  }
  try {
    const document = token
      ? await fileIpc.openDocument(token).catch((error: unknown) => {
          if ((error as { code?: string })?.code !== 'INVALID_TOKEN') throw error
          knownFileTokens.delete(key)
          return fileIpc.reopenRememberedDocument(path)
        })
      : await fileIpc.reopenRememberedDocument(path)
    openAuthorizedDocument(document)
    lastCommand.value = `已打开 ${document.name}`
  } catch (error) {
    if ((error as { code?: string })?.code === 'INVALID_TOKEN') {
      lastCommand.value = ''
      historyAccessPath.value = path
    } else {
      lastCommand.value = `${describeOpenError(error)}；可通过「打开文件」重新选择`
    }
  }
}

function reselectHistoryDocument() {
  historyAccessDialogOpen.value = false
  void chooseAndOpenDocuments()
}

function toggleFolder(folder: string) {
  if (collapsedFolders.value.has(folder)) collapsedFolders.value.delete(folder)
  else collapsedFolders.value.add(folder)
}

function onNavTabKeydown(event: KeyboardEvent, tabIndex: number) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? navTabs.length - 1
        : (tabIndex + (event.key === 'ArrowRight' ? 1 : -1) + navTabs.length) % navTabs.length
  activeNav.value = navTabs[next]!.id
  nextTick(() => document.getElementById(`nav-tab-${activeNav.value}`)?.focus())
  event.preventDefault()
}

function shortcutForEvent(event: KeyboardEvent) {
  const modifier = event.ctrlKey || event.metaKey
  if (event.key === 'F8') return 'F8'
  if (event.key === 'F11') return 'F11'
  if (!modifier) return ''
  const key = event.key.toUpperCase()
  if (event.altKey && key === 'O') return 'Ctrl+Alt+O'
  if (event.shiftKey) return `Ctrl+Shift+${key}`
  return `Ctrl+${key}`
}

function dismissMenuOnOutsidePress(event: PointerEvent) {
  if (!openMenu.value) return
  const target = event.target as Element | null
  if (!target?.closest?.('.command-menu') || !commandBar.value?.contains(target)) {
    openMenu.value = null
  }
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.defaultPrevented ||
    closeDialogOpen.value ||
    historyAccessDialogOpen.value
  )
    return
  if (openMenu.value && event.key === 'Escape') {
    commandBar.value?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()
    openMenu.value = null
    event.preventDefault()
    return
  }
  const shortcut = shortcutForEvent(event)
  const command = commands.find((item) => item.shortcut === shortcut)
  if (!command) return
  if (command.id === 'edit.undo' || command.id === 'edit.redo') {
    const target = event.target as Element | null
    if (target?.closest('input, textarea')) return
  }
  event.preventDefault()
  dispatchCommand(command.id)
}

let resizeObserver: ResizeObserver | undefined
let resizeFrame: number | undefined
let stopDocumentChanged: UnlistenFn | undefined
let stopIncomingDocuments: UnlistenFn | undefined
let stopDocumentDragPreview: UnlistenFn | undefined
let stopDocumentDragPosition: UnlistenFn | undefined
let stopCloseRequested: UnlistenFn | undefined
function handleDocumentChanged(token: string) {
  const tab = tabs.value.find((item) => item.token === token)
  if (!tab?.token) return
  if (saveStates.value[tab.id] === 'saving') {
    window.setTimeout(() => handleDocumentChanged(token), 250)
    return
  }
  void fileIpc!
    .readLatestDocument(tab.token)
    .then(async (document) => {
      if (!tab.diskVersion || !diskVersionChanged(tab.diskVersion, document.diskVersion)) return
      const revision = editorRegistry.get(tab.id)?.revision
      if (
        !editorRegistry.isDirty(tab.id) &&
        !['saving', 'conflict'].includes(saveStates.value[tab.id] ?? 'idle')
      ) {
        const adopted = await fileIpc!.adoptDocumentVersion(tab.token!, document.diskVersion)
        if (
          revision !== editorRegistry.get(tab.id)?.revision ||
          editorRegistry.isDirty(tab.id) ||
          ['saving', 'conflict'].includes(saveStates.value[tab.id] ?? 'idle')
        ) {
          await beginConflict(tab.id)
          return
        }
        editorRegistry.reload(tab.id, adopted.text)
        tab.metadata = adopted.metadata
        tab.diskVersion = adopted.diskVersion
        tab.identity = adopted.identity
        tab.readOnly = adopted.readOnly
        lastCommand.value = '文件已在外部更新，已安全重新加载'
      } else {
        await beginConflict(tab.id)
      }
    })
    .catch(
      (error) =>
        void beginConflict(
          tab.id,
          (error as { code?: string })?.code === 'NOT_FOUND' ? 'missing' : 'unavailable',
        ),
    )
}

async function verifyOpenDocuments() {
  if (!fileIpc) return
  await Promise.all(
    tabs.value
      .filter((tab) => tab.token)
      .map(async (tab) => {
        if (!tab.token || !tab.diskVersion) return
        if (saveStates.value[tab.id] === 'saving') return
        try {
          const disk = await fileIpc.readLatestDocument(tab.token)
          if (!diskVersionChanged(tab.diskVersion, disk.diskVersion)) return
          const revision = editorRegistry.get(tab.id)?.revision
          if (
            !editorRegistry.isDirty(tab.id) &&
            !['saving', 'conflict'].includes(saveStates.value[tab.id] ?? 'idle')
          ) {
            const adopted = await fileIpc.adoptDocumentVersion(tab.token, disk.diskVersion)
            if (
              revision !== editorRegistry.get(tab.id)?.revision ||
              editorRegistry.isDirty(tab.id) ||
              ['saving', 'conflict'].includes(saveStates.value[tab.id] ?? 'idle')
            ) {
              await beginConflict(tab.id)
              return
            }
            editorRegistry.reload(tab.id, adopted.text)
            tab.metadata = adopted.metadata
            tab.diskVersion = adopted.diskVersion
            tab.identity = adopted.identity
            tab.readOnly = adopted.readOnly
            lastCommand.value = '文件已在外部更新，已安全重新加载'
          } else {
            await beginConflict(tab.id)
          }
        } catch (error) {
          await beginConflict(
            tab.id,
            (error as { code?: string })?.code === 'NOT_FOUND' ? 'missing' : 'unavailable',
          )
        }
      }),
  )
}
onMounted(() => {
  updateViewport()
  systemThemeQuery.addEventListener('change', updateSystemTheme)
  window.addEventListener('resize', updateViewport)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('pagehide', flushWindowState)
  window.addEventListener('beforeunload', flushWindowState)
  window.addEventListener('focus', verifyOpenDocuments)
  resizeObserver = new ResizeObserver(() => {
    if (resizeFrame !== undefined) return
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = undefined
      updateCentralSize()
    })
  })
  if (central.value) resizeObserver.observe(central.value)
  updateCentralSize()
  scheduleActiveRender()
  if (activeTab.value) scheduleStats(activeTab.value)
  if (fileIpc) {
    void listen<string>('document-changed', (event) => handleDocumentChanged(event.payload))
      .then((unlisten) => {
        stopDocumentChanged = unlisten
      })
      .catch(() => {})
    void listen<(typeof documentDragPreview)['value']>(
      'document-drag-preview',
      ({ payload }) => {
        documentDragPreview.value = payload
        documentDragPoint.value = null
      },
      { target: { kind: 'Webview', label: 'main' } },
    )
      .then((unlisten) => {
        stopDocumentDragPreview = unlisten
      })
      .catch(() => {})
    void listen<NonNullable<(typeof documentDragPoint)['value']>>(
      'document-drag-position',
      ({ payload }) => {
        if (!documentDragPreview.value) return
        const scale = window.devicePixelRatio
        documentDragPoint.value = { x: payload.x / scale, y: payload.y / scale }
      },
      { target: { kind: 'Webview', label: 'main' } },
    )
      .then((unlisten) => {
        stopDocumentDragPosition = unlisten
      })
      .catch(() => {})
    void listen('incoming-documents', openPendingDocuments, {
      target: { kind: 'Webview', label: 'main' },
    })
      .then((unlisten) => {
        stopIncomingDocuments = unlisten
      })
      .catch(() => {})
      .then(openPendingDocuments)
  }
  if (isTauri()) {
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (closeBusy.value || tabs.value.some((tab) => saveStates.value[tab.id] === 'saving')) {
          event.preventDefault()
          lastCommand.value = '正在保存，请稍后关闭'
          return
        }
        const ids = tabs.value.filter((tab) => editorRegistry.isDirty(tab.id)).map((tab) => tab.id)
        if (ids.length) {
          event.preventDefault()
          closeError.value = ''
          closeRequest.value = { kind: 'window', ids }
        } else flushWindowState()
      })
      .then((unlisten) => (stopCloseRequested = unlisten))
      .catch(() => {
        lastCommand.value = '无法监听窗口关闭事件，请在退出前手动保存'
      })
  }
})
onBeforeUnmount(() => {
  ++stackSwitchSequence
  pendingStackChange = undefined
  stackTransition?.skipTransition()
  systemThemeQuery.removeEventListener('change', updateSystemTheme)
  window.removeEventListener('resize', updateViewport)
  window.removeEventListener('focus', verifyOpenDocuments)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('pagehide', flushWindowState)
  window.removeEventListener('beforeunload', flushWindowState)
  flushWindowState()
  settingsStore.flush()
  stopEditorSubscription()
  stopCursorSubscription()
  stopStatsSubscription()
  stopRenderSubscription()
  renderScheduler.dispose()
  statsScheduler.dispose()
  saveCoordinator.dispose()
  previewScroll.dispose()
  mermaidPreview.dispose()
  editorRegistry.destroy()
  editorRegistry.destroySecondary()
  resizeObserver?.disconnect()
  if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame)
  stopDocumentChanged?.()
  stopIncomingDocuments?.()
  stopDocumentDragPreview?.()
  stopDocumentDragPosition?.()
  stopCloseRequested?.()
})
</script>

<template>
  <main
    ref="shell"
    class="app-shell"
    :class="{
      'nav-collapsed': navCollapsed,
      'is-dragging': dragging,
      'is-stacked': stackedTabs,
    }"
    :style="shellStyle"
    aria-label="PaperLei"
    @pointerdown.capture="dismissMenuOnOutsidePress"
  >
    <header class="app-toolbar">
      <nav ref="commandBar" class="command-bar" aria-label="应用菜单">
        <div v-for="menu in commandMenus" :key="menu.id" class="command-menu">
          <button
            type="button"
            :aria-expanded="openMenu === menu.id"
            aria-haspopup="menu"
            @click="openMenu = openMenu === menu.id ? null : menu.id"
          >
            {{ menu.label }}
          </button>
          <div
            v-if="openMenu === menu.id"
            class="command-menu-panel"
            role="menu"
            :aria-label="menu.label"
          >
            <button
              v-for="command in menuCommands(menu.id)"
              :key="command.id"
              type="button"
              :role="command.id === 'view.scrollSync' ? 'menuitemcheckbox' : 'menuitem'"
              :aria-checked="command.id === 'view.scrollSync' ? scrollSync : undefined"
              :disabled="!commandEnabled(command)"
              @click="dispatchCommand(command.id)"
            >
              <span>{{ command.label }}</span>
              <UiIcon v-if="command.id === 'view.scrollSync' && scrollSync" name="check" />
              <kbd v-if="command.shortcut">{{ command.shortcut }}</kbd>
            </button>
          </div>
        </div>
      </nav>
      <div class="toolbar-actions">
        <div class="layout-switcher" role="group" aria-label="文档布局">
          <UiTooltip v-for="layout in layouts" :key="layout.mode" :text="layout.label">
            <UiButton
              :aria-label="layout.label"
              :aria-pressed="layoutMode === layout.mode"
              @click="dispatchCommand(layout.command)"
            >
              <UiIcon :name="layout.mode" />
            </UiButton>
          </UiTooltip>
        </div>
        <UiTooltip :text="navCollapsed ? '显示导航栏' : '隐藏导航栏'">
          <UiButton
            aria-label="切换导航栏"
            aria-controls="workbench-navigation"
            :aria-expanded="!navCollapsed"
            @click="dispatchCommand('view.navigation')"
            ><UiIcon name="navigation"
          /></UiButton>
        </UiTooltip>
        <UiTooltip text="保存">
          <UiButton
            aria-label="保存"
            :disabled="
              !commandEnabled(commands.find((command) => command.id === 'file.save')!) ||
              activeDocument?.readOnly
            "
            @click="dispatchCommand('file.save')"
            ><UiIcon name="save"
          /></UiButton>
        </UiTooltip>
        <UiTooltip text="导出 PDF">
          <UiButton
            aria-label="导出 PDF"
            :disabled="!commandEnabled(commands.find((command) => command.id === 'file.export')!)"
            @click="dispatchCommand('file.export')"
            ><UiIcon name="export"
          /></UiButton>
        </UiTooltip>
        <UiButton
          class="theme-toggle"
          :class="{ 'is-dark': darkTheme }"
          :aria-label="themeAction"
          @click="dispatchCommand('view.theme', $event)"
        >
          <UiIcon class="theme-moon" name="moon" />
          <UiIcon class="theme-sun" name="sun" />
        </UiButton>
      </div>
    </header>

    <aside id="workbench-navigation" class="app-nav" aria-label="工作区导航">
      <div class="nav-tabs" role="tablist" aria-label="导航页签">
        <button
          v-for="(tab, tabIndex) in navTabs"
          :id="`nav-tab-${tab.id}`"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-controls="`nav-panel-${tab.id}`"
          :tabindex="activeNav === tab.id ? 0 : -1"
          :aria-selected="activeNav === tab.id"
          :class="{ selected: activeNav === tab.id }"
          @click="activeNav = tab.id"
          @keydown="onNavTabKeydown($event, tabIndex)"
        >
          {{ tab.label }}
        </button>
      </div>
      <section
        v-show="activeNav === 'files'"
        id="nav-panel-files"
        class="nav-content"
        role="tabpanel"
        aria-labelledby="nav-tab-files"
      >
        <WorkspaceTree
          v-if="sidebarFolder"
          :key="sidebarFolder.token"
          :folder="sidebarFolder"
          :document-folder="!workspaceFolder"
          :active-path="workspaceFolder ? undefined : documentFolderActivePath"
          :load-entries="loadWorkspaceEntries"
          @open="openWorkspaceDocument"
          @error="reportWorkspaceError"
        />
        <div v-else-if="sampleFolder" class="file-folder">
          <button
            class="folder-entry"
            type="button"
            :aria-expanded="!collapsedFolders.has(sampleFolder)"
            @click="toggleFolder(sampleFolder)"
          >
            <UiIcon name="folder" /><span>{{ sampleFolder }}</span
            ><UiIcon name="chevron" />
          </button>
          <div v-show="!collapsedFolders.has(sampleFolder)">
            <button
              v-for="file in fileFolders.get(sampleFolder)"
              :key="file.id"
              class="file-entry"
              :class="{ selected: sidebarTab === file.id }"
              type="button"
              :aria-label="`${file.label} ${file.path}`"
              :title="file.path"
              @click="openFile(file)"
            >
              <UiIcon name="file" />
              <span class="file-entry-text">{{ file.label }}</span>
            </button>
          </div>
        </div>
        <p v-else class="nav-empty">
          {{ documentFolderMessage || '打开或保存文档后显示所在文件夹' }}
        </p>
        <div class="nav-section-title secondary"><UiIcon name="history" />最近打开</div>
        <p v-if="!recentFiles.length" class="nav-empty">暂无最近打开的文档</p>
        <button
          v-for="path in recentFiles"
          :key="path"
          class="nav-record"
          type="button"
          :title="path"
          @click="openFileRecord(path)"
        >
          <UiIcon name="file" /><span>{{ fileNameFromPath(path) }}</span>
        </button>
        <div class="nav-section-title secondary"><UiIcon name="star" />收藏</div>
        <p v-if="!favoriteFiles.length" class="nav-empty">点击文档路径右侧的星标添加收藏</p>
        <div v-for="path in favoriteFiles" :key="path" class="favorite-record">
          <button class="nav-record" type="button" :title="path" @click="openFileRecord(path)">
            <UiIcon name="file" /><span>{{ fileNameFromPath(path) }}</span>
          </button>
          <button
            class="document-action favorite-remove"
            type="button"
            :aria-label="`取消收藏 ${path}`"
            title="取消收藏"
            @click="removeFavorite(path)"
          >
            <UiIcon name="starFilled" />
          </button>
        </div>
      </section>
      <section
        v-show="activeNav === 'outline'"
        id="nav-panel-outline"
        class="nav-content"
        role="tabpanel"
        aria-labelledby="nav-tab-outline"
      >
        <p v-if="!sidebarTab" class="nav-empty">打开文档后显示大纲</p>
        <p v-else-if="!displayedOutline.ready" class="nav-empty">正在生成大纲…</p>
        <p v-else-if="!displayedOutline.headings.length" class="nav-empty">这篇文档还没有标题</p>
        <ol v-else class="outline-list" aria-label="文档标题">
          <li v-for="heading in displayedOutline.headings" :key="heading.blockId">
            <button
              class="outline-entry"
              type="button"
              :title="heading.text"
              :style="{ '--outline-depth': heading.level - outlineBaseLevel }"
              @click="selectOutline(heading)"
            >
              {{ heading.text }}
            </button>
          </li>
        </ol>
      </section>
      <div
        class="nav-resizer"
        data-resize="nav"
        role="separator"
        aria-orientation="vertical"
        :aria-valuenow="navWidth"
        aria-valuemin="180"
        aria-valuemax="360"
        tabindex="0"
        aria-label="调整导航栏宽度"
        @pointerdown="startNavResize"
        @keydown.left.prevent="navWidth = Math.max(180, navWidth - 16)"
        @keydown.right.prevent="navWidth = Math.min(360, navWidth + 16)"
      />
    </aside>

    <div class="document-strip">
      <div v-if="!stackedTabs" class="document-tabs" role="tablist" aria-label="打开的文档">
        <DocumentTabItem
          v-for="(tab, index) in tabs"
          :key="tab.id"
          :button-id="`document-tab-${tab.id}`"
          :label="tab.label"
          :path="tabFilePath(tab)"
          :selected="activeTab === tab.id"
          :focusable="activeTab === tab.id || (!activeTab && index === 0)"
          :modified="tab.modified"
          @select="activeTab = tab.id"
          @close="closeTab(tab.id)"
          @navigate="moveDocumentTab($event, index)"
        />
      </div>
      <button
        class="new-tab"
        type="button"
        aria-label="新建标签"
        title="新建标签"
        @click="dispatchCommand('file.new')"
      >
        <UiIcon name="plus" />
      </button>
      <button
        class="document-action stack-toggle"
        type="button"
        aria-label="堆叠标签页"
        :aria-pressed="stackedTabs"
        :disabled="!hasDocument"
        :title="stackedTabs ? '恢复横向标签' : '堆叠标签页'"
        @click="changeStack()"
      >
        <UiIcon name="stack" />
      </button>
    </div>

    <div ref="documentDeck" class="document-deck" :data-stack-motion="stackMotion">
      <div
        v-if="stackedTabs"
        class="stacked-tabs"
        role="tablist"
        aria-label="打开的文档"
        aria-orientation="vertical"
      >
        <div
          v-for="group in stackGroups"
          :key="group.slot"
          ref="stackGroup"
          class="stack-tab-group"
          :class="[
            `stack-group-${group.slot}`,
            group.slot === 'start' || group.slot === 'end'
              ? `stack-rail stack-rail-${group.slot}`
              : '',
            {
              'stack-open-pair': group.slot === 'open' && secondDocument,
            },
          ]"
        >
          <DocumentTabItem
            v-for="(tab, index) in group.tabs"
            :key="tab.id"
            :style="{ viewTransitionName: stackPageName(tab.id, 'spine') }"
            :button-id="`stack-tab-${tab.id}`"
            :label="tab.label"
            :path="tabFilePath(tab)"
            :selected="activeTab === tab.id"
            :focusable="activeTab === tab.id"
            :modified="tab.modified"
            stacked
            @select="selectStackTab(tab.id)"
            @close="closeTab(tab.id)"
            @navigate="moveDocumentTab($event, group.offset + index)"
          />
        </div>
      </div>

      <StackPagePeek
        v-for="{ side, tab } in stackPeeks"
        :key="tab.id"
        :label="tab.label"
        :side="side"
        :html="pagePreviews.get(tab.id)?.html ?? ''"
        :text="editorRegistry.getText(tab.id).slice(0, 4500)"
        :source="effectiveMode === 'source'"
        :theme="themePreference"
        :content-name="stackPageName(tab.id, effectiveMode === 'source' ? 'source' : 'preview')"
        :path-name="stackPageName(tab.id, 'path')"
        @select="selectStackTab(tab.id)"
      />

      <nav
        v-if="documentPathParts.length"
        class="document-path"
        :class="{
          'paired-path': secondDocument,
          'paired-reversed': primaryOnRight,
          'split-path': effectiveMode === 'split',
        }"
        aria-label="当前文档路径"
      >
        <div
          class="document-path-primary"
          :style="{ viewTransitionName: activeTab ? stackPageName(activeTab, 'path') : undefined }"
        >
          <span class="document-path-parts" :title="displayedDocumentPath">
            <span
              v-for="(part, index) in documentPathParts"
              :key="index"
              class="document-path-part"
              :aria-current="index === documentPathParts.length - 1 ? 'page' : undefined"
            >
              <UiIcon v-if="index > 0" name="next" /><span>{{ part }}</span>
            </span>
          </span>
          <button
            class="document-action favorite-toggle"
            type="button"
            aria-label="收藏当前文档"
            :aria-pressed="isFavorite"
            :disabled="!activeFilePath"
            :title="!activeFilePath ? '请先保存文档再收藏' : isFavorite ? '取消收藏' : '添加到收藏'"
            @click="toggleFavorite"
          >
            <UiIcon :name="isFavorite ? 'starFilled' : 'star'" />
          </button>
        </div>
        <button
          v-if="secondDocument"
          type="button"
          class="paired-document-name"
          :title="tabFilePath(secondDocument) ?? secondDocument.label"
          :style="{ viewTransitionName: stackPageName(secondDocument.id, 'path') }"
          :aria-label="`切换到 ${secondDocument.label}`"
          @click="selectStackTab(secondDocument.id)"
        >
          <UiIcon name="file" />
          <span>{{ secondDocument.label }}</span>
        </button>
      </nav>

      <section
        ref="central"
        class="workbench"
        :class="[
          `mode-${effectiveMode}`,
          {
            'is-compact': compactWorkbench,
            'paired-workbench': secondDocument,
            'paired-reversed': primaryOnRight,
          },
        ]"
        aria-label="文档工作区"
      >
        <div v-if="activeTab" class="narrow-switcher" role="toolbar" aria-label="窄窗区域切换">
          <button
            type="button"
            :aria-pressed="effectiveMode === 'preview'"
            @click="chooseCompactPane('preview')"
          >
            预览
          </button>
          <button
            type="button"
            :aria-pressed="effectiveMode === 'source'"
            @click="chooseCompactPane('source')"
          >
            源码
          </button>
        </div>
        <section
          v-if="activeTab"
          class="document-pane preview-pane stack-page-surface"
          aria-label="预览"
          tabindex="0"
          :style="{ viewTransitionName: stackPageName(activeTab, 'preview') }"
        >
          <iframe
            ref="previewFrame"
            class="preview-frame"
            title="隔离的 Markdown 预览"
            sandbox="allow-same-origin"
            :srcdoc="previewShell"
            @load="bindPreviewInteractions"
          />
        </section>
        <div
          v-if="activeTab"
          class="split-resizer"
          data-resize="split"
          role="separator"
          aria-orientation="vertical"
          :aria-valuenow="previewPixels"
          aria-valuemin="320"
          :aria-valuemax="separatorMax"
          tabindex="0"
          aria-label="调整预览和源码宽度"
          @pointerdown="startSplitResize"
          @keydown="onKeyResize"
        />
        <section
          v-if="activeTab"
          class="document-pane source-pane stack-page-surface"
          aria-label="源码"
          :style="{ viewTransitionName: stackPageName(activeTab, 'source') }"
          @focusin="focusedSource = activeTab"
        >
          <section
            v-if="activeDocument && conflicts[activeDocument.id]"
            class="conflict-panel"
            aria-label="文件冲突对比"
            aria-live="polite"
          >
            <header class="conflict-heading">
              <strong>{{ describeConflict(conflicts[activeDocument.id]!.reason) }}</strong>
              <span>本地编辑不会自动覆盖磁盘版本。</span>
            </header>
            <div class="conflict-columns">
              <section>
                <h3>基线</h3>
                <pre>{{ conflicts[activeDocument.id]!.base }}</pre>
              </section>
              <section>
                <h3>当前编辑</h3>
                <pre>{{ conflicts[activeDocument.id]!.local }}</pre>
              </section>
              <section>
                <h3>磁盘版本</h3>
                <pre>{{ conflicts[activeDocument.id]!.disk?.text ?? '文件不可用' }}</pre>
              </section>
            </div>
            <div class="conflict-actions">
              <button
                v-if="conflicts[activeDocument.id]!.disk"
                type="button"
                @click="reloadConflict(activeDocument.id)"
              >
                重新加载磁盘版本
              </button>
              <button type="button" @click="keepConflictEdits(activeDocument.id)">
                保留当前编辑
              </button>
              <button type="button" @click="saveDocumentAs(activeDocument.id)">另存为</button>
              <button
                v-if="conflicts[activeDocument.id]!.disk"
                type="button"
                class="conflict-overwrite"
                @click="overwriteConflict(activeDocument.id)"
              >
                确认覆盖磁盘版本
              </button>
            </div>
          </section>
          <div
            v-if="activeDocument && saveErrors[activeDocument.id]"
            class="save-error"
            role="alert"
          >
            <span>{{ saveErrors[activeDocument.id] }}</span>
            <button
              v-if="saveStates[activeDocument.id] !== 'conflict'"
              type="button"
              @click="saveDocument(activeDocument.id)"
            >
              重试
            </button>
            <button type="button" @click="saveDocumentAs(activeDocument.id)">另存为</button>
          </div>
          <MarkdownEditor
            :registry="editorRegistry"
            :document-id="activeTab"
            :line-wrapping="true"
            :font-size="14"
          />
        </section>
        <section
          v-if="secondDocument"
          class="document-pane secondary-pane stack-page-surface"
          :aria-label="`${secondDocument.label} · ${effectiveMode === 'source' ? '源码' : '预览'}`"
          :style="{
            viewTransitionName: stackPageName(
              secondDocument.id,
              effectiveMode === 'source' ? 'source' : 'preview',
            ),
          }"
          @focusin="focusedSource = secondDocument.id"
        >
          <iframe
            v-if="effectiveMode === 'preview'"
            ref="secondPreviewFrame"
            class="preview-frame secondary-preview-frame"
            :title="`${secondDocument.label} · 隔离的 Markdown 预览`"
            sandbox="allow-same-origin"
            :srcdoc="previewShell"
            @load="bindSecondPreview"
          />
          <template v-else>
            <div
              v-if="conflicts[secondDocument.id] || saveErrors[secondDocument.id]"
              class="save-error"
              role="alert"
            >
              <span>{{ saveErrors[secondDocument.id] ?? '文件存在冲突' }}</span>
              <button type="button" @click="activeTab = secondDocument.id">查看详情</button>
            </div>
            <MarkdownEditor
              :registry="editorRegistry"
              :document-id="secondDocument.id"
              :line-wrapping="true"
              :font-size="14"
              secondary
            />
          </template>
        </section>
        <section v-if="!activeTab && openingLaunchDocuments" class="empty-document" role="status">
          正在启动 PaperLei…
        </section>
        <section v-else-if="!activeTab" class="empty-document" aria-label="欢迎页">
          <img
            class="welcome-logo"
            src="./assets/paperlei-logo.png"
            alt=""
            width="64"
            height="64"
          />
          <h2>开始使用 PaperLei</h2>
          <p>打开文件、新建文档，或从最近打开中继续。</p>
          <div class="empty-actions">
            <UiButton variant="primary" @click="dispatchCommand('file.new')">新建文档</UiButton
            ><UiButton @click="chooseAndOpenDocuments">打开文件</UiButton>
          </div>
        </section>
      </section>
      <div v-if="documentDragPreview" class="document-drop-overlay">
        <div class="document-drop-card" role="status" aria-label="Markdown 拖放提示">
          <div class="document-drop-icon" aria-hidden="true">
            <UiIcon name="document" />
            <span>MD</span>
          </div>
          <strong>松开即可打开</strong>
          <span class="document-drop-name" :title="documentDragPreview.name">
            {{ documentDragPreview.name }}
          </span>
          <span v-if="documentDragPreview.count > 1" class="document-drop-count">
            共 {{ documentDragPreview.count }} 个 Markdown 文件
          </span>
        </div>
      </div>
    </div>

    <div
      v-if="documentDragPreview && documentDragPoint"
      class="document-drag-marker"
      :style="{
        left: `clamp(0px, ${documentDragPoint.x + 16}px, calc(100vw - 48px))`,
        top: `clamp(0px, ${documentDragPoint.y + 16}px, calc(100vh - 50px))`,
      }"
      aria-hidden="true"
    >
      <UiIcon name="document" />
      <span>MD</span>
    </div>

    <UiDialog v-model="historyAccessDialogOpen" title="重新选择历史文件">
      <p v-if="historyAccessPath" :title="historyAccessPath">
        PaperLei 尚未获得读取「{{ fileNameFromPath(historyAccessPath) }}」的授权。请重新选择该文件；
        打开成功后，下次可从历史记录直接打开。
      </p>
      <template #actions>
        <UiButton autofocus @click="historyAccessDialogOpen = false">取消</UiButton>
        <UiButton variant="primary" @click="reselectHistoryDocument">重新选择文件</UiButton>
      </template>
    </UiDialog>

    <UiDialog
      v-model="closeDialogOpen"
      title="保存未保存的更改？"
      @cancel="closeBusy && $event.preventDefault()"
    >
      <p>以下文档有未保存的更改。不保存就关闭将丢弃这些更改。</p>
      <ul>
        <li v-for="tab in closeDocuments" :key="tab.id">{{ tab.label }}</li>
      </ul>
      <p v-if="closeError" role="alert">{{ closeError }}</p>
      <template #actions>
        <UiButton autofocus :disabled="closeBusy" @click="closeDialogOpen = false">取消</UiButton>
        <UiButton variant="danger" :disabled="closeBusy" @click="confirmClose(false)">
          {{ closeRequest?.kind === 'window' ? '全部不保存' : '不保存' }}
        </UiButton>
        <UiButton variant="primary" :disabled="closeBusy" @click="confirmClose(true)">
          {{ closeRequest?.kind === 'window' ? '全部保存' : '保存' }}
        </UiButton>
      </template>
    </UiDialog>

    <footer class="status-bar" aria-label="文档状态">
      <span class="command-feedback" role="status" aria-label="命令反馈" aria-live="polite">{{
        lastCommand ? `已执行：${lastCommand}` : ''
      }}</span>
      <span class="status-document" role="status" aria-label="文档保存状态">{{
        displayedStatus.label
          ? `${displayedStatus.label} · ${displayedStatus.saveStatus}`
          : '未打开文档'
      }}</span>
      <span v-if="displayedStatus.label" class="status-cursor" title="行列从 1 开始，列按字素簇计数"
        >行 {{ displayedStatus.cursor.line }}，列 {{ displayedStatus.cursor.column }}</span
      >
      <span
        v-if="displayedStatus.label"
        class="status-statistics"
        title="统计基于 Markdown 源码，字符数包含空白与换行"
      >
        <template v-if="displayedStatus.stats"
          >{{ displayedStatus.stats.words }} 字 ·
          {{ displayedStatus.stats.characters }} 字符</template
        >
        <template v-else>{{ displayedStatus.pending ? '统计中…' : '统计不可用' }}</template>
      </span>
      <span class="status-mode">{{
        displayedStatus.mode === 'preview'
          ? '仅预览模式'
          : displayedStatus.mode === 'source'
            ? '仅源码模式'
            : '双栏模式'
      }}</span>
    </footer>
  </main>
</template>
