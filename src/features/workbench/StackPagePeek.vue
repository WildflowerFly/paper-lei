<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'
import UiIcon from '../../components/ui/UiIcon.vue'
import { createPreviewFrameDocument } from '../preview/render-safety'
import type { ThemePreference } from './settings'

const props = defineProps<{
  label: string
  side: 'start' | 'end'
  html: string
  text: string
  source: boolean
  theme: ThemePreference
  contentName?: string
  pathName?: string
}>()
defineEmits<{ select: [] }>()
const shell = createPreviewFrameDocument()
const frame = useTemplateRef('frame')

function update() {
  const document = frame.value?.contentDocument
  const article = document?.querySelector('article')
  if (!document || !article) return
  if (props.theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = props.theme
  if (article.innerHTML !== props.html) article.innerHTML = props.html
}

watch(() => [props.html, props.theme], update, { flush: 'post' })
</script>

<template>
  <div class="stack-page-peek" :class="`stack-page-peek-${side}`">
    <div class="peek-sheet" aria-hidden="true" inert>
      <span class="peek-path" :style="{ viewTransitionName: pathName }">
        <UiIcon name="file" /><span>{{ label }}</span>
      </span>
      <div class="peek-viewport" :style="{ viewTransitionName: contentName }">
        <pre v-if="source" class="peek-source">{{ text }}</pre>
        <iframe
          v-else
          ref="frame"
          title="相邻文档片段"
          sandbox="allow-same-origin"
          tabindex="-1"
          :srcdoc="shell"
          @load="update"
        />
      </div>
    </div>
    <button type="button" :aria-label="`展开 ${label}`" @click="$emit('select')" />
  </div>
</template>
