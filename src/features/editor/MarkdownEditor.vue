<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import type { EditorRegistry } from './editor-registry'

const props = withDefaults(
  defineProps<{
    registry: EditorRegistry
    documentId: string
    secondary?: boolean
    lineWrapping?: boolean
    fontSize?: number
  }>(),
  { lineWrapping: true, fontSize: 14 },
)

const host = useTemplateRef('host')

function activate() {
  if (!host.value) return
  if (props.secondary) props.registry.activateSecondary(props.documentId, host.value, props)
  else props.registry.activate(props.documentId, host.value, props)
}

onMounted(activate)
watch(() => props.documentId, activate, { flush: props.secondary ? 'post' : 'pre' })
watch(
  () => [props.lineWrapping, props.fontSize],
  () => (props.secondary ? activate() : props.registry.updateOptions(props)),
)
onBeforeUnmount(() =>
  props.secondary ? props.registry.destroySecondary() : props.registry.destroy(),
)
</script>

<template>
  <div ref="host" class="markdown-editor" aria-label="源码编辑器" />
</template>
