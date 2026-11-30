import DOMPurify from 'dompurify'
import markdownStyles from '../../styles/markdown.css?inline'
import syntaxStyles from '../../styles/syntax.css?inline'
import { readApplicationStyleNonce } from '../../platform/application-style'

const rawTags = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'em',
  'strong',
  's',
  'del',
  'blockquote',
  'ul',
  'ol',
  'li',
  'pre',
  'code',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'details',
  'summary',
  'sup',
  'sub',
  'kbd',
  'span',
  'div',
  'section',
  'input',
]

export function sanitizeRawHtml(html: string, allowGeneratedAttributes = false): string {
  const allowedAttributes = [
    'title',
    'colspan',
    'rowspan',
    'start',
    'href',
    ...(allowGeneratedAttributes
      ? [
          'class',
          'id',
          'aria-label',
          'aria-hidden',
          'checked',
          'disabled',
          'type',
          'data-source-block',
        ]
      : []),
  ]
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: rawTags,
    ALLOWED_ATTR: allowedAttributes,
    ALLOW_DATA_ATTR: allowGeneratedAttributes,
    ALLOW_ARIA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
  })
}

export function sanitizeFormula(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'span',
      'math',
      'semantics',
      'mrow',
      'mi',
      'mn',
      'mo',
      'mfrac',
      'msup',
      'msub',
      'msubsup',
      'mspace',
      'annotation',
      'mtext',
      'mtable',
      'mtr',
      'mtd',
      'msqrt',
      'mroot',
      'mover',
      'munder',
      'munderover',
    ],
    FORBID_TAGS: ['script', 'style', 'img', 'a', 'iframe', 'form', 'input', 'object', 'embed'],
    ALLOWED_ATTR: ['class', 'style', 'xmlns', 'encoding', 'display', 'mathvariant', 'aria-hidden'],
    ALLOW_DATA_ATTR: false,
  })
}

function cleanDiagram(svg: string) {
  const clean = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: false },
    FORBID_TAGS: [
      'foreignObject',
      'script',
      'style',
      'image',
      'use',
      'a',
      'animate',
      'set',
      'feImage',
    ],
    FORBID_ATTR: ['href', 'xlink:href', 'style'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: true,
  })
  const document = new DOMParser().parseFromString(clean, 'image/svg+xml')
  if (document.querySelector('parsererror') || document.documentElement.localName !== 'svg')
    return undefined
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of [...element.attributes]) {
      if (/url\s*\(/i.test(attribute.value) && !/^url\(#[\w-]+\)$/.test(attribute.value)) {
        element.removeAttribute(attribute.name)
      }
    }
  }
  return document
}

export function sanitizeDiagram(svg: string): string {
  const document = cleanDiagram(svg)
  if (!document) return ''
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent =
    'text{fill:#1f2328;font:16px sans-serif}rect,circle,ellipse,polygon{fill:#f6f8fa;stroke:#59636e}path,line,polyline{stroke:#59636e}path{fill:none}'
  document.documentElement.prepend(style)
  return new XMLSerializer().serializeToString(document.documentElement)
}

export function sanitizeMermaid(svg: string): string {
  const document = cleanDiagram(svg)
  if (!document || document.querySelectorAll('*').length > 1200) return ''
  const root = document.documentElement
  if (!root.getAttribute('viewBox')) return ''
  root.removeAttribute('width')
  root.removeAttribute('height')
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = `:root{color-scheme:light dark;--canvas:light-dark(#fff,#0d1117);--shape:light-dark(#f4f4f4,#21262d);--border:light-dark(#d3d6da,#59636e);--ink:light-dark(#24292f,#e6edf3)}
text,tspan{font:16px 'Segoe UI','Microsoft YaHei UI',sans-serif;fill:var(--ink);text-anchor:middle}
.node .label-container,.cluster rect{fill:var(--shape);stroke:var(--border);stroke-width:1px}
.node rect.label-container{rx:5px;ry:5px}.flowchart-link{fill:none;stroke:var(--ink);stroke-width:1.3px}
marker path{fill:var(--ink);stroke:var(--ink)}.edgeLabel rect{fill:var(--canvas);opacity:1}`
  root.prepend(style)
  return new XMLSerializer().serializeToString(root)
}

export const previewCsp =
  "default-src 'none'; script-src 'none'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"

export function createPreviewDocument(
  safeBody: string,
  theme: 'light' | 'dark' | 'system' = 'system',
  title?: string,
): string {
  return createMarkdownPage(safeBody, theme, title, '')
}

export function createPreviewFrameDocument(safeBody = ''): string {
  return createMarkdownPage(safeBody, 'system', undefined, readApplicationStyleNonce())
}

function createMarkdownPage(
  safeBody: string,
  theme: 'light' | 'dark' | 'system',
  title: string | undefined,
  styleNonce: string,
): string {
  const themeAttribute = theme === 'system' ? '' : ` data-theme="${theme}"`
  const titleNode = title === undefined ? undefined : document.createElement('title')
  if (titleNode) titleNode.textContent = title ?? ''
  const styleAttribute = styleNonce ? ` nonce="${styleNonce}"` : ''
  const csp = styleNonce
    ? previewCsp.replace("style-src 'unsafe-inline'", `style-src 'nonce-${styleNonce}'`)
    : previewCsp
  return `<!doctype html><html lang="zh-CN"${themeAttribute}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">${titleNode?.outerHTML ?? ''}<style${styleAttribute}>${markdownStyles}\n${syntaxStyles}</style></head><body><article class="markdown-body">${safeBody}</article></body></html>`
}

export function attachPreview(frame: HTMLIFrameElement, safeBody: string): void {
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.title = '隔离的 Markdown 预览'
  frame.addEventListener(
    'load',
    () => {
      const document = frame.contentDocument
      document?.addEventListener(
        'click',
        (event) => {
          if ((event.target as Element | null)?.closest('a,form,button,input'))
            event.preventDefault()
        },
        true,
      )
    },
    { once: true },
  )
  frame.srcdoc = createPreviewFrameDocument(safeBody)
}
