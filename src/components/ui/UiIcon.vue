<script setup lang="ts">
defineProps<{
  name:
    | 'navigation'
    | 'save'
    | 'export'
    | 'settings'
    | 'moon'
    | 'sun'
    | 'chevron'
    | 'file'
    | 'folder'
    | 'history'
    | 'star'
}>()
</script>

<template>
  <svg
    class="ui-icon"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <g v-if="name === 'navigation'">
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="M9 4.5v15" />
    </g>
    <path
      v-else-if="name === 'save'"
      d="M5 3.5h11l4.5 4.5V18a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V5A1.5 1.5 0 0 1 5 3.5ZM8 3.5V9h7V3.5M8 20.5V15h8v5.5"
    />
    <path
      v-else-if="name === 'export'"
      d="M12 14V3.5m-4 4 4-4 4 4M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"
    />
    <g v-else-if="name === 'settings'">
      <path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h2m4 0h10" />
      <circle cx="11" cy="6" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="8" cy="18" r="2" />
    </g>
    <path
      v-else-if="name === 'moon'"
      d="M20.3 15.1A8.5 8.5 0 0 1 8.9 3.7a8.5 8.5 0 1 0 11.4 11.4Z"
    />
    <g v-else-if="name === 'sun'">
      <circle cx="12" cy="12" r="4" />
      <path
        d="M12 2.5v2m0 15v2m-9.5-9.5h2m15 0h2M5.3 5.3l1.4 1.4m10.6 10.6 1.4 1.4m0-13.4-1.4 1.4M6.7 17.3l-1.4 1.4"
      />
    </g>
    <path v-else-if="name === 'chevron'" d="m6 9 6 6 6-6" />
    <g v-else-if="name === 'file'">
      <path
        d="M7 3.5h6.5l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5ZM13.5 3.5V8H18M9 12h5.5M9 16h5.5"
      />
    </g>
    <path
      v-else-if="name === 'folder'"
      d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
      fill="currentColor"
    />
    <path v-else-if="name === 'history'" d="M4 5v5h5M4.5 9.5A8 8 0 1 1 5 16m7-8v4l3 2" />
    <path
      v-else-if="name === 'star'"
      d="m12 3.5 2.6 5.3 5.9.9-4.3 4.2 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.2 5.9-.9L12 3.5Z"
    />
  </svg>
</template>
