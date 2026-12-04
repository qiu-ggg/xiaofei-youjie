import { createRouter, createWebHashHistory } from 'vue-router';

/**
 * 智能体优先（2026-11-25）：打开应用直接进智能体（AssistantView）。
 * 发现页（HomeView，信息流布局不变）搬到 /home，仍可从导航到达；
 * 旧的 /assistant 链接保留重定向，站内旧链接与登录回跳不受影响。
 */
const routes = [
  { path: '/', name: 'assistant', component: () => import('@/views/AssistantView.vue') },
  { path: '/home', name: 'home', component: () => import('@/views/HomeView.vue') },
  { path: '/assistant', redirect: '/' },
  { path: '/cases', name: 'cases', component: () => import('@/views/CasesView.vue') },
  { path: '/cases/:id', name: 'case-detail', component: () => import('@/views/CaseDetailView.vue') },
  { path: '/legal', name: 'legal', component: () => import('@/views/LegalView.vue') },
  { path: '/publish', name: 'publish', component: () => import('@/views/PublishView.vue') },
  { path: '/posts/:id', name: 'post-detail', component: () => import('@/views/PostDetailView.vue') },
  { path: '/messages', name: 'messages', component: () => import('@/views/MessagesView.vue') },
  { path: '/messages/:id', name: 'message-chat', component: () => import('@/views/MessagesView.vue') },
  { path: '/profile', name: 'profile', component: () => import('@/views/ProfileView.vue') },
  { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior(to, from, saved) {
    if (saved) return saved;
    if (to.hash) return { el: to.hash, behavior: 'smooth', top: 88 };
    return { top: 0 };
  },
});

router.afterEach((to) => {
  const titles: Record<string, string> = {
    home: '消费有解 · 消费遇到问题，别让维权无从下手',
    cases: '维权案例 · 消费有解',
    'case-detail': '案例详情 · 消费有解',
    legal: '法律条文库 · 消费有解',
    assistant: 'AI 维权助手 · 消费有解',
    publish: '发布案例 · 消费有解',
    'post-detail': '用户分享 · 消费有解',
    messages: '私信 · 消费有解',
    'message-chat': '私信 · 消费有解',
    profile: '个人中心 · 消费有解',
    login: '登录 · 消费有解',
  };
  document.title = titles[String(to.name)] ?? '消费有解';
});

export default router;
