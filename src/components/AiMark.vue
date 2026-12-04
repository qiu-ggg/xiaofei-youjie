<script setup lang="ts">
/**
 * 消费有解 · Ai 品牌标记（邱帅手绘稿的定制图标）
 *
 * 蓝色渐变圆角底 + 白色手绘 "Ai" 线条：A 为两笔斜线加弧线横杠，
 * i 的点是一枚小十字。SVG 路径取自 public/design-v3.html 第 427 行，
 * 原样复用，只做等比缩放——改路径前请先确认是邱帅的手绘稿版本。
 */
withDefaults(defineProps<{ size?: number; radius?: number }>(), { size: 32, radius: 9 });
</script>

<template>
  <span
    class="ai-mark"
    :style="{ width: `${size}px`, height: `${size}px`, borderRadius: `${radius}px` }"
    aria-hidden="true"
  >
    <svg viewBox="0 0 34 26" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6.18 22 L14.56 6 L17.18 22" stroke-width="2.3" />
      <path d="M9.37 16.5 Q12.8 15.2 15.97 16.5" stroke-width="2.1" />
      <path d="M23.89 12.5 L22.18 22" stroke-width="2.3" />
      <circle cx="24.88" cy="7" r="3" stroke-width="1.7" />
      <path d="M24.88 5.3 L24.88 8.7 M23.18 7 L26.58 7" stroke-width="1.5" />
    </svg>
  </span>
</template>

<style scoped>
.ai-mark {
  display: inline-grid;
  place-items: center;
  flex: none;
  background: linear-gradient(135deg, #123b70 0%, #2563eb 58%, #3b82f6 100%);
  box-shadow: 0 2px 8px -2px rgba(37, 99, 235, 0.45);
}
.ai-mark svg {
  width: 68%;
  height: auto;
}
</style>
