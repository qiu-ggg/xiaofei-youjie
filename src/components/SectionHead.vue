<script setup lang="ts">
withDefaults(
  defineProps<{
    eyebrow?: string;
    title: string;
    desc?: string;
    align?: 'left' | 'center';
  }>(),
  { align: 'left' },
);
</script>

<template>
  <div
    class="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"
    :class="align === 'center' ? 'sm:flex-col sm:items-center sm:text-center' : ''"
  >
    <div class="max-w-[620px]">
      <p v-if="eyebrow" class="eyebrow mb-2.5">{{ eyebrow }}</p>
      <h2 class="text-[24px] leading-[1.3] tracking-[-0.025em] sm:text-[28px]">{{ title }}</h2>
      <p v-if="desc" class="mt-2.5 text-[14px] leading-[1.7] text-ink-muted">{{ desc }}</p>
    </div>
    <div class="flex shrink-0 items-center gap-2">
      <slot name="action" />
    </div>
  </div>
</template>
