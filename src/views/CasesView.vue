<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { Search, Plus, X, ShieldCheck, ArrowDownWideNarrow, MessageSquare, Bookmark } from 'lucide-vue-next';
import CaseCard from '@/components/CaseCard.vue';
import { cases, categories } from '@/data/cases';
import {
  listPosts,
  categoryLabel,
  timeAgo,
  communityErrorMessage,
  type Post,
} from '@/composables/useCommunity';

const route = useRoute();

const keyword = ref('');
const activeCat = ref<string>('all');
const sort = ref<'new' | 'quality'>('new');
const visible = ref(9);

/** 社区大厅的 feed 切换：官方案例（静态数据）/ 用户分享（服务端帖子）。 */
const feed = ref<'official' | 'user'>('official');
const userPosts = ref<Post[]>([]);
const userLoading = ref(false);
const userError = ref('');
const userHasMore = ref(false);
const userOffset = ref(0);
const USER_PAGE = 9;

async function loadUserPosts(reset = false) {
  if (reset) {
    userOffset.value = 0;
    userPosts.value = [];
  }
  userLoading.value = true;
  userError.value = '';
  try {
    const { posts, hasMore } = await listPosts({
      category: activeCat.value !== 'all' ? activeCat.value : undefined,
      sort: 'new',
      limit: USER_PAGE,
      offset: userOffset.value,
    });
    userPosts.value = reset ? posts : [...userPosts.value, ...posts];
    userHasMore.value = hasMore;
    userOffset.value += posts.length;
  } catch (err) {
    userError.value = communityErrorMessage(err);
  } finally {
    userLoading.value = false;
  }
}

function loadMoreUser() {
  void loadUserPosts(false);
}

/** 用户分享的关键词搜索在前端做：只筛已加载的帖子标题与正文。 */
const filteredUserPosts = computed(() => {
  const kw = keyword.value.trim();
  if (!kw) return userPosts.value;
  return userPosts.value.filter((p) => p.title.includes(kw) || p.body.includes(kw));
});

watch(feed, (f) => {
  if (f === 'user' && !userPosts.value.length && !userLoading.value) void loadUserPosts(true);
});

watch(activeCat, () => {
  if (feed.value === 'user') void loadUserPosts(true);
});

watch(
  () => route.query,
  (q) => {
    if (typeof q.category === 'string') activeCat.value = q.category;
  },
  { immediate: true },
);

const filtered = computed(() => {
  let list = [...cases];
  if (activeCat.value !== 'all') list = list.filter((c) => c.categoryKey === activeCat.value);
  const kw = keyword.value.trim();
  if (kw) {
    list = list.filter(
      (c) =>
        c.title.includes(kw) ||
        c.facts.includes(kw) ||
        c.disputeFocus.includes(kw) ||
        c.tags.some((t) => t.includes(kw)) ||
        c.category.includes(kw),
    );
  }
  list.sort((a, b) =>
    sort.value === 'quality'
      ? b.qualityScore - a.qualityScore
      : a.date < b.date
        ? 1
        : -1,
  );
  return list;
});

const shown = computed(() => filtered.value.slice(0, visible.value));
const hasMore = computed(() => filtered.value.length > visible.value);

function reset() {
  keyword.value = '';
  activeCat.value = 'all';
  sort.value = 'new';
  visible.value = 9;
}

watch([keyword, activeCat, sort], () => {
  visible.value = 9;
});
</script>

<template>
  <div>
    <section class="border-b border-line bg-white">
      <div class="page-wrap pb-8 pt-10 sm:pb-10 sm:pt-14">
        <div class="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p v-reveal class="eyebrow mb-2.5">社区大厅</p>
            <h1 v-reveal="40" class="text-[26px] tracking-[-0.03em] sm:text-[34px]">维权案例</h1>
            <p v-reveal="80" class="mt-2.5 max-w-[560px] text-[14px] leading-[1.7] text-ink-muted">
              每一条都来自中消协、地方消协与消保委的公开案例，已做脱敏改写。看别人怎么被回应、留下了什么证据、最后拿到了什么结果。
            </p>
          </div>
          <div v-reveal="100" class="flex items-center gap-3">
            <span class="inline-flex items-center gap-1.5 rounded-md border border-emerald-100 bg-emerald-50 px-2.5 py-1.5 text-[11.5px] text-emerald-700">
              <ShieldCheck :size="13" /> 官方案例库
            </span>
            <RouterLink to="/publish" class="btn-primary !min-h-[44px] !text-[13.5px]">
              <Plus :size="16" /> 发布经历
            </RouterLink>
          </div>
        </div>

        <div v-reveal="120" class="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center">
          <div class="relative flex-1 sm:max-w-[380px]">
            <Search :size="16" class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input
              v-model="keyword"
              class="field !h-[44px] !min-h-[44px] !pl-10 !text-[16px] sm:!text-[14px]"
              placeholder="搜索案例标题、标签或类别"
              aria-label="搜索案例"
            />
            <button
              v-if="keyword"
              class="absolute right-2.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-ink-faint hover:bg-canvas"
              aria-label="清空搜索"
              @click="keyword = ''"
            >
              <X :size="14" />
            </button>
          </div>

          <div v-if="feed === 'official'" class="inline-flex w-fit rounded-[9px] border border-line bg-white p-0.5">
            <button
              class="min-h-[40px] rounded-[7px] px-3.5 py-2 text-[12.5px] transition-all duration-200"
              :class="sort === 'new' ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-muted hover:text-ink'"
              @click="sort = 'new'"
            >
              最新发布
            </button>
            <button
              class="flex min-h-[40px] items-center gap-1 rounded-[7px] px-3.5 py-2 text-[12.5px] transition-all duration-200"
              :class="sort === 'quality' ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-muted hover:text-ink'"
              @click="sort = 'quality'"
            >
              <ArrowDownWideNarrow :size="13" /> 参考价值
            </button>
          </div>
        </div>

        <div v-reveal="140" class="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          <button class="chip shrink-0" :class="activeCat === 'all' ? 'chip-active' : ''" @click="activeCat = 'all'">
            全部
          </button>
          <button
            v-for="c in categories"
            :key="c.key"
            class="chip shrink-0"
            :class="activeCat === c.key ? 'chip-active' : ''"
            @click="activeCat = c.key"
          >
            {{ c.label }}
            <span class="ml-1 text-[11px] opacity-60">{{ c.count }}</span>
          </button>
        </div>
      </div>
    </section>

    <section class="page-wrap py-8 sm:py-10">
      <!-- feed 切换：官方案例 / 用户分享 -->
      <div class="mb-5 inline-flex rounded-[9px] border border-line bg-white p-0.5">
        <button
          class="min-h-[40px] rounded-[7px] px-4 py-2 text-[12.5px] transition-all duration-200"
          :class="feed === 'official' ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-muted hover:text-ink'"
          @click="feed = 'official'"
        >
          官方案例
        </button>
        <button
          class="min-h-[40px] rounded-[7px] px-4 py-2 text-[12.5px] transition-all duration-200"
          :class="feed === 'user' ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-muted hover:text-ink'"
          @click="feed = 'user'"
        >
          用户分享
        </button>
      </div>

      <div v-if="feed === 'official'" class="mb-5 flex items-center justify-between">
        <p class="text-[13px] text-ink-muted">
          共 <span class="font-medium text-ink">{{ filtered.length }}</span> 个结果
          <span class="ml-1.5 text-ink-faint">· 数据来自公开官方案例</span>
        </p>
        <button
          v-if="keyword || activeCat !== 'all'"
          class="text-[12.5px] text-ink-muted underline-offset-4 hover:text-brand hover:underline"
          @click="reset"
        >
          重置筛选
        </button>
      </div>

      <div v-if="feed === 'official' && shown.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <CaseCard v-for="(item, i) in shown" :key="item.id" v-reveal="(i % 3) * 60" :item="item" class="min-h-[210px]" />
      </div>

      <div v-else-if="feed === 'official'" class="card flex flex-col items-center justify-center px-6 py-20 text-center">
        <div class="grid h-12 w-12 place-items-center rounded-full bg-canvas text-ink-faint">
          <Search :size="20" />
        </div>
        <p class="mt-4 text-[14.5px] font-medium">没有找到匹配的案例</p>
        <p class="mt-1.5 text-[13px] text-ink-muted">试试更宽泛的关键词，或发布你的经历让社区一起看。</p>
        <div class="mt-5 flex gap-2">
          <button class="btn-secondary !min-h-[44px] !text-[13px]" @click="reset">重置筛选</button>
          <RouterLink to="/publish" class="btn-primary !min-h-[44px] !text-[13px]">发布经历</RouterLink>
        </div>
      </div>

      <div v-if="feed === 'official' && hasMore" class="mt-10 flex justify-center">
        <button class="btn-secondary !px-6" @click="visible += 6">
          加载更多案例
          <span class="text-[12px] text-ink-faint">({{ filtered.length - visible }})</span>
        </button>
      </div>

      <!-- 用户分享列表 -->
      <template v-if="feed === 'user'">
        <div v-if="userLoading && !userPosts.length" class="space-y-4">
          <div class="card h-28 animate-pulse" />
          <div class="card h-28 animate-pulse" />
          <div class="card h-28 animate-pulse" />
        </div>
        <div v-else-if="userError && !userPosts.length" class="card px-6 py-14 text-center">
          <p class="text-[14px] font-medium">用户分享加载失败</p>
          <p class="mt-1.5 text-[13px] text-ink-muted">{{ userError }}</p>
          <button class="btn-primary mt-5 !min-h-[44px] !text-[13px]" @click="loadUserPosts(true)">重新加载</button>
        </div>
        <div v-else-if="filteredUserPosts.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <RouterLink
            v-for="p in filteredUserPosts"
            :key="p.id"
            :to="`/posts/${p.id}`"
            class="card card-hover group relative flex flex-col overflow-hidden p-5"
          >
            <div class="mb-3 flex flex-wrap items-center gap-2">
              <span class="rounded-md border border-brand-100 bg-brand-50 px-1.5 py-[3px] text-[11.5px] text-brand-700">用户分享</span>
              <span class="rounded-md bg-canvas px-1.5 py-[3px] text-[11.5px] text-ink-muted">{{ categoryLabel(p.category) }}</span>
              <span v-if="p.amountText" class="text-[11.5px] text-ink-faint">涉及 {{ p.amountText }}</span>
            </div>
            <h3 class="text-[16.5px] font-semibold leading-[1.5] tracking-[-0.015em] text-ink transition-colors duration-300 group-hover:text-brand-700">
              {{ p.title }}
            </h3>
            <p class="mt-2 line-clamp-2 text-[13.5px] leading-[1.7] text-ink-muted">{{ p.body }}</p>
            <div class="mt-auto flex items-center justify-between gap-3 pt-5">
              <div class="flex min-w-0 items-center gap-2">
                <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-[11px] font-medium text-brand-700">
                  {{ p.anonymous ? '匿' : (p.authorName || '用').slice(0, 1) }}
                </span>
                <span class="truncate text-[12.5px] text-ink-muted">{{ p.authorName }}</span>
                <span class="shrink-0 text-[12px] text-ink-faint">· {{ timeAgo(p.createdAt) }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-3 text-[11.5px] text-ink-faint">
                <span class="inline-flex items-center gap-1"><MessageSquare :size="12" />{{ p.commentCount }}</span>
                <span class="inline-flex items-center gap-1"><Bookmark :size="12" />{{ p.favoriteCount }}</span>
              </div>
            </div>
          </RouterLink>
        </div>
        <div v-else class="card flex flex-col items-center justify-center px-6 py-20 text-center">
          <div class="grid h-12 w-12 place-items-center rounded-full bg-canvas text-ink-faint">
            <Search :size="20" />
          </div>
          <p class="mt-4 text-[14.5px] font-medium">这里还没有用户分享</p>
          <p class="mt-1.5 text-[13px] text-ink-muted">试试换个分类或关键词，或成为第一个分享经历的人。</p>
          <div class="mt-5 flex gap-2">
            <button class="btn-secondary !min-h-[44px] !text-[13px]" @click="reset">重置筛选</button>
            <RouterLink to="/publish" class="btn-primary !min-h-[44px] !text-[13px]">发布经历</RouterLink>
          </div>
        </div>
        <div v-if="userHasMore && filteredUserPosts.length" class="mt-10 flex justify-center">
          <button class="btn-secondary !px-6" :disabled="userLoading" @click="loadMoreUser">
            {{ userLoading ? '加载中…' : '加载更多分享' }}
          </button>
        </div>
      </template>

    </section>
  </div>
</template>
