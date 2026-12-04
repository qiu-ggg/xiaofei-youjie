<script setup lang="ts">
withDefaults(
  defineProps<{
    label?: string;
    tone?: 'neutral' | 'light';
  }>(),
  { label: '演示数据', tone: 'neutral' },
);
</script>

<template>
  <span
    class="inline-flex items-center gap-1 rounded-full border px-2 py-[3px] text-[11px] leading-none tracking-wide"
    :class="tone === 'light' ? 'border-white/25 text-white/70' : 'border-line bg-white text-ink-faint'"
  >
    <span class="h-1 w-1 rounded-full" :class="tone === 'light' ? 'bg-white/60' : 'bg-ink-faint'" />
    {{ label }}
  </span>
</template>
