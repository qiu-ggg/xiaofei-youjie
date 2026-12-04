<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { Share2 } from 'lucide-vue-next';
import Logo from './Logo.vue';
import { useShare } from '@/composables/useShare';

const { share, shareClicks, toast } = useShare();

type FooterLink = { label: string; to?: string; href?: string };

const groups: { title: string; links: FooterLink[] }[] = [
  {
    title: '产品',
    links: [
      { label: '维权案例', to: '/cases' },
      { label: 'AI 维权助手', to: '/' },
      { label: '发布案例', to: '/publish' },
    ],
  },
  {
    title: '资源',
    links: [
      { label: '维权指南', to: '/cases' },
      { label: '法律条文库', to: '/legal' },
      { label: '投诉渠道', to: '/cases' },
      { label: '文本版（供 AI 读取）', href: 'read/' },
    ],
  },
  {
    title: '关于',
    links: [
      { label: '关于我们', to: '/' },
      { label: '服务条款', to: '/' },
      { label: '隐私政策', to: '/' },
    ],
  },
];</script>

<template>
  <footer class="mt-24 border-t border-line bg-white">
    <div class="page-wrap py-14">
      <div class="grid gap-10 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div class="min-w-0">
          <Logo />
          <p class="mt-4 max-w-[260px] text-[13.5px] leading-relaxed text-ink-muted">
            让每一次消费经验，都成为解决问题的力量。看看相似经历，找到有效方法。
          </p>
          <p class="mt-6 text-[12px] leading-relaxed text-ink-faint">
            案例来自中消协及地方消协、消保委公开案例，法条来自官方公开文本。内容仅供参考，不构成法律意见。
          </p>
          <div class="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              class="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-line bg-white px-3.5 text-[13px] font-medium text-ink transition-colors hover:border-brand-200 hover:text-brand-700"
              @click="share"
            >
              <Share2 :size="15" /> 分享本站
            </button>
            <span class="text-[12px] text-ink-faint">本站已被分享 {{ shareClicks }} 次（本机统计）</span>
          </div>
          <p v-if="toast" role="status" class="mt-2 text-[12.5px] text-brand-700">{{ toast }}</p>
        </div>

        <div v-for="group in groups" :key="group.title" class="min-w-0">
          <h3 class="text-[13px] font-semibold text-ink">{{ group.title }}</h3>
          <ul class="mt-3.5 space-y-2.5">
            <li v-for="link in group.links" :key="link.label">
              <a
                v-if="link.href"
                :href="link.href"
                class="inline-block py-1 text-[13.5px] text-ink-muted transition-colors hover:text-brand"
              >
                {{ link.label }}
              </a>
              <RouterLink
                v-else
                :to="link.to || '/'"
                class="inline-block py-1 text-[13.5px] text-ink-muted transition-colors hover:text-brand"
              >
                {{ link.label }}
              </RouterLink>
            </li>
          </ul>
        </div>
      </div>

      <div class="mt-12 flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p class="text-[12.5px] text-ink-faint">© 2026 消费有解</p>
        <p class="text-[12.5px] text-ink-faint">理性维权 · 依法维权 · 保留证据</p>
      </div>
    </div>
  </footer>
</template>
