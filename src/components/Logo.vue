<script setup lang="ts">
withDefaults(defineProps<{ compact?: boolean; tone?: 'dark' | 'light' }>(), { tone: 'dark' });
</script>

<template>
  <span class="inline-flex items-center gap-2.5">
    <span class="relative inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-[9px]">
      <svg viewBox="0 0 32 32" class="h-8 w-8" aria-hidden="true">
        <defs>
          <linearGradient id="xy-logo-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#123B70" />
            <stop offset="58%" stop-color="#2563EB" />
            <stop offset="100%" stop-color="#3B82F6" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill="url(#xy-logo-grad)" />
        <path
          d="M9.2 16.9l4.1 4.1 9.5-9.8"
          fill="none"
          stroke="#fff"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle cx="24.4" cy="22.4" r="1.5" fill="#fff" fill-opacity="0.55" />
      </svg>
    </span>
    <span
      v-if="!compact"
      class="text-[17px] font-semibold tracking-[-0.02em]"
      :class="tone === 'light' ? 'text-white' : 'text-ink'"
    >
      消费<span :class="tone === 'light' ? 'text-brand-200' : 'text-brand'">有解</span>
    </span>
  </span>
</template>
