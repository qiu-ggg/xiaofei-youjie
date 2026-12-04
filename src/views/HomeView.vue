<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import {
  ArrowRight,
  ArrowUpRight,
  ShieldCheck,
  Smartphone,
  CreditCard,
  GraduationCap,
  Hammer,
  Plane,
  UtensilsCrossed,
  Shirt,
  CarFront,
  MessageSquare,
  Flame,
  Quote,
  Scale,
  Package,
  Share2,
  X,
} from 'lucide-vue-next';
import HeroSearch from '@/components/HeroSearch.vue';
import ClaimCalculator from '@/components/ClaimCalculator.vue';
import RecoveryWall from '@/components/RecoveryWall.vue';
import SectionHead from '@/components/SectionHead.vue';
import CaseCard from '@/components/CaseCard.vue';
import StatCounter from '@/components/StatCounter.vue';
import {
  cases,
  allCategories,
  categoryCaseSum,
  dataStats,
  trendingKeywords,
  selectFeatured,
  selectLatest,
  selectSolved,
  outcomeKind,
} from '@/data/cases';
import { kbStats } from '@/data/kb';
import { useShare } from '@/composables/useShare';

const { incomingShareCode, toast, share } = useShare();
const showShareBanner = ref(true);

const hero = ref<HTMLElement | null>(null);
const mx = ref(0);
const my = ref(0);
const scrollY = ref(0);
let ticking = false;
let reduce = false;

function onPointer(e: PointerEvent) {
  if (reduce || !hero.value) return;
  const r = hero.value.getBoundingClientRect();
  mx.value = (e.clientX - r.left) / r.width - 0.5;
  my.value = (e.clientY - r.top) / r.height - 0.5;
}

function onScroll() {
  if (reduce) return;
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    scrollY.value = window.scrollY;
    ticking = false;
  });
}

onMounted(() => {
  reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;
  hero.value?.addEventListener('pointermove', onPointer);
  window.addEventListener('scroll', onScroll, { passive: true });
});

onBeforeUnmount(() => {
  hero.value?.removeEventListener('pointermove', onPointer);
  window.removeEventListener('scroll', onScroll);
});

/**
 * 首页三区去重规则（详见 src/data/cases.ts 顶部注释）：
 * 热门 6 张：qualityScore 降序 → 发布时间降序 → id 升序；
 * 最近 5 条：按发布时间取未在热门中出现过的；
 * 已有结果 3 条：取剩余案例中 outcome 明确含赔偿/退款/换新/返还的，
 *   不足时从已展示过的里补齐并标注「同时入选热门」。
 */
const featuredCards = computed(() => selectFeatured(cases, 6));
const featuredIds = computed(() => new Set(featuredCards.value.map((c) => c.id)));
const latest = computed(() => selectLatest(cases, featuredIds.value, 5));
const latestIds = computed(() => new Set([...featuredIds.value, ...latest.value.map((c) => c.id)]));
const solved = computed(() => selectSolved(cases, latestIds.value, 3));

/** 首页最新动态：按发布时间取最新的一条真实案例，显示在 hero 的搜索框下方。 */
const newestCase = computed(
  () => [...cases].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))[0],
);

const outcomeBadgeClass: Record<string, string> = {
  赔偿: 'border-amber-100 bg-amber-50 text-amber-800',
  退款: 'border-emerald-100 bg-emerald-50 text-emerald-700',
  换新: 'border-sky-100 bg-sky-50 text-sky-800',
  返还: 'border-violet-100 bg-violet-50 text-violet-800',
  其他: 'border-emerald-100 bg-emerald-50 text-emerald-700',
};

const catIcons = {
  digital: Smartphone,
  prepaid: CreditCard,
  education: GraduationCap,
  home: Hammer,
  travel: Plane,
  food: UtensilsCrossed,
  apparel: Shirt,
  auto: CarFront,
  other: Package,
} as const;

const heroStyle = computed(() => ({
  '--mx': `${mx.value * 10}px`,
  '--my': `${my.value * 8}px`,
  '--sy': `${scrollY.value * 0.05}px`,
}));
</script>

<template>
  <div>
    <!-- ============ HERO ============ -->
    <section
      ref="hero"
      class="relative isolate overflow-hidden border-b border-line/70 bg-white"
      :style="heroStyle"
    >
      <!-- 背景层 -->
      <div class="pointer-events-none absolute inset-0 -z-10">
        <div class="absolute inset-0 bg-[linear-gradient(180deg,#FFFFFF_0%,#FBFDFF_58%,#F6F9FE_100%)]" />
        <div
          class="hairline-grid absolute inset-0 opacity-70"
          style="
            mask-image: radial-gradient(120% 80% at 50% 8%, #000 12%, transparent 72%);
            -webkit-mask-image: radial-gradient(120% 80% at 50% 8%, #000 12%, transparent 72%);
          "
        />
        <div
          class="absolute -left-[12%] top-[-14%] h-[560px] w-[560px] rounded-full bg-[radial-gradient(circle_at_center,rgba(96,165,250,0.22),rgba(96,165,250,0)_66%)] blur-[8px] animate-drift-a"
          :style="{ transform: 'translate3d(var(--mx), calc(var(--my) + var(--sy)), 0)' }"
        />
        <div
          class="absolute right-[-10%] top-[4%] h-[520px] w-[520px] rounded-full bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.16),rgba(37,99,235,0)_68%)] blur-[10px] animate-drift-b"
          :style="{ transform: 'translate3d(calc(var(--mx) * -1), calc(var(--my) * -1 + var(--sy) * 0.6), 0)' }"
        />
        <div class="absolute left-1/2 top-[64%] h-[380px] w-[760px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(191,219,254,0.35),rgba(191,219,254,0)_70%)]" />

        <!-- 细线装饰 -->
        <svg class="absolute inset-x-0 top-0 h-full w-full opacity-[0.5]" aria-hidden="true">
          <defs>
            <linearGradient id="hero-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#BFDBFE" stop-opacity="0" />
              <stop offset="50%" stop-color="#93C5FD" stop-opacity="0.55" />
              <stop offset="100%" stop-color="#BFDBFE" stop-opacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" y1="132" x2="100%" y2="132" stroke="url(#hero-line)" stroke-width="1" />
          <line x1="0" y1="520" x2="100%" y2="520" stroke="url(#hero-line)" stroke-width="1" />
        </svg>
      </div>

      <div class="page-wrap pt-16 pb-14 sm:pt-20 sm:pb-16">
        <div class="mx-auto max-w-[860px] text-center">
          <div
            v-reveal
            class="mx-auto mb-6 inline-flex items-center gap-2 rounded-full border border-line bg-white/80 py-1.5 pl-2 pr-3 text-[12.5px] text-ink-muted backdrop-blur"
          >
            <span class="inline-flex h-5 items-center gap-1 rounded-full bg-brand-50 px-2 text-[11.5px] font-medium text-brand-700">
              <ShieldCheck :size="12" /> 消费维权社区
            </span>
            <span class="hidden sm:inline">{{ kbStats.cases }} 个官方案例 · {{ kbStats.legal }} 条现行法条</span>
            <span class="sm:hidden">{{ kbStats.cases }} 个案例 · {{ kbStats.legal }} 条法条</span>
          </div>

          <h1
            v-reveal="60"
            class="text-[30px] font-semibold leading-[1.18] tracking-[-0.03em] text-ink sm:text-[46px] lg:text-[54px]"
          >
            消费遇到问题，<br />
            <span class="text-gradient-blue">别让维权无从下手。</span>
          </h1>

          <p v-reveal="120" class="mx-auto mt-6 max-w-[600px] text-[15px] leading-[1.8] text-ink-muted sm:text-[16.5px]">
            看看相似经历，找到有效方法。<br class="hidden sm:block" />
            让每一次消费经验，都成为解决问题的力量。
          </p>

          <!-- 一个主按钮 + 首页 AI 输入（第三轮新增 idea #1）：先行动，再看案例 -->
          <div v-reveal="150" class="mx-auto mt-8 max-w-[700px]">
            <RouterLink
              to="/assistant"
              class="btn-primary mx-auto flex min-h-[52px] w-full items-center justify-center gap-2 text-[15px] sm:w-auto sm:px-12"
            >
              开始维权 <ArrowRight :size="17" />
            </RouterLink>
            <p class="mt-2.5 text-[12px] text-ink-faint">不用注册，先描述问题，免费看诊断结果</p>
          </div>

          <div v-reveal="180" class="mx-auto mt-6 max-w-[700px]">
            <HeroSearch />
          </div>

          <!-- 最新动态：真实案例动态就是 hero 的一部分 -->
          <div v-if="newestCase" v-reveal="210" class="mx-auto mt-5 flex max-w-[700px] justify-center">
            <RouterLink
              :to="`/cases/${newestCase.id}`"
              class="group inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-white/80 px-3.5 py-2 text-[12.5px] text-ink-muted backdrop-blur transition-colors hover:border-brand-200 hover:text-brand-700"
            >
              <span class="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">最新公开</span>
              <span class="min-w-0 truncate">{{ newestCase.title }}</span>
              <span class="shrink-0 text-[11px] tabular text-ink-faint">{{ newestCase.date }}</span>
            </RouterLink>
          </div>

          <div v-reveal="240" class="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12.5px] text-ink-faint">
            <span class="flex items-center gap-1.5">
              <span class="grid h-4 w-4 place-items-center rounded-full bg-brand-50 text-brand"><ShieldCheck :size="10" /></span>
              案例免费查看
            </span>
            <span class="hidden h-3 w-px bg-line sm:block" />
            <span>无需注册即可浏览</span>
            <span class="hidden h-3 w-px bg-line sm:block" />
            <span>AI 分析结果仅供参考，不构成法律意见</span>
          </div>
        </div>

        <!-- 数据统计 -->
        <div v-reveal="300" class="mx-auto mt-14 max-w-[820px]">
          <div class="flex items-center justify-between px-1 pb-3">
            <span class="text-[12px] text-ink-faint">资料库覆盖</span>
            <span class="text-[11.5px] text-ink-faint">公开官方案例 · 现行法条原文</span>
          </div>
          <div class="grid grid-cols-3 divide-x divide-line overflow-hidden rounded-[14px] border border-line bg-white/85 backdrop-blur">
            <div v-for="s in dataStats" :key="s.key" class="px-4 py-6 text-center sm:px-8 sm:py-7">
              <p class="text-[24px] font-semibold tracking-[-0.02em] text-ink sm:text-[32px]">
                <StatCounter :value="s.value" :suffix="s.suffix" />
              </p>
              <p class="mt-1.5 text-[12.5px] text-ink-muted">{{ s.label }}</p>
            </div>
          </div>
        </div>
      </div>
        <!-- Hero 插图：纯内联 SVG，无外部图片；盾牌 / 对话气泡 / 文件夹，品牌蓝 -->
        <div v-reveal="360" class="mx-auto mt-12 max-w-[560px]" aria-hidden="true">
          <svg viewBox="0 0 560 148" class="h-auto w-full" role="presentation">
            <defs>
              <linearGradient id="hero-ill-shield" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#2563EB" />
                <stop offset="100%" stop-color="#123B70" />
              </linearGradient>
            </defs>
            <g>
              <rect x="8" y="18" width="150" height="104" rx="14" fill="#EFF6FF" stroke="#DBEAFE" />
              <path d="M38 44h90M38 62h90M38 80h56" stroke="#93C5FD" stroke-width="7" stroke-linecap="round" />
              <path d="M118 92l14 14-8 2 4 10-16-12" fill="#2563EB" opacity="0.9" />
            </g>
            <g>
              <path d="M280 14l58 22v44c0 34-26 54-58 62-32-8-58-28-58-62V36l58-22z" fill="url(#hero-ill-shield)" />
              <path d="M258 78l14 14 30-32" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" />
            </g>
            <g>
              <rect x="402" y="30" width="150" height="92" rx="14" fill="#fff" stroke="#BFDBFE" />
              <circle cx="428" cy="58" r="10" fill="#DBEAFE" />
              <path d="M448 52h78M448 68h78" stroke="#93C5FD" stroke-width="7" stroke-linecap="round" />
              <path d="M424 92h104" stroke="#DBEAFE" stroke-width="7" stroke-linecap="round" />
              <circle cx="524" cy="104" r="16" fill="#2563EB" />
              <path d="M518 104h12M524 98v12" stroke="#fff" stroke-width="4" stroke-linecap="round" />
            </g>
          </svg>
          <p class="mt-2 text-center text-[11.5px] text-ink-faint">留好证据 · 说清经过 · 找到依据</p>
        </div>
    </section>

    <!-- ============ 算钱器（第四轮新增 R1）：首页 hero 下的互动卡片 ============ -->
    <section class="page-wrap mt-10 sm:mt-14">
      <div v-reveal class="mx-auto max-w-[720px]">
        <ClaimCalculator />
      </div>
    </section>

    <!-- 分享横幅：仅当 URL 带有 ?sharecode= 时出现；分享码只是来源标识，不是查看凭证 -->
    <div v-if="incomingShareCode && showShareBanner" class="page-wrap mt-6">
      <div class="flex flex-col gap-3 rounded-[14px] border border-brand-100 bg-brand-50/70 px-5 py-4 sm:flex-row sm:items-center">
        <p class="min-w-0 flex-1 text-[13.5px] leading-relaxed text-brand-900">
          你是通过好友分享进入的（分享码 {{ incomingShareCode }}）。分享码只用于标识这次分享来源，不是查看内容的凭证——无需登录也能浏览全部案例。
        </p>
        <div class="flex shrink-0 items-center gap-2">
          <button class="btn-primary !min-h-[44px] !text-[13px]" @click="share">
            <Share2 :size="15" /> 分享给朋友
          </button>
          <button
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-ink-faint transition-colors hover:bg-white hover:text-ink"
            aria-label="关闭分享提示"
            @click="showShareBanner = false"
          >
            <X :size="16" />
          </button>
        </div>
      </div>
    </div>
    <div
      v-if="toast"
      role="status"
      class="fixed bottom-[76px] left-1/2 z-[60] -translate-x-1/2 rounded-full bg-ink px-4 py-2.5 text-[13px] text-white shadow-float lg:bottom-6"
    >
      {{ toast }}
    </div>

    <!-- ============ 热门维权案例 ============ -->
    <section class="page-wrap mt-20 sm:mt-24">
      <div v-reveal>
        <SectionHead
          eyebrow="Featured"
          title="热门维权案例"
          desc="每条都有可查的处理结果，能看到争议焦点、适用法条与最终结果。"
        >
          <template #action>
            <RouterLink to="/cases" class="btn-secondary !min-h-[44px] !text-[13px]">
              查看全部 <ArrowRight :size="15" />
            </RouterLink>
          </template>
        </SectionHead>
      </div>

      <p class="mt-3 text-[12.5px] leading-relaxed text-ink-faint">
        选取规则：按案例质量评分与发布时间综合排序取前 6 条，与下方「最近公开的案例」「已有处理结果的案例」不重复。
      </p>

      <div class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <CaseCard
          v-for="(item, i) in featuredCards"
          :key="item.id"
          v-reveal="i * 70"
          :item="item"
          class="min-h-[218px]"
        />
      </div>
    </section>

    <!-- ============ 最新消费经历 + 热议 ============ -->
    <section class="page-wrap mt-20 sm:mt-24">
      <div class="grid gap-10 lg:grid-cols-[1.65fr_1fr]">
        <div class="min-w-0">
          <div v-reveal>
            <SectionHead title="最近公开的案例" desc="官方渠道近期发布的消费纠纷案例。" />
          </div>

          <p class="mt-3 text-[12.5px] leading-relaxed text-ink-faint">
            按发布时间取最新 5 条，与热门区不重复。
          </p>

          <div class="mt-6 overflow-hidden rounded-[14px] border border-line bg-white">
            <RouterLink
              v-for="(item, i) in latest"
              :key="item.id"
              v-reveal="i * 50"
              :to="`/cases/${item.id}`"
              class="group flex items-center gap-4 border-b border-line/80 px-5 py-4 transition-colors duration-300 last:border-b-0 hover:bg-canvas/70"
            >
              <div class="hidden w-[62px] shrink-0 text-[12px] leading-tight text-ink-faint sm:block">
                <span class="tabular">{{ item.date.slice(5).replace('-', '/') }}</span>
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-[14.5px] font-medium text-ink transition-colors group-hover:text-brand-700">
                  {{ item.title }}
                </p>
                <p class="mt-1 flex items-center gap-2 text-[12px] text-ink-faint">
                  <span>{{ item.category }}</span>
                  <span class="h-2.5 w-px bg-line" />
                  <span>{{ item.author }}</span>
                </p>
              </div>
              <span class="hidden shrink-0 items-center gap-1 text-[12px] text-ink-faint sm:flex">
                {{ item.sourceType }}
              </span>
              <ArrowUpRight
                :size="15"
                class="shrink-0 text-ink-faint opacity-0 transition-all duration-300 group-hover:translate-x-0.5 group-hover:opacity-100"
              />
            </RouterLink>
          </div>
        </div>

        <aside class="min-w-0 lg:pt-2">
          <div v-reveal="80" class="card p-5">
            <div class="flex items-center gap-2">
              <Flame :size="16" class="text-brand" />
              <h3 class="text-[14.5px] font-semibold">高频纠纷主题</h3>
              <span class="ml-auto text-[11px] text-ink-faint">按场景标签统计</span>
            </div>
            <ul class="mt-4 space-y-0.5">
              <li v-for="(k, i) in trendingKeywords" :key="k.text">
                <RouterLink
                  to="/cases"
                  class="group flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-canvas"
                >
                  <span
                    class="w-4 text-[12px] tabular"
                    :class="i < 2 ? 'font-semibold text-brand' : 'text-ink-faint'"
                  >{{ String(i + 1).padStart(2, '0') }}</span>
                  <span class="flex-1 text-[13.5px] text-ink transition-colors group-hover:text-brand-700">
                    {{ k.text }}
                  </span>
                  <span class="text-[11.5px] tabular text-ink-faint">{{ k.count }} 例</span>
                </RouterLink>
              </li>
            </ul>
            <p class="mt-3 px-2 text-[11.5px] leading-relaxed text-ink-faint">
              按场景标签统计，同一案例可含多个标签；数字为标签出现次数，不是案例数。
            </p>
          </div>

          <div v-reveal="140" class="mt-4 overflow-hidden rounded-[14px] border border-brand-100 bg-brand-50/60 p-5">
            <p class="text-[13.5px] font-medium text-brand-900">不确定自己属于哪种纠纷？</p>
            <p class="mt-1.5 text-[12.5px] leading-relaxed text-brand-900/65">
              描述经过，助手会帮你判断争议焦点，并找出相似案例。
            </p>
            <RouterLink to="/assistant" class="mt-3.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-700 hover:gap-2.5 transition-all">
              开始分析 <ArrowRight :size="14" />
            </RouterLink>
          </div>
        </aside>
      </div>
    </section>

    <!-- ============ 成功解决案例 ============ -->
    <section class="mt-20 border-y border-line bg-white py-16 sm:mt-24">
      <div class="page-wrap">
        <div v-reveal>
          <SectionHead
            eyebrow="Resolved"
            title="已有处理结果的案例"
            desc="不是所有纠纷都要走到诉讼。这些是公开案例里已经拿到结果的路径。"
          >
            <template #action>
              <RouterLink to="/cases" class="btn-secondary !min-h-[44px] !text-[13px]">
                查看全部案例 <ArrowRight :size="15" />
              </RouterLink>
            </template>
          </SectionHead>
        </div>

        <p class="mt-3 text-[12.5px] leading-relaxed text-ink-faint">
          选取规则：从热门、最近两区之外的剩余案例中，取处理结果明确提到赔偿 / 退款 / 换新 / 返还的 3 条；若不足 3 条，会从已展示过的案例里补齐并标注「同时入选热门」。
        </p>

        <div class="mt-8 grid gap-4 md:grid-cols-3">
          <RouterLink
            v-for="(pick, i) in solved"
            :key="pick.item.id"
            v-reveal="i * 80"
            :to="`/cases/${pick.item.id}`"
            class="group relative flex flex-col overflow-hidden rounded-[14px] border border-line bg-canvas/50 p-6 transition-all duration-500 ease-out-quart hover:-translate-y-1 hover:border-brand-200 hover:bg-white hover:shadow-lift"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="flex flex-wrap items-center gap-1.5">
                <span
                  class="inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11.5px]"
                  :class="outcomeBadgeClass[outcomeKind(pick.item)]"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-current" /> {{ outcomeKind(pick.item) }} · 已有结果
                </span>
                <span
                  v-if="pick.alsoShownBefore"
                  class="inline-flex items-center rounded-full border border-line bg-white px-2 py-1 text-[11px] text-ink-faint"
                >
                  同时入选热门
                </span>
              </span>
              <span class="shrink-0 text-[11.5px] text-ink-faint">{{ pick.item.sourceType }}</span>
            </div>

            <h3 class="mt-4 text-[15.5px] font-semibold leading-[1.55] text-ink group-hover:text-brand-700 transition-colors">
              {{ pick.item.title }}
            </h3>

            <div class="mt-4 flex gap-2.5 rounded-[10px] bg-white/80 p-3.5 ring-1 ring-line/70">
              <Quote :size="14" class="mt-0.5 shrink-0 text-brand-300" />
              <p class="line-clamp-3 text-[12.5px] leading-[1.7] text-ink-muted">{{ pick.item.outcome }}</p>
            </div>

            <div class="mt-auto flex items-center justify-between pt-5 text-[12px] text-ink-faint">
              <span class="truncate">{{ pick.item.category }} · {{ pick.item.amount }}</span>
              <span class="inline-flex items-center gap-1 text-brand-700 opacity-0 transition-opacity group-hover:opacity-100">
                看完整过程 <ArrowRight :size="13" />
              </span>
            </div>
          </RouterLink>
        </div>
      </div>
    </section>

    <!-- ============ 追回实录墙（第四轮新增 R6）：只放真实案例卡片，无任何退款承诺 ============ -->
    <RecoveryWall />

    <!-- ============ 热门消费领域 ============ -->
    <section class="page-wrap mt-20 sm:mt-24">
      <div v-reveal>
        <SectionHead
          eyebrow="Categories"
          title="热门消费领域"
          desc="从你正在经历的领域进入，看看别人是怎么处理的。"
        />
      </div>
      <div class="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <template v-for="(cat, i) in allCategories" :key="cat.key">
          <RouterLink
            v-if="cat.count > 0"
            v-reveal="i * 45"
            :to="`/cases?category=${cat.key}`"
            class="group flex min-h-[72px] items-center gap-3.5 rounded-[14px] border border-line bg-white p-4 transition-all duration-500 ease-out-quart hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-card"
          >
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-brand-50 text-brand-700 transition-colors duration-300 group-hover:bg-brand group-hover:text-white">
              <component :is="catIcons[cat.key as keyof typeof catIcons]" :size="18" />
            </span>
            <span class="min-w-0">
              <span class="block text-[13.5px] font-medium text-ink">{{ cat.label }}</span>
              <span class="mt-0.5 block text-[11.5px] tabular text-ink-faint">{{ cat.count.toLocaleString() }} 个案例</span>
            </span>
          </RouterLink>
          <div
            v-else
            v-reveal="i * 45"
            class="flex min-h-[72px] items-center gap-3.5 rounded-[14px] border border-dashed border-line bg-white/60 p-4"
            :aria-label="`${cat.label}：暂无案例`"
          >
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-canvas text-ink-faint">
              <component :is="catIcons[cat.key as keyof typeof catIcons]" :size="18" />
            </span>
            <span class="min-w-0">
              <span class="block text-[13.5px] font-medium text-ink-muted">{{ cat.label }}</span>
              <span class="mt-0.5 block text-[11.5px] text-ink-faint">暂无案例</span>
            </span>
          </div>
        </template>
      </div>
      <p class="mt-4 text-[12.5px] leading-relaxed text-ink-faint">
        {{ kbStats.cases }} 个案例按领域分布，各领域计数之和为 {{ categoryCaseSum }}。暂无案例的领域会明确标注，不计入展示链接。
      </p>
    </section>

    <!-- ============ 法律条文库 ============ -->
    <section class="page-wrap mt-20 sm:mt-24">
      <RouterLink
        v-reveal
        to="/legal"
        class="group flex flex-col gap-5 rounded-[16px] border border-line bg-white p-6 transition-all duration-500 ease-out-quart hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-card sm:flex-row sm:items-center sm:p-8"
      >
        <span class="grid h-12 w-12 shrink-0 place-items-center rounded-[12px] bg-brand-50 text-brand-700 transition-colors duration-300 group-hover:bg-brand group-hover:text-white">
          <Scale :size="22" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block text-[11px] uppercase tracking-[0.14em] text-ink-faint">Legal Library</span>
          <span class="mt-1 block text-[17px] font-semibold text-ink">法律条文库</span>
          <span class="mt-1.5 block text-[13px] leading-relaxed text-ink-muted">
            {{ kbStats.legal }} 条现行条文，覆盖 {{ kbStats.lawBooks }} 部法律法规。每条都有原文、通俗解释、可以主张什么、需要留哪些证据。
          </span>
        </span>
        <span class="inline-flex items-center gap-1.5 self-start rounded-[9px] border border-line px-4 py-2.5 text-[13px] text-ink-muted transition-colors group-hover:border-brand-200 group-hover:text-brand-700 sm:self-auto">
          查条文 <ArrowRight :size="15" />
        </span>
      </RouterLink>
    </section>

    <!-- ============ CTA ============ -->
    <section class="page-wrap mt-20 sm:mt-24">
      <div
        v-reveal
        class="relative overflow-hidden rounded-[20px] border border-brand-900/10 bg-[linear-gradient(112deg,#123B70_0%,#164A8A_52%,#1D4ED8_100%)] px-7 py-12 sm:px-12 sm:py-14"
      >
        <div
          class="pointer-events-none absolute -right-16 -top-24 h-[320px] w-[320px] rounded-full bg-[radial-gradient(circle_at_center,rgba(147,197,253,0.28),rgba(147,197,253,0)_68%)]"
        />
        <div class="relative max-w-[560px]">
          <p class="text-[12px] font-medium uppercase tracking-[0.14em] text-brand-200">AI 维权助手</p>
          <h2 class="mt-3 text-[26px] leading-[1.35] tracking-[-0.025em] text-white sm:text-[30px]">
            把你的情况说清楚，<br class="hidden sm:block" />剩下的交给分析。
          </h2>
          <p class="mt-3.5 text-[13.5px] leading-[1.75] text-white/65">
            自动匹配相似案例、整理应对步骤、附上对应法律条文。分析过程与依据都会明确标注。
          </p>
          <div class="mt-7 flex flex-wrap items-center gap-3">
            <RouterLink to="/assistant" class="btn bg-white text-brand-900 hover:bg-brand-50">
              免费分析 <ArrowRight :size="16" />
            </RouterLink>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
