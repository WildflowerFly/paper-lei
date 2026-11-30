import { codeLanguages, formatCodeLanguage, resolveCodeLanguage } from './code-highlight'
import type { SourceBlock } from './markdown-renderer'

type EditMode = 'block' | 'language'
type PreviewSnapshot = {
  documentId: string
  revision: number
  sourceProof?: string
  blocks: SourceBlock[]
}
type Draft = {
  block: SourceBlock
  revision: number
  mode: EditMode
  value: string
  original: string
}
type EditBindings = {
  read: (snapshot: PreviewSnapshot, block: SourceBlock) => string | undefined
  write: (
    snapshot: PreviewSnapshot,
    block: SourceBlock,
    mode: EditMode,
    value: string,
  ) => string | undefined
  refresh: () => void
}

export class PreviewEditing {
  private drafts = new Map<string, Draft>()
  private editor?: HTMLElement
  private rendered?: string

  constructor(private readonly bindings: EditBindings) {}

  isEditing(documentId: string) {
    return this.rendered === documentId && this.editor?.isConnected
  }

  decorate(article: HTMLElement, snapshot: PreviewSnapshot | undefined, editable: boolean) {
    this.editor = undefined
    this.rendered = snapshot?.documentId
    const blocks = new Map(snapshot?.blocks.map((block) => [block.blockId, block]))
    const elements = new Map<string, HTMLElement>()
    const document = article.ownerDocument
    for (const element of article.querySelectorAll<HTMLElement>(
      '[data-source-block], [data-source-proof]',
    )) {
      const id = element.dataset.sourceBlock ?? ''
      const block = blocks.get(id)
      const trusted =
        block &&
        snapshot?.sourceProof &&
        element.dataset.sourceProof === snapshot.sourceProof &&
        !elements.has(id)
      delete element.dataset.sourceProof
      if (!trusted) delete element.dataset.sourceBlock
      else elements.set(id, element)
    }
    if (!snapshot) return
    const languageList = document.createElement('datalist')
    languageList.id = 'preview-code-languages'
    for (const language of codeLanguages) {
      const option = document.createElement('option')
      option.value = language
      languageList.append(option)
    }
    for (const [id, element] of elements) {
      const block = blocks.get(id)!
      if (editable) {
        const begin = () => this.begin(element, snapshot, block, 'block')
        element.tabIndex = 0
        element.title = '双击或按 Enter 编辑此块 · 单击定位源码'
        element.addEventListener('dblclick', (event) => {
          if ((event.target as Element).closest('a, input, button, summary, [contenteditable]'))
            return
          event.stopPropagation()
          event.preventDefault()
          begin()
        })
        element.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' || event.target !== element) return
          event.preventDefault()
          begin()
        })
      }
      if (block.fenceLanguage !== undefined) {
        const footer = document.createElement('div')
        footer.className = 'preview-code-footer'
        const language = formatCodeLanguage(block.fenceLanguage || block.highlightedLanguage || '')
        if (editable) {
          const label = language ? `${language}${block.fenceLanguage ? '' : ' · 自动'}` : '选择语言'
          const button = this.button(document, label, () =>
            this.begin(element, snapshot, block, 'language'),
          )
          button.setAttribute('aria-label', language ? `选择代码语言：${label}` : '选择代码语言')
          footer.append(button)
        } else {
          footer.textContent = language
        }
        element.after(footer)
      }
    }
    if (editable) {
      article.append(languageList)
      const draft = this.drafts.get(snapshot.documentId)
      if (draft) {
        const original =
          draft.revision === snapshot.revision ? elements.get(draft.block.blockId) : undefined
        this.open(article, original, { ...snapshot, revision: draft.revision }, draft)
      }
    }
  }

  private begin(
    element: HTMLElement,
    snapshot: PreviewSnapshot,
    block: SourceBlock,
    mode: EditMode,
  ) {
    if (this.editor?.isConnected) return
    const source = this.bindings.read(snapshot, block)
    const article = element.closest('article')
    if (source === undefined || !article) return
    const value = mode === 'language' ? formatCodeLanguage(block.fenceLanguage ?? '') : source
    const draft = { block, revision: snapshot.revision, mode, value, original: source }
    this.drafts.set(snapshot.documentId, draft)
    this.open(article, element, snapshot, draft)
  }

  private open(
    article: HTMLElement,
    element: HTMLElement | undefined,
    snapshot: PreviewSnapshot,
    draft: Draft,
  ) {
    const document = article.ownerDocument
    const panel = document.createElement('div')
    panel.className = 'preview-edit-panel'
    const language = draft.mode === 'language'
    if (language) panel.classList.add('is-language-edit')
    const label = document.createElement('label')
    label.textContent = language ? '代码语言' : '编辑 Markdown 块'
    const field = language ? document.createElement('input') : document.createElement('textarea')
    if (language) {
      field.setAttribute('list', 'preview-code-languages')
      field.setAttribute('placeholder', '输入 C、Python 等；留空自动识别')
      field.setAttribute('autocomplete', 'off')
    } else {
      field.setAttribute(
        'rows',
        String(Math.min(14, Math.max(3, draft.value.split('\n').length + 1))),
      )
    }
    field.value = draft.value
    field.spellcheck = false
    field.addEventListener('input', () => (draft.value = field.value))
    label.append(field)
    const feedback = document.createElement('p')
    feedback.className = 'preview-edit-message'
    feedback.setAttribute('role', 'status')
    if (!element) feedback.textContent = '源码已变化。可复制这份草稿，取消后再编辑最新内容。'
    const actions = document.createElement('div')
    actions.className = 'preview-edit-actions'
    const finish = () => {
      this.drafts.delete(snapshot.documentId)
      panel.remove()
      if (element) element.hidden = false
      this.editor = undefined
      this.bindings.refresh()
    }
    const save = () => {
      const value = language ? resolveCodeLanguage(field.value) : field.value
      if (value === undefined) {
        feedback.textContent = '不支持该语言，请从建议中选择，或留空自动识别。'
        return
      }
      if (this.bindings.read(snapshot, draft.block) !== draft.original) {
        feedback.textContent = '源码已变化或文档只读。可复制草稿，取消后再编辑。'
        return
      }
      const error = this.bindings.write(snapshot, draft.block, draft.mode, value)
      if (error) feedback.textContent = error
      else finish()
    }
    actions.append(this.button(document, '取消', finish), this.button(document, '应用', save))
    panel.append(label, actions, feedback)
    panel.addEventListener('keydown', (event) => {
      if (event.isComposing) return
      if (
        event.key === 'Escape' ||
        (event.key === 'Enter' && (event.ctrlKey || (language && event.target === field)))
      ) {
        event.preventDefault()
        if (event.key === 'Escape') finish()
        else save()
      }
    })
    if (!element) article.prepend(panel)
    else if (language) element.nextElementSibling?.after(panel)
    else {
      element.before(panel)
      element.hidden = true
    }
    this.editor = panel
    field.focus({ preventScroll: true })
  }

  private button(document: Document, text: string, action: () => void) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.addEventListener('click', action)
    return button
  }
}

export function setFenceLanguage(line: string, language: string) {
  const match = /(`{3,}|~{3,})([\t ]*)([^\s]*)/.exec(line)
  if (!match) return undefined
  const end = match.index + match[0].length
  const tail = line.slice(end)
  const label = language || (tail.trim() ? 'auto' : '')
  return `${line.slice(0, match.index)}${match[1]}${label ? `${match[2]}${label}` : ''}${tail}`
}
