<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from '@/components/AppHeader.vue';
import AppFooter from '@/components/AppFooter.vue';
import MobileTabBar from '@/components/MobileTabBar.vue';

/** 智能体页（/）是全屏对话：窗口本身不滚动、底部导航在所有尺寸都显示，
 * 因此该页不出现页脚，主区高度固定为一屏。 */
const route = useRoute();
const isAgent = computed(() => route.path === '/');
</script>

<template>
  <a
    href="#main"
    class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-[13px] focus:shadow-lift"
  >
    跳到主要内容
  </a>

  <AppHeader />

  <main
    id="main"
    :class="
      isAgent
        ? 'h-[100dvh] overflow-hidden pb-[calc(60px+env(safe-area-inset-bottom))] pt-[68px]'
        : 'min-h-[60vh] pt-[68px]'
    "
  >
    <router-view v-slot="{ Component, route }">
      <transition name="route" mode="out-in">
        <component :is="Component" :key="route.path" />
      </transition>
    </router-view>
  </main>

  <div v-if="!isAgent" class="pb-[calc(60px+env(safe-area-inset-bottom))]">
    <AppFooter />
  </div>

  <MobileTabBar />
</template>
