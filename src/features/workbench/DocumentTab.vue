<script setup lang="ts">
import UiIcon from '../../components/ui/UiIcon.vue'

defineProps<{
  buttonId: string
  label: string
  path?: string
  selected: boolean
  focusable: boolean
  modified: boolean
  stacked?: boolean
}>()
defineEmits<{ select: []; close: []; navigate: [event: KeyboardEvent] }>()
</script>

<template>
  <div class="document-tab" :class="{ selected }">
    <button
      :id="buttonId"
      class="document-tab-select"
      type="button"
      role="tab"
      :tabindex="focusable ? 0 : -1"
      :aria-selected="selected"
      :title="path ?? label"
      @click="$emit('select')"
      @keydown="$emit('navigate', $event)"
    >
      <UiIcon v-if="stacked" name="file" />
      <span v-if="modified" class="document-tab-dirty" aria-label="未保存">●</span>
      <span class="document-tab-label">{{ label }}</span>
    </button>
    <button
      class="tab-close"
      type="button"
      aria-label="关闭标签"
      :title="`关闭 ${label}`"
      @click="$emit('close')"
    >
      <UiIcon name="close" />
    </button>
  </div>
</template>
