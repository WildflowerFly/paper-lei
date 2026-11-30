import { formatCodeLanguage } from './code-highlight'
import type { SourceBlock } from './markdown-renderer'

type PreviewSnapshot = {
  documentId: string
  revision: number
  sourceProof?: string
  blocks: SourceBlock[]
}

export class PreviewContent {
  private rendered?: string
  private focusedTask?: string
  private readonly sourceDiagrams = new Set<string>()

  constructor(
    private readonly bindings: {
      toggleTask: (snapshot: PreviewSnapshot, block: SourceBlock, checked: boolean) => boolean
      renderDiagram: (source: string, isCurrent: () => boolean) => Promise<string>
    },
  ) {}

  decorate(article: HTMLElement, snapshot: PreviewSnapshot | undefined, editable: boolean) {
    if (this.rendered !== snapshot?.documentId) this.focusedTask = undefined
    this.rendered = snapshot?.documentId
    const blocks = new Map(snapshot?.blocks.map((block) => [block.blockId, block]))
    const elements = new Map<string, HTMLElement>()
    const document = article.ownerDocument
    for (const input of article.querySelectorAll('input')) input.disabled = true
    for (const element of article.querySelectorAll<HTMLElement>(
      '[data-source-block], [data-source-proof]',
    )) {
      const id = element.dataset.sourceBlock ?? ''
      const trusted =
        blocks.has(id) &&
        snapshot?.sourceProof &&
        element.dataset.sourceProof === snapshot.sourceProof &&
        !elements.has(id)
      delete element.dataset.sourceProof
      if (trusted) elements.set(id, element)
      else delete element.dataset.sourceBlock
    }
    if (!snapshot) return
    const taskSnapshot = { ...snapshot }
    for (const [id, element] of elements) {
      const block = blocks.get(id)!
      if (block.taskColumn !== undefined && editable) {
        const input = element.querySelector<HTMLInputElement>(
          ':scope > input.task-list-item-checkbox, :scope > p > input.task-list-item-checkbox',
        )
        if (input) {
          const text = input.nextElementSibling?.textContent?.trim()
          input.setAttribute('aria-label', text || '任务状态')
          input.disabled = false
          input.addEventListener('change', () => {
            if (!this.bindings.toggleTask(taskSnapshot, block, input.checked)) {
              input.checked = !input.checked
            } else {
              taskSnapshot.revision++
              if (document.activeElement === input) this.focusedTask = id
            }
          })
          if (this.focusedTask === id) input.focus({ preventScroll: true })
        }
      }
      if (block.fenceLanguage === undefined) continue
      const wrapper = document.createElement('div')
      wrapper.className = 'preview-code-block'
      wrapper.dataset.sourceBlock = block.blockId
      delete element.dataset.sourceBlock
      const header = document.createElement('div')
      header.className = 'preview-code-header'
      const badge = document.createElement('span')
      badge.className = 'preview-code-language'
      badge.textContent = formatCodeLanguage(block.fenceLanguage, block.highlightedLanguage)
      header.append(badge)
      element.before(wrapper)
      wrapper.append(header, element)
      if (block.fenceLanguage.toLowerCase() === 'mermaid') {
        this.decorateDiagram(wrapper, header, block, snapshot.documentId)
      }
    }
    this.focusedTask = undefined
  }

  private decorateDiagram(
    wrapper: HTMLElement,
    header: HTMLElement,
    block: SourceBlock,
    documentId: string,
  ) {
    const document = wrapper.ownerDocument
    wrapper.classList.add('preview-diagram')
    const feedback = document.createElement('p')
    feedback.className = 'preview-diagram-note'
    feedback.textContent = '正在绘制 Mermaid…'
    feedback.setAttribute('role', 'status')
    wrapper.append(feedback)
    const key = `${documentId}:${block.scrollKey ?? block.blockId}`
    void this.bindings
      .renderDiagram(block.fenceCode ?? '', () => wrapper.isConnected)
      .then((url) => {
        if (!wrapper.isConnected) return
        const image = document.createElement('img')
        image.className = 'preview-diagram-image'
        image.alt = 'Mermaid 流程图'
        const toggle = document.createElement('button')
        toggle.type = 'button'
        const showDiagram = (show: boolean) => {
          wrapper.classList.toggle('shows-diagram', show)
          toggle.textContent = show ? '查看源码' : '查看图形'
        }
        toggle.addEventListener('click', () => {
          const show = this.sourceDiagrams.has(key)
          if (show) this.sourceDiagrams.delete(key)
          else {
            if (this.sourceDiagrams.size >= 100)
              this.sourceDiagrams.delete(this.sourceDiagrams.values().next().value!)
            this.sourceDiagrams.add(key)
          }
          showDiagram(show)
        })
        image.addEventListener(
          'load',
          () => {
            feedback.remove()
            header.prepend(toggle)
            showDiagram(!this.sourceDiagrams.has(key))
          },
          { once: true },
        )
        image.addEventListener(
          'error',
          () => {
            feedback.textContent = '无法显示图形，已保留 Mermaid 源码。'
          },
          { once: true },
        )
        wrapper.append(image)
        image.src = url
      })
      .catch((error: Error) => {
        if (wrapper.isConnected) feedback.textContent = `${error.message}。`
      })
  }
}
