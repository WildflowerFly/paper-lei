<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import UiIcon from '../../components/ui/UiIcon.vue'
import type { FolderEntry, OpenFolder } from '../../platform/tauri/file-ipc'

const props = defineProps<{
  folder: OpenFolder
  loadEntries: (relativePath: string) => Promise<FolderEntry[]>
  activePath?: string
  documentFolder?: boolean
}>()
const emit = defineEmits<{ open: [string]; error: [unknown] }>()
const children = ref(new Map([['', props.folder.entries]]))
const expanded = ref(new Set<string>())
const loading = ref(new Set<string>())
watch(
  () => props.folder.entries,
  (entries) => children.value.set('', entries),
)
const rows = computed(() => {
  const result: (FolderEntry & { path: string; depth: number })[] = []
  function append(parent: string, depth: number) {
    for (const entry of children.value.get(parent) ?? []) {
      const path = parent ? `${parent}/${entry.name}` : entry.name
      result.push({ ...entry, path, depth })
      if (expanded.value.has(path)) append(path, depth + 1)
    }
  }
  append('', 0)
  return result
})

async function toggle(path: string) {
  if (expanded.value.delete(path)) return
  expanded.value.add(path)
  if (children.value.has(path) || loading.value.has(path)) return
  loading.value.add(path)
  try {
    children.value.set(path, await props.loadEntries(path))
  } catch (error) {
    expanded.value.delete(path)
    emit('error', error)
  } finally {
    loading.value.delete(path)
  }
}

async function refresh() {
  if (loading.value.size) return
  loading.value.add('')
  try {
    children.value = new Map([['', await props.loadEntries('')]])
    expanded.value.clear()
  } catch (error) {
    emit('error', error)
  } finally {
    loading.value.delete('')
  }
}
</script>

<template>
  <section :aria-label="`${documentFolder ? '当前文档文件夹' : '工作区'}：${folder.name}`">
    <div class="nav-section-title workspace-title">
      <UiIcon name="folder" />
      <span :title="folder.name">{{ folder.name }}</span>
      <button
        class="document-action"
        type="button"
        aria-label="刷新文件夹"
        title="刷新文件夹"
        :disabled="loading.size > 0"
        @click="refresh"
      >
        <UiIcon name="refresh" />
      </button>
    </div>
    <p v-if="!rows.length" class="nav-empty">此文件夹没有可打开的 Markdown 文件</p>
    <button
      v-for="row in rows"
      :key="row.path"
      type="button"
      :class="[
        row.isDirectory ? 'folder-entry' : 'file-entry',
        { selected: activePath === row.path },
      ]"
      :style="{ paddingInlineStart: `${(row.isDirectory ? 11 : 26) + row.depth * 14}px` }"
      :aria-expanded="row.isDirectory ? expanded.has(row.path) : undefined"
      :aria-busy="loading.has(row.path) || undefined"
      :disabled="loading.has('')"
      :title="row.path"
      @click="row.isDirectory ? toggle(row.path) : emit('open', row.path)"
    >
      <UiIcon :name="row.isDirectory ? 'folder' : 'file'" />
      <span class="file-entry-text">{{ row.name }}</span>
      <UiIcon v-if="row.isDirectory" name="chevron" />
    </button>
  </section>
</template>
