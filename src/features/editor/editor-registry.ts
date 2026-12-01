import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
  redo,
  undo,
} from '@codemirror/commands'
import { bracketMatching, foldGutter, indentUnit, indentOnInput } from '@codemirror/language'
import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import {
  Decoration,
  keymap,
  lineNumbers,
  highlightActiveLine,
  drawSelection,
  EditorView,
  type DecorationSet,
} from '@codemirror/view'
import { readApplicationStyleNonce } from '../../platform/application-style'
import { formatSelection, type FormatCommand } from './editor-format'
import { documentSearch, showDocumentSearch } from './editor-search'
import { markdownSourceSyntax } from './source-syntax'

const setSourceHighlight = StateEffect.define<number[] | null>()
const sourceHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setSourceHighlight)) continue
      next = effect.value
        ? Decoration.set(
            effect.value.map((from) =>
              Decoration.line({ class: 'cm-source-highlight' }).range(from),
            ),
          )
        : Decoration.none
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

export type EditorSession = {
  id: string
  state: EditorState
  savedText: string
  revision: number
  scrollTop: number
}

export type EditorOptions = {
  lineWrapping?: boolean
  fontSize?: number
}

export type EditorChange = {
  id: string
  revision: number
  dirty: boolean
}

const columnSegmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined

const baseExtensions: Extension = [
  lineNumbers(),
  foldGutter(),
  history(),
  drawSelection(),
  highlightActiveLine(),
  bracketMatching(),
  indentOnInput(),
  keymap.of([...defaultKeymap, ...historyKeymap]),
  markdownSourceSyntax,
  EditorState.tabSize.of(2),
  indentUnit.of('  '),
  EditorState.allowMultipleSelections.of(true),
  EditorState.changeFilter.of(
    (transaction) => !transaction.startState.readOnly || !transaction.docChanged,
  ),
  sourceHighlight,
  documentSearch,
]

export class EditorRegistry {
  private readonly sessions = new Map<string, EditorSession>()
  private readonly styleNonce = readApplicationStyleNonce()
  private readonly lineWrapping = new Compartment()
  private readonly readOnly = new Compartment()
  private readonly noLineWrapping = []
  private activeId: string | null = null
  private view: EditorView | null = null
  private secondaryId?: string
  private secondaryView?: EditorView
  private readonly highlightTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private options: EditorOptions = {}
  private readonly listeners = new Set<(change: EditorChange) => void>()
  private readonly scrollListeners = new Set<(id: string) => void>()
  private readonly cursorListeners = new Set<(id: string) => void>()

  subscribe(listener: (change: EditorChange) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeScroll(listener: (id: string) => void) {
    this.scrollListeners.add(listener)
    return () => this.scrollListeners.delete(listener)
  }

  subscribeCursor(listener: (id: string) => void) {
    this.cursorListeners.add(listener)
    return () => this.cursorListeners.delete(listener)
  }

  cursorPosition(id: string) {
    const state = this.require(id).state
    const head = state.selection.main.head
    const line = state.doc.lineAt(head)
    let column = 1
    if (columnSegmenter) {
      for (const segment of columnSegmenter.segment(line.text)) {
        if (segment.index + segment.segment.length > head - line.from) break
        column++
      }
    } else {
      column = Array.from(line.text.slice(0, head - line.from)).length + 1
    }
    return { line: line.number, column }
  }

  register(id: string, text: string, savedText = text, readOnly = false) {
    if (this.sessions.has(id)) return this.sessions.get(id)!
    const session: EditorSession = {
      id,
      state: this.createState(id, text, readOnly),
      savedText,
      revision: 0,
      scrollTop: 0,
    }
    this.sessions.set(id, session)
    return session
  }

  has(id: string) {
    return this.sessions.has(id)
  }

  release(id: string) {
    clearTimeout(this.highlightTimers.get(id))
    this.highlightTimers.delete(id)
    this.sessions.delete(id)
  }

  get(id: string) {
    return this.sessions.get(id)
  }

  getText(id: string) {
    return this.sessions.get(id)?.state.doc.toString() ?? ''
  }

  isDirty(id: string) {
    const session = this.sessions.get(id)
    return session ? session.state.doc.toString() !== session.savedText : false
  }

  markSaved(id: string, savedText = this.require(id).state.doc.toString()) {
    const session = this.require(id)
    session.savedText = savedText
  }

  reload(id: string, text: string) {
    const session = this.require(id)
    session.savedText = text
    if (session.state.doc.toString() === text) {
      for (const listener of this.listeners)
        listener({ id, revision: session.revision, dirty: false })
      return
    }
    const selection = session.state.selection.main
    const scrollTop = this.viewFor(id)?.scrollDOM.scrollTop ?? session.scrollTop
    this.applyTransaction(
      id,
      session.state.update({
        changes: { from: 0, to: session.state.doc.length, insert: text },
        filter: false,
        annotations: isolateHistory.of('full'),
        selection: {
          anchor: Math.min(selection.anchor, text.length),
          head: Math.min(selection.head, text.length),
        },
      }),
    )
    requestAnimationFrame(() => {
      const view = this.viewFor(id)
      if (view) view.scrollDOM.scrollTop = scrollTop
      else session.scrollTop = scrollTop
    })
  }

  setReadOnly(id: string, readOnly: boolean) {
    this.dispatch(id, { effects: this.readOnly.reconfigure(EditorState.readOnly.of(readOnly)) })
  }

  dispatch(id: string, spec: TransactionSpec) {
    const session = this.require(id)
    const transaction = session.state.update(spec)
    this.applyTransaction(id, transaction)
  }

  activate(id: string, parent: HTMLElement, options: EditorOptions = {}) {
    this.require(id)
    this.options = options
    if (!this.view) {
      this.activeId = id
      this.view = new EditorView({
        state: this.require(id).state,
        parent,
        dispatch: (transaction) => this.dispatchActive(transaction),
      })
      this.view.scrollDOM.addEventListener('scroll', this.handleScroll, { passive: true })
      this.restoreScroll(this.view, id)
    } else {
      if (this.activeId) {
        const current = this.require(this.activeId)
        current.scrollTop = this.view.scrollDOM.scrollTop
      }
      this.activeId = id
      this.view.setState(this.require(id).state)
      this.restoreScroll(this.view, id)
    }
    this.configureView()
    return this.view
  }

  activateSecondary(id: string, parent: HTMLElement, options: EditorOptions) {
    if (!this.secondaryView) {
      this.secondaryView = new EditorView({
        state: this.require(id).state,
        parent,
        dispatch: (transaction) => {
          if (this.secondaryId) this.applyTransaction(this.secondaryId, transaction)
        },
      })
    } else if (id !== this.secondaryId) {
      this.rememberSecondaryScroll()
      this.secondaryView.setState(this.require(id).state)
    }
    this.secondaryId = id
    this.restoreScroll(this.secondaryView, id)
    this.configureEditor(this.secondaryView, options)
  }

  updateOptions(options: EditorOptions) {
    this.options = options
    this.configureView()
  }

  undo(id?: string) {
    const view = this.viewFor(id)
    if (view) undo(view)
  }

  redo(id?: string) {
    const view = this.viewFor(id)
    if (view) redo(view)
  }

  showSearch(replace: boolean, id?: string) {
    const view = this.viewFor(id)
    if (view) showDocumentSearch(view, replace)
  }

  format(command: FormatCommand, id?: string) {
    const view = this.viewFor(id)
    if (!view || view.state.readOnly || view.composing) return
    view.dispatch(formatSelection(view.state, command))
    view.focus()
  }

  revealLine(line: number, toLineExclusive = line + 1) {
    if (!this.view || !this.activeId) return false
    const id = this.activeId
    const doc = this.view.state.doc
    const documentLine = Math.min(doc.lines, Math.max(1, line + 1))
    const { from, to } = doc.line(documentLine)
    const lineStarts = []
    for (let number = documentLine; number <= Math.min(doc.lines, toLineExclusive); number++) {
      lineStarts.push(doc.line(number).from)
    }
    this.dispatch(id, {
      selection: { anchor: from, head: to },
      effects: setSourceHighlight.of(lineStarts),
      scrollIntoView: true,
    })
    clearTimeout(this.highlightTimers.get(id))
    this.highlightTimers.set(
      id,
      setTimeout(() => {
        this.highlightTimers.delete(id)
        if (this.has(id)) this.dispatch(id, { effects: setSourceHighlight.of(null) })
      }, 2200),
    )
    return true
  }

  scrollElement() {
    return this.view?.scrollDOM
  }

  sourceLineAtViewportTop() {
    const view = this.view
    if (!view?.scrollDOM.clientHeight) return undefined
    const height = view.scrollDOM.getBoundingClientRect().top - view.documentTop
    const block = view.lineBlockAtHeight(height)
    const offset = Math.max(0, Math.min(1, (height - block.top) / Math.max(1, block.height)))
    return view.state.doc.lineAt(block.from).number - 1 + offset
  }

  scrollToSourceLine(sourceLine: number) {
    const view = this.view
    if (!view?.scrollDOM.clientHeight) return
    const line = Math.min(view.state.doc.lines, Math.floor(sourceLine) + 1)
    const { from } = view.state.doc.line(line)
    const offset = (sourceLine % 1) * view.lineBlockAt(from).height
    view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: -offset }) })
  }

  activeDocument() {
    return this.activeId
  }

  destroy() {
    for (const timer of this.highlightTimers.values()) clearTimeout(timer)
    this.highlightTimers.clear()
    if (this.activeId && this.view)
      this.require(this.activeId).scrollTop = this.view.scrollDOM.scrollTop
    if (this.view) this.view.scrollDOM.removeEventListener('scroll', this.handleScroll)
    this.view?.destroy()
    this.view = null
    this.activeId = null
  }

  destroySecondary() {
    this.rememberSecondaryScroll()
    this.secondaryView?.destroy()
    this.secondaryView = undefined
    this.secondaryId = undefined
  }

  private viewFor(id?: string) {
    if (id === undefined || id === this.activeId) return this.view
    if (id === this.secondaryId) return this.secondaryView
  }

  private rememberSecondaryScroll() {
    if (this.secondaryId && this.secondaryView)
      this.require(this.secondaryId).scrollTop = this.secondaryView.scrollDOM.scrollTop
  }

  private restoreScroll(view: EditorView, id: string) {
    requestAnimationFrame(() => {
      if (this.viewFor(id) === view) view.scrollDOM.scrollTop = this.require(id).scrollTop
    })
  }

  private handleScroll = () => {
    if (this.activeId) {
      for (const listener of this.scrollListeners) listener(this.activeId)
    }
  }

  private createState(id: string, text: string, readOnly: boolean) {
    return EditorState.create({
      doc: text,
      extensions: [
        baseExtensions,
        EditorView.cspNonce.of(this.styleNonce),
        this.lineWrapping.of(EditorView.lineWrapping),
        this.readOnly.of(EditorState.readOnly.of(readOnly)),
        EditorView.contentAttributes.of({
          'aria-label': '源码编辑器',
          'aria-multiline': 'true',
          'data-document-id': id,
        }),
      ],
    })
  }

  private configureView() {
    if (this.view) this.configureEditor(this.view, this.options)
  }

  private configureEditor(view: EditorView, options: EditorOptions) {
    const wrapping = options.lineWrapping === false ? this.noLineWrapping : EditorView.lineWrapping
    if (this.lineWrapping.get(view.state) !== wrapping) {
      view.dispatch({ effects: this.lineWrapping.reconfigure(wrapping) })
    }
    view.dom.style.setProperty('--editor-font-size', `${options.fontSize ?? 14}px`)
  }

  private applyTransaction(id: string, transaction: Transaction) {
    const session = this.require(id)
    session.state = transaction.state
    if (transaction.docChanged) session.revision += 1
    if (transaction.docChanged) {
      const change = { id, revision: session.revision, dirty: this.isDirty(id) }
      for (const listener of this.listeners) listener(change)
    }
    for (const view of [this.view, this.secondaryView]) {
      if (view?.state === transaction.startState) view.update([transaction])
    }
    if (transaction.selection || transaction.docChanged) {
      for (const listener of this.cursorListeners) listener(id)
    }
  }

  private dispatchActive(transaction: Transaction) {
    if (this.activeId) this.applyTransaction(this.activeId, transaction)
  }

  private require(id: string) {
    const session = this.sessions.get(id)
    if (!session) throw new Error(`Unknown editor document: ${id}`)
    return session
  }
}
