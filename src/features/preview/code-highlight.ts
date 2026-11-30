import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

const languages = {
  c: ['C', c, []],
  cpp: ['C++', cpp, ['c++']],
  csharp: ['C#', csharp, ['c#', 'cs']],
  python: ['Python', python, ['py']],
  javascript: ['JavaScript', javascript, ['js', 'jsx']],
  typescript: ['TypeScript', typescript, ['ts', 'tsx']],
  bash: ['Bash', bash, ['sh', 'shell', 'zsh']],
  powershell: ['PowerShell', powershell, ['ps', 'ps1', 'pwsh']],
  json: ['JSON', json, []],
  yaml: ['YAML', yaml, ['yml']],
  sql: ['SQL', sql, []],
  xml: ['HTML / XML', xml, ['html', 'svg']],
  css: ['CSS', css, []],
  rust: ['Rust', rust, ['rs']],
  go: ['Go', go, ['golang']],
  java: ['Java', java, []],
} as const

type SyntaxLanguage = keyof typeof languages
const aliases = new Map<string, SyntaxLanguage | 'text'>([
  ['text', 'text'],
  ['txt', 'text'],
  ['plain', 'text'],
  ['plaintext', 'text'],
  ['纯文本', 'text'],
])
for (const [id, [name, grammar, names]] of Object.entries(languages)) {
  hljs.registerLanguage(id, grammar)
  for (const alias of [id, name.toLowerCase(), ...names]) aliases.set(alias, id as SyntaxLanguage)
}

export const codeLanguages = [
  '自动识别',
  '纯文本',
  ...Object.values(languages).map(([name]) => name),
]

export function resolveCodeLanguage(value: string) {
  const input = value.trim().toLowerCase()
  return !input || input === 'auto' || input === '自动识别' ? '' : aliases.get(input)
}

export function formatCodeLanguage(language: string) {
  const id = resolveCodeLanguage(language)
  return id === 'text' ? '纯文本' : id ? languages[id][0] : language
}

function detectLanguage(code: string): SyntaxLanguage | undefined {
  if (/^\s*#\s*include\s*[<"]/m.test(code)) {
    return /\bstd::|#\s*include\s*<iostream>/.test(code) ? 'cpp' : 'c'
  }
  if (/^\s*(?:(?:async )?def\s+\w+\s*\([^\n]*\)\s*:|from\s+[\w.]+\s+import\s+\w+)/m.test(code))
    return 'python'
  if (/^\s*(?:interface\s+\w+\s*\{|(?:const|let)\s+\w+\s*:\s*\w+)/m.test(code)) return 'typescript'
  if (/^\s*(?:(?:const|let)\s+\w+\s*=|(?:async )?function\s+\w+\s*\(|console\.log\()/m.test(code))
    return 'javascript'
  if (/^\s*(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|CREATE\s+TABLE)\b/i.test(code)) return 'sql'
  if (/^#![^\n]*\b(?:sh|bash|zsh)\b|^\s*\b(?:git|npm|pnpm|sudo)\s+[\w-]+/m.test(code)) return 'bash'
  if (/^\s*(?:\$\w+\s*=|(?:Get|Set|New|Test|Write)-[A-Z]\w*\b)/m.test(code)) return 'powershell'
  if (/^\s*(?:\[|\{)/.test(code)) {
    try {
      JSON.parse(code)
      return 'json'
    } catch {
      return undefined
    }
  }
  return undefined
}

export function highlightCode(code: string, language: string) {
  if (code.length > 20_000) return undefined
  const explicit = resolveCodeLanguage(language)
  const id = explicit === '' ? detectLanguage(code) : explicit
  if (!id || id === 'text') return undefined
  return { language: id, html: hljs.highlight(code, { language: id, ignoreIllegals: true }).value }
}
