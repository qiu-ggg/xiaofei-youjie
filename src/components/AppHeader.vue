<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { User, LogOut, MessageSquare } from 'lucide-vue-next';
import Logo from './Logo.vue';
import DefaultAvatar from './DefaultAvatar.vue';
import { useAuth } from '@/composables/useAuth';

const route = useRoute();
const { authed, user, logout } = useAuth();

const scrolled = ref(false);
const isLoginPage = computed(() => route.path === '/login');
const userMenu = ref(false);

const links = [
  { to: '/home', label: '首页' },
  { to: '/cases', label: '维权案例' },
  { to: '/legal', label: '法律条文库' },
  { to: '/', label: 'AI 维权助手' },
  { to: '/publish', label: '发布案例' },
  { to: '/messages', label: '私信' },
];

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    scrolled.value = window.scrollY > 8;
    ticking = false;
  });
}

function isActive(path: string) {
  if (path === '/') return route.path === '/';
  if (path === '/cases') return route.path.startsWith('/cases');
  return route.path === path;
}

watch(
  () => route.fullPath,
  () => {
    userMenu.value = false;
  },
);

onMounted(() => {
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
});
onBeforeUnmount(() => window.removeEventListener('scroll', onScroll));
</script>

<template>
  <header
    class="fixed inset-x-0 top-0 z-50 transition-[background-color,border-color,box-shadow,backdrop-filter] duration-500 ease-out-quart"
    :class="
      scrolled
        ? 'border-b border-line/90 bg-white/78 shadow-[0_1px_2px_rgba(18,59,112,0.04)] backdrop-blur-xl'
        : 'border-b border-transparent bg-transparent'
    "
  >
    <div class="page-wrap flex h-[68px] items-center justify-between gap-3">
      <RouterLink to="/" class="shrink-0" aria-label="消费有解 首页">
        <Logo />
      </RouterLink>

      <nav class="hidden items-center gap-0.5 lg:flex">
        <RouterLink
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          class="nav-link"
          :class="{ 'is-active': isActive(link.to) }"
        >
          {{ link.label }}
        </RouterLink>
      </nav>

      <div class="flex items-center gap-2">
        <template v-if="!authed && !isLoginPage">
          <RouterLink
            to="/login"
            class="inline-flex min-h-[44px] items-center px-2 text-[13.5px] text-ink-muted transition-colors hover:text-ink sm:text-[14px]"
          >
            登录
          </RouterLink>
          <RouterLink to="/login" class="btn-primary hidden !min-h-[38px] !px-4 !text-[13px] sm:inline-flex">
            免费注册
          </RouterLink>
        </template>

        <div v-else-if="authed" class="relative">
          <button
            class="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white transition-all hover:border-brand-200 hover:shadow-sm sm:w-auto sm:justify-start sm:gap-2 sm:pl-1 sm:pr-2.5"
            :aria-label="`当前登录：${user.name}`"
            @click="userMenu = !userMenu"
          >
            <DefaultAvatar :size="28" :label="`${user.name} 的头像`" />
            <span class="hidden text-[13px] text-ink sm:inline">{{ user.name }}</span>
          </button>
          <transition
            enter-active-class="transition duration-200 ease-out-quart"
            enter-from-class="opacity-0 -translate-y-1"
            leave-active-class="transition duration-150"
            leave-to-class="opacity-0"
          >
            <div
              v-if="userMenu"
              class="absolute right-0 top-11 w-52 overflow-hidden rounded-xl border border-line bg-white p-1.5 shadow-float"
            >
              <div class="flex items-center gap-2.5 border-b border-line/80 px-2.5 pb-2.5 pt-2">
                <DefaultAvatar :size="32" :label="`${user.name} 的头像`" />
                <div class="min-w-0 leading-tight">
                  <p class="truncate text-[13px] font-medium text-ink">{{ user.name }}</p>
                  <p class="mt-0.5 text-[11px] text-ink-faint">{{ user.plan }}</p>
                </div>
              </div>
              <RouterLink
                to="/profile"
                class="flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <User :size="15" /> 个人中心
              </RouterLink>
              <RouterLink
                to="/messages"
                class="flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <MessageSquare :size="15" /> 私信
              </RouterLink>
              <button
                class="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[13.5px] text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
                @click="logout"
              >
                <LogOut :size="15" /> 退出登录
              </button>
            </div>
          </transition>
        </div>
      </div>
    </div>
  </header>
</template>
