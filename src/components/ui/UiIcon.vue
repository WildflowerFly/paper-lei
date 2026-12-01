<script setup lang="ts">
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCode,
  IconDeviceFloppy,
  IconEye,
  IconFile,
  IconFileDescription,
  IconFolderFilled,
  IconHistory,
  IconLayoutColumns,
  IconLayoutSidebar,
  IconMoon,
  IconPlus,
  IconRefresh,
  IconStack2,
  IconStar,
  IconStarFilled,
  IconSun,
  IconUpload,
  IconX,
} from '@tabler/icons-vue'

const icons = {
  navigation: IconLayoutSidebar,
  save: IconDeviceFloppy,
  export: IconUpload,
  moon: IconMoon,
  sun: IconSun,
  chevron: IconChevronDown,
  next: IconChevronRight,
  file: IconFile,
  document: IconFileDescription,
  folder: IconFolderFilled,
  history: IconHistory,
  refresh: IconRefresh,
  star: IconStar,
  starFilled: IconStarFilled,
  stack: IconStack2,
  split: IconLayoutColumns,
  preview: IconEye,
  source: IconCode,
  close: IconX,
  plus: IconPlus,
  check: IconCheck,
}

defineProps<{ name: keyof typeof icons }>()
</script>

<template>
  <component
    :is="icons[name]"
    class="ui-icon"
    :size="18"
    stroke="1.65"
    aria-hidden="true"
    focusable="false"
  />
</template>
