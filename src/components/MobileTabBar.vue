<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { Compass, MessageSquare, User } from 'lucide-vue-next';
import AiMark from './AiMark.vue';

/**
 * 底部导航（2026-11-25）：AI 入口只有中央的 Ai 品牌按钮（/），不再另设
 * “智能体”页签；左侧是发现页（信息流，/home），右侧是私信与我的。
 * 中央 Ai 按钮用邱帅手绘稿的 Ai 标记。登录页隐藏。
 */
const route = useRoute();

const leftTabs = [
  { to: '/home', label: '发现', icon: Compass },
];
const rightTabs = [
  { to: '/messages', label: '私信', icon: MessageSquare },
  { to: '/profile', label: '我的', icon: User },
];

const hidden = computed(() => route.path === '/login');
const aiActive = computed(() => route.path === '/');

function isActive(to: string) {
  if (to === '/') return route.path === '/';
  if (to === '/home') {
    return route.path === '/home' || route.path.startsWith('/cases') || route.path.startsWith('/posts');
  }
  return route.path.startsWith(to);
}
</script>

<template>
  <nav
    v-if="!hidden"
    class="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 backdrop-blur-xl"
    style="padding-bottom: calc(env(safe-area-inset-bottom) + 4px)"
    aria-label="主导航"
  >
    <div class="mx-auto flex h-[56px] max-w-[520px] items-stretch">
      <RouterLink
        v-for="tab in leftTabs"
        :key="tab.to"
        :to="tab.to"
        class="flex flex-1 flex-col items-center justify-center gap-1 transition-colors duration-200 active:scale-[0.97]"
        :class="isActive(tab.to) ? 'text-brand' : 'text-ink-faint'"
        :aria-current="isActive(tab.to) ? 'page' : undefined"
      >
        <span class="grid h-8 w-[46px] place-items-center rounded-[10px] transition-all duration-300">
          <component :is="tab.icon" :size="20" :stroke-width="isActive(tab.to) ? 2.2 : 1.8" />
        </span>
        <span class="text-[10.5px] leading-none" :class="isActive(tab.to) ? 'font-medium' : ''">{{ tab.label }}</span>
      </RouterLink>

      <!-- 中央 Ai 品牌按钮：邱帅手绘稿的 Ai 标记，进智能体 -->
      <RouterLink
        to="/"
        class="flex flex-1 flex-col items-center justify-center gap-1 transition-colors duration-200 active:scale-[0.97]"
        :class="aiActive ? 'text-brand' : 'text-ink-faint'"
        :aria-current="aiActive ? 'page' : undefined"
        aria-label="AI 智能体"
      >
        <span class="grid h-8 w-[46px] place-items-center">
          <AiMark :size="30" :radius="10" />
        </span>
        <span class="text-[10.5px] leading-none" :class="aiActive ? 'font-medium' : ''">AI</span>
      </RouterLink>

      <RouterLink
        v-for="tab in rightTabs"
        :key="tab.to"
        :to="tab.to"
        class="flex flex-1 flex-col items-center justify-center gap-1 transition-colors duration-200 active:scale-[0.97]"
        :class="isActive(tab.to) ? 'text-brand' : 'text-ink-faint'"
        :aria-current="isActive(tab.to) ? 'page' : undefined"
      >
        <span class="grid h-8 w-[46px] place-items-center rounded-[10px] transition-all duration-300">
          <component :is="tab.icon" :size="20" :stroke-width="isActive(tab.to) ? 2.2 : 1.8" />
        </span>
        <span class="text-[10.5px] leading-none" :class="isActive(tab.to) ? 'font-medium' : ''">{{ tab.label }}</span>
      </RouterLink>
    </div>
  </nav>
</template>
