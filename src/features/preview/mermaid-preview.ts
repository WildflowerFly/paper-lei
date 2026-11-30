import runtimeUrl from 'mermaid/dist/mermaid.min.js?url'
import { sanitizeMermaid } from './render-safety'

const limits = { source: 16_000, lines: 220, svg: 350_000, timeout: 7000, cache: 40 }

export class MermaidPreview {
  private frame?: HTMLIFrameElement
  private ready?: Promise<void>
  private sequence = 0
  private queue: Promise<unknown> = Promise.resolve()
  private readonly cache = new Map<string, string>()

  render(source: string, isCurrent: () => boolean) {
    const trimmed = source.trim().replace(/^(?:%%(?!\{)[^\n]*\n\s*)+/, '')
    if (!/^(?:graph|flowchart)\b/i.test(trimmed) || /%%\{|^\s*click\s/im.test(trimmed)) {
      return Promise.reject(new Error('仅支持不含外部操作的 Mermaid 流程图'))
    }
    if (source.length > limits.source || source.split('\n').length > limits.lines) {
      return Promise.reject(new Error('图表过大，已保留源码'))
    }
    const task = this.queue.then(async () => {
      if (!isCurrent()) throw new Error('图表已更新')
      const previous = this.cache.get(source)
      if (previous) return previous
      const svg = sanitizeMermaid(await this.request(trimmed))
      if (!svg) throw new Error('图表无法显示')
      if (this.cache.size >= limits.cache) this.cache.delete(this.cache.keys().next().value!)
      const image = `data:image/svg+xml,${encodeURIComponent(svg)}`
      this.cache.set(source, image)
      return image
    })
    this.queue = task.catch(() => {})
    return task
  }

  dispose() {
    this.frame?.remove()
    this.frame = undefined
    this.ready = undefined
  }

  private async request(source: string): Promise<string> {
    if (!this.frame) {
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', 'allow-scripts')
      frame.setAttribute('title', '隔离的 Mermaid 渲染器')
      frame.className = 'diagram-renderer-frame'
      frame.tabIndex = -1
      frame.setAttribute('aria-hidden', 'true')
      frame.src = new URL(
        `${import.meta.env.BASE_URL}diagram-renderer.html`,
        window.location.href,
      ).href
      this.ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('图表渲染器加载超时')), limits.timeout)
        frame.addEventListener(
          'load',
          () => {
            clearTimeout(timer)
            resolve()
          },
          { once: true },
        )
      })
      this.frame = frame
      document.body.append(frame)
    }
    await this.ready
    const target = this.frame?.contentWindow
    if (!target) throw new Error('图表渲染器不可用')
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const finish = (svg?: string) => {
        window.removeEventListener('message', receive)
        clearTimeout(timer)
        if (svg && svg.length <= limits.svg) resolve(svg)
        else reject(new Error('无法绘制 Mermaid，请检查图表语法'))
      }
      const receive = (event: MessageEvent) => {
        if (event.source !== target || event.origin !== 'null' || event.data?.id !== id) return
        finish(typeof event.data.svg === 'string' ? event.data.svg : undefined)
      }
      const timer = setTimeout(() => {
        this.dispose()
        finish()
      }, limits.timeout)
      window.addEventListener('message', receive)
      target.postMessage({ id, source, asset: new URL(runtimeUrl, window.location.href).href }, '*')
    })
  }
}
