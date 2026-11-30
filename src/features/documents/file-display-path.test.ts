import { expect, it } from 'vitest'
import { fileDisplayPath, fileNameFromPath } from './file-display-path'

it('shows drive and UNC paths without their Windows extended-length prefix', () => {
  expect(fileDisplayPath(String.raw`\\?\C:\Development\笔记.md`)).toBe(
    String.raw`C:\Development\笔记.md`,
  )
  expect(fileDisplayPath(String.raw`\\?\UNC\server\share\笔记.md`)).toBe(
    String.raw`\\server\share\笔记.md`,
  )
  expect(fileDisplayPath('docs/notes.md')).toBe('docs/notes.md')
  const volumePath = String.raw`\\?\Volume{abcd}\notes.md`
  expect(fileDisplayPath(volumePath)).toBe(volumePath)
})

it('extracts filenames from Windows, POSIX, and sample paths', () => {
  expect(fileNameFromPath(String.raw`C:\Development\笔记.md`)).toBe('笔记.md')
  expect(fileNameFromPath(String.raw`\\server\share\notes.MARKDOWN`)).toBe('notes.MARKDOWN')
  expect(fileNameFromPath('docs/README.md')).toBe('README.md')
  expect(fileNameFromPath('notes.md')).toBe('notes.md')
})
