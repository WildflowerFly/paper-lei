import { createMarkdownParser } from '../preview/markdown-renderer'
import { createPreviewDocument, sanitizeRawHtml } from '../preview/render-safety'

export async function createDocumentExport(
  name: string,
  source: string,
  renderDiagram: (source: string) => Promise<string>,
) {
  const parser = createMarkdownParser()
  try {
    const snapshot = await parser(source)
    const article = document.createElement('template')
    article.innerHTML = sanitizeRawHtml(snapshot.html, true)
    const mermaid = new Map(
      snapshot.blocks
        .filter((block) => block.fenceLanguage?.toLowerCase() === 'mermaid')
        .map((block) => [block.blockId, block.fenceCode ?? '']),
    )
    const diagrams: Promise<void>[] = []
    for (const input of article.content.querySelectorAll('input')) input.disabled = true
    const ids = new Set([...article.content.querySelectorAll('[id]')].map((element) => element.id))
    for (const link of article.content.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
      const hash = link.getAttribute('href')!.slice(1)
      if (!ids.has(hash) && ids.has(`user-content-${hash}`)) {
        link.setAttribute('href', `#user-content-${hash}`)
      }
    }
    for (const element of article.content.querySelectorAll<HTMLElement>(
      '[data-source-block], [data-source-proof]',
    )) {
      const block = element.dataset.sourceBlock ?? ''
      const code = mermaid.get(block)
      const proof = element.dataset.sourceProof
      delete element.dataset.sourceBlock
      delete element.dataset.sourceProof
      if (
        element.tagName !== 'PRE' ||
        !proof ||
        proof !== snapshot.sourceProof ||
        code === undefined
      )
        continue
      mermaid.delete(block)
      diagrams.push(
        renderDiagram(code)
          .then((url) => {
            if (!url.startsWith('data:image/svg+xml,')) return
            const image = document.createElement('img')
            image.src = url
            image.alt = 'Mermaid 流程图'
            element.replaceWith(image)
          })
          .catch(() => {}),
      )
    }
    await Promise.all(diagrams)
    return createPreviewDocument(article.innerHTML, 'light', name)
  } finally {
    parser.dispose?.()
  }
}
