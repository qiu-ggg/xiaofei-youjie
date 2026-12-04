<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    value: number;
    suffix?: string;
    duration?: number;
  }>(),
  { suffix: '', duration: 1400 },
);

const root = ref<HTMLElement | null>(null);
const display = ref(0);
let started = false;
let raf = 0;

function run() {
  if (started) return;
  started = true;
  const start = performance.now();
  const from = 0;
  const to = props.value;
  const dur = props.duration;

  const tick = (now: number) => {
    const p = Math.min(1, Math.max(0, (now - start) / dur));
    // easeOutExpo
    const eased = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
    display.value = Math.round(from + (to - from) * eased);
    if (p < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

let io: IntersectionObserver | null = null;
onMounted(() => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) {
    display.value = props.value;
    return;
  }
  io = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting) {
        run();
        io?.disconnect();
      }
    },
    { threshold: 0.4 },
  );
  if (root.value) io.observe(root.value);
});

onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  io?.disconnect();
});
</script>

<template>
  <span ref="root" class="tabular">{{ display.toLocaleString('en-US') }}{{ suffix }}</span>
</template>
