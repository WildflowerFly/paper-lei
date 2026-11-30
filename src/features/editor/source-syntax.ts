import { cssLanguage } from '@codemirror/lang-css'
import { htmlLanguage } from '@codemirror/lang-html'
import {
  javascriptLanguage,
  jsxLanguage,
  tsxLanguage,
  typescriptLanguage,
} from '@codemirror/lang-javascript'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting, type Language } from '@codemirror/language'
import { Tag, styleTags, tags } from '@lezer/highlight'

const headingMark = Tag.define(tags.processingInstruction)
const fenceMark = Tag.define(tags.processingInstruction)
const tableMark = Tag.define(tags.processingInstruction)
const nestedLanguages = new Map<string, Language>([
  ['js', javascriptLanguage],
  ['javascript', javascriptLanguage],
  ['jsx', jsxLanguage],
  ['ts', typescriptLanguage],
  ['typescript', typescriptLanguage],
  ['tsx', tsxLanguage],
  ['css', cssLanguage],
  ['html', htmlLanguage],
  ['md', markdownLanguage],
  ['markdown', markdownLanguage],
])

export function getSourceCodeLanguage(name: string) {
  return nestedLanguages.get(name.trim().toLowerCase()) ?? null
}

export const sourceHighlightStyle = HighlightStyle.define([
  { tag: tags.processingInstruction, class: 'syntax-mark' },
  { tag: tags.heading, class: 'syntax-heading' },
  { tag: headingMark, class: 'syntax-heading' },
  { tag: fenceMark, class: 'syntax-fence' },
  { tag: tableMark, class: 'syntax-mark' },
  { tag: tags.link, class: 'syntax-link' },
  { tag: [tags.url, tags.labelName], class: 'syntax-url' },
  { tag: [tags.monospace, tags.string, tags.regexp], class: 'syntax-string' },
  { tag: tags.keyword, class: 'syntax-keyword' },
  { tag: [tags.controlKeyword, tags.moduleKeyword], class: 'syntax-control' },
  { tag: [tags.number, tags.atom, tags.bool], class: 'syntax-number' },
  { tag: [tags.typeName, tags.className, tags.namespace], class: 'syntax-type' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    class: 'syntax-function',
  },
  { tag: [tags.propertyName, tags.attributeName, tags.variableName], class: 'syntax-name' },
  { tag: tags.tagName, class: 'syntax-tag' },
  { tag: [tags.comment, tags.quote], class: 'syntax-comment' },
  { tag: tags.meta, class: 'syntax-mark' },
  { tag: tags.strong, class: 'syntax-strong' },
  { tag: tags.emphasis, class: 'syntax-emphasis' },
  { tag: tags.strikethrough, class: 'syntax-strike' },
  { tag: tags.invalid, class: 'syntax-invalid' },
])

export const markdownSourceSyntax = [
  markdown({
    base: markdownLanguage,
    codeLanguages: getSourceCodeLanguage,
    extensions: {
      props: [
        styleTags({
          HeaderMark: headingMark,
          'FencedCode/CodeMark FencedCode/CodeInfo': fenceMark,
          TableDelimiter: tableMark,
        }),
      ],
    },
  }),
  syntaxHighlighting(sourceHighlightStyle),
]
