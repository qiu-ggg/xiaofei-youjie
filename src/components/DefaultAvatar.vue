<script setup lang="ts">
withDefaults(defineProps<{ size?: number; label?: string }>(), {
  size: 28,
  label: '默认头像',
});
</script>

<template>
  <span
    class="inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#F0F1F3] ring-1 ring-black/[0.04]"
    :style="{ width: `${size}px`, height: `${size}px` }"
    role="img"
    :aria-label="label"
  >
    <svg :width="size" :height="size" viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" fill="#F0F1F3" />
      <circle cx="20" cy="15" r="6.1" fill="#C9CCD1" />
      <path d="M20 23.1c-6.4 0-11.3 4-11.3 9v7.9h22.6V32c0-5-4.9-8.9-11.3-8.9Z" fill="#C9CCD1" />
    </svg>
  </span>
</template>
