import type { Directive, DirectiveBinding } from 'vue';

type RevealEl = HTMLElement & { __revealDelay?: number };

let observer: IntersectionObserver | null = null;

function getObserver() {
  if (observer) return observer;
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const el = entry.target as RevealEl;
          el.classList.add('is-in');
          observer?.unobserve(el);
        }
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
  );
  return observer;
}

/**
 * v-reveal            → 位移 + 渐显
 * v-reveal="120"      → 延迟 120ms
 * v-reveal.soft="80"  → 仅渐显
 */
export const vReveal: Directive<RevealEl, number | undefined> = {
  mounted(el: RevealEl, binding: DirectiveBinding<number | undefined>) {
    el.classList.add(binding.modifiers.soft ? 'reveal-soft' : 'reveal');
    const delay = typeof binding.value === 'number' ? binding.value : 0;
    if (delay) el.style.setProperty('--reveal-delay', `${delay}ms`);
    el.__revealDelay = delay;

    // 首屏元素立即进入，避免闪烁
    getObserver().observe(el);
  },
  unmounted(el: RevealEl) {
    observer?.unobserve(el);
  },
};
