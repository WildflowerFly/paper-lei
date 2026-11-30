import { describe, expect, it, vi } from 'vitest'
import { renderMarkdown, RenderScheduler } from './markdown-renderer'

describe('markdown renderer', () => {
  it('renders Markdown and returns source line ranges', () => {
    const result = renderMarkdown('# 标题\n\n正文 **加粗**')
    expect(result.html).toContain(
      `<h1 id="标题" data-source-block="block-0" data-source-proof="${result.sourceProof}">`,
    )
    expect(result.html).toContain('<strong>加粗</strong>')
    expect(result.blocks[0]).toMatchObject({ fromLine: 0, toLineExclusive: 1 })
    expect(result.blocks[1]).toMatchObject({ fromLine: 2, toLineExclusive: 3 })
  })

  it('keeps ordinary line breaks as Markdown semantics and emits GFM tables', () => {
    const result = renderMarkdown('a\nb\n\n| a | b |\n| - | - |\n| 1 | 2 |')
    expect(result.html).toContain('a\nb')
    expect(result.html).toContain('<table>')
  })

  it('highlights labeled code and recognizable code without executing it', () => {
    const result = renderMarkdown(
      '```py\ndef run():\n    return "<script>"\n```\n\n```\n#include <stdio.h>\nint main() { return 0; }\n```\n\n```text\ndef plain():\n```',
    )
    expect(result.blocks.map((block) => block.highlightedLanguage)).toEqual([
      'python',
      'c',
      undefined,
    ])
    expect(result.html).toContain('hljs-keyword')
    expect(result.html).toContain('&lt;script&gt;')
    expect(result.html).not.toContain('<script>')
  })

  it('keeps content anchors across insertions and distinguishes duplicate blocks', () => {
    const source = '# Reading\n\n> Nested paragraph\n\nRepeated\n\nRepeated'
    const keys = (text: string) =>
      renderMarkdown(text).blocks.flatMap((block) => (block.scrollKey ? [block.scrollKey] : []))
    const original = keys(source)
    expect(original).toHaveLength(4)
    expect(new Set(original).size).toBe(original.length)
    expect(keys(`An inserted paragraph.\n\n${source}`).slice(1)).toEqual(original)
  })

  it('renders task lists, footnotes, links and deterministic heading anchors', () => {
    const result = renderMarkdown(
      '# Release notes\n\n## Release notes\n\n- [ ] Pending\n- [x] Done\n\nSee [docs](https://example.com).[^1]\n\n[^1]: Reference',
    )
    expect(result.html).toContain('id="release-notes"')
    expect(result.html).toContain('id="release-notes-2"')
    expect(result.html).toContain('task-list-item-checkbox')
    expect(result.html).toContain('disabled=""')
    expect(result.html).toContain('class="footnotes"')
    expect(result.html).toContain('href="https://example.com"')
  })
})

describe('RenderScheduler', () => {
  it('drops stale revisions and render epochs', async () => {
    const parser = Object.assign(
      (source: string) => Promise.resolve({ html: `<p>${source}</p>`, blocks: [] }),
      {
        dispose: vi.fn(),
      },
    )
    const scheduler = new RenderScheduler(parser, 1)
    const results: string[] = []
    scheduler.subscribe((result) => results.push(result.source))
    scheduler.schedule({ documentId: 'doc', revision: 1, source: 'old' })
    scheduler.schedule({ documentId: 'doc', revision: 2, source: 'new' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(results).toEqual(['new'])
    scheduler.invalidate()
    scheduler.schedule({ documentId: 'doc', revision: 3, source: 'epoch-old', renderEpoch: 0 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(results).toEqual(['new'])
    scheduler.dispose()
  })
})
