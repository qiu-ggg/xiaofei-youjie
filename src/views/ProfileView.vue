<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import {
  Settings,
  ArrowRight,
  FileText,
  Bookmark,
  MessageSquare,
  ScanSearch,
  Check,
  Clock3,
  Scale,
  Plus,
} from 'lucide-vue-next';
import { getCaseById, statusMeta } from '@/data/cases';
import DefaultAvatar from '@/components/DefaultAvatar.vue';
import { buildAuthHeaders, useAuth } from '@/composables/useAuth';
import {
  listMyPosts,
  listFavorites,
  listMyComments,
  categoryLabel,
  postStatusLabel,
  postStatusClass,
  timeAgo,
  communityErrorMessage,
  type Post,
  type Favorite,
  type MyComment,
} from '@/composables/useCommunity';

const { authed, user, getAccessToken } = useAuth();

const route = useRoute();

/** 支持 /profile?tab=analysis 直达某个 tab（诊断结果页的“反馈维权结果”入口用）。 */
const VALID_TABS = ['cases', 'saved', 'comments', 'analysis'] as const;
type TabKey = (typeof VALID_TABS)[number];
const initialTab: TabKey =
  typeof route.query.tab === 'string' && (VALID_TABS as readonly string[]).includes(route.query.tab)
    ? (route.query.tab as TabKey)
    : 'cases';
const tab = ref<TabKey>(initialTab);

const tabs = [
  { key: 'cases' as const, label: '我的案例', icon: FileText },
  { key: 'saved' as const, label: '我的收藏', icon: Bookmark },
  { key: 'comments' as const, label: '我的评论', icon: MessageSquare },
  { key: 'analysis' as const, label: '分析记录', icon: ScanSearch },
];

const myPosts = ref<Post[]>([]);
const myPostsLoading = ref(false);
const myPostsError = ref('');
const favorites = ref<Favorite[]>([]);
const favsLoading = ref(false);
const favsError = ref('');
const myComments = ref<MyComment[]>([]);
const myCommentsLoading = ref(false);
const myCommentsError = ref('');
const communityLoaded = ref(false);

/** 拉取社区真实数据：我的帖子 / 我的收藏 / 我的评论。失败时只影响对应 tab。 */
async function loadCommunityData() {
  if (!authed.value) return;
  myPostsLoading.value = true;
  favsLoading.value = true;
  myCommentsLoading.value = true;
  myPostsError.value = '';
  favsError.value = '';
  myCommentsError.value = '';
  const [postsRes, favsRes, commentsRes] = await Promise.allSettled([
    listMyPosts({ limit: 50 }),
    listFavorites({ limit: 50 }),
    listMyComments({ limit: 50 }),
  ]);
  if (postsRes.status === 'fulfilled') myPosts.value = postsRes.value.posts;
  else myPostsError.value = communityErrorMessage(postsRes.reason);
  if (favsRes.status === 'fulfilled') favorites.value = favsRes.value.favorites;
  else favsError.value = communityErrorMessage(favsRes.reason);
  if (commentsRes.status === 'fulfilled') myComments.value = commentsRes.value.comments;
  else myCommentsError.value = communityErrorMessage(commentsRes.reason);
  myPostsLoading.value = false;
  favsLoading.value = false;
  myCommentsLoading.value = false;
  communityLoaded.value = true;
}

onMounted(() => {
  void loadCommunityData();
  void loadMyFeedback();
});

watch(authed, (v) => {
  if (v) {
    void loadCommunityData();
    feedbacksLoaded.value = false;
    void loadMyFeedback();
  }
});

/** 收藏行：帖子目标用服务端返回的标题；官方案例目标用静态 cases 数据按 id 解析标题。 */
interface SavedRow {
  key: string;
  to: string;
  title: string;
  subtitle: string;
  badge: string;
}
const savedRows = computed<SavedRow[]>(() =>
  favorites.value.map((f) => {
    if (f.targetType === 'case') {
      const c = getCaseById(f.targetId);
      return {
        key: `case-${f.targetId}`,
        to: `/cases/${f.targetId}`,
        title: c?.title ?? f.targetId,
        subtitle: c ? `${c.category} · ${statusMeta[c.status].label}` : '官方案例',
        badge: '官方案例',
      };
    }
    return {
      key: `post-${f.targetId}`,
      to: `/posts/${f.targetId}`,
      title: f.postTitle || f.targetId,
      subtitle: f.postCategory ? categoryLabel(f.postCategory) : '用户分享',
      badge: '用户分享',
    };
  }),
);

/** 评论行：帖子目标用服务端返回的 postTitle；官方案例目标（postTitle 为空）用静态数据解析。 */
interface CommentRow {
  key: string;
  body: string;
  time: string;
  to: string;
  onTitle: string;
}
const commentRows = computed<CommentRow[]>(() =>
  myComments.value.map((c) => {
    if (c.targetType === 'case') {
      const t = getCaseById(c.targetId);
      return {
        key: c.id,
        body: c.body,
        time: timeAgo(c.createdAt),
        to: `/cases/${c.targetId}`,
        onTitle: t?.title ?? c.targetId,
      };
    }
    return {
      key: c.id,
      body: c.body,
      time: timeAgo(c.createdAt),
      to: `/posts/${c.targetId}`,
      onTitle: c.postTitle || c.targetId,
    };
  }),
);

/** 概览计数来自真实数据；「AI 分析」暂无真实来源，保持原来的展示。 */
const overview = computed(() => [
  { label: '我的案例', value: communityLoaded.value ? String(myPosts.value.length) : '…' },
  { label: '收藏', value: communityLoaded.value ? String(favorites.value.length) : '…' },
  { label: '评论', value: communityLoaded.value ? String(myComments.value.length) : '…' },
  { label: 'AI 分析', value: '5' },
]);

const records = [
  { title: '笔记本屏幕竖线，售后判定人为损坏拒保', date: '2026-11-12', status: '已完成' },
  { title: '装修延期三个月，违约金如何主张', date: '2026-11-08', status: '已完成' },
  { title: '外卖异物，平台只肯赔券', date: '2026-10-30', status: '已完成' },
];

/** 维权结果反馈（反馈闭环）：提交到 /api/feedback，审核通过并脱敏后才可能公开为案例。 */
const OUTCOME_OPTIONS = [
  { value: 'refunded', label: '已退款' },
  { value: 'partial', label: '部分解决' },
  { value: 'failed', label: '未解决' },
  { value: 'in_progress', label: '进行中' },
] as const;
type FeedbackOutcome = (typeof OUTCOME_OPTIONS)[number]['value'];
const outcomeLabel = (v: string) => OUTCOME_OPTIONS.find((o) => o.value === v)?.label ?? v;
const reviewStatusLabel = (v: string) =>
  v === 'approved' ? '已通过审核' : v === 'rejected' ? '未通过审核' : '待审核';
const reviewStatusClass = (v: string) =>
  v === 'approved'
    ? 'bg-emerald-50 text-emerald-700'
    : v === 'rejected'
      ? 'bg-red-50 text-red-600'
      : 'bg-amber-50 text-amber-700';

interface MyFeedback {
  id: string;
  diagnosisId: string | null;
  outcome: string;
  amountRecovered: string | null;
  content: string;
  consentToPublish: boolean;
  reviewStatus: string;
  createdAt: string;
}

const feedbacks = ref<MyFeedback[]>([]);
const feedbacksLoading = ref(false);
const feedbacksError = ref('');
const feedbacksLoaded = ref(false);
const feedbackFormOpen = ref(false);
const feedbackOutcome = ref<FeedbackOutcome>('refunded');
const feedbackDiagnosisId = ref('');
const feedbackAmount = ref('');
const feedbackContent = ref('');
const feedbackConsent = ref(false);
const feedbackSubmitting = ref(false);
const feedbackError = ref('');
const feedbackSuccess = ref('');

async function loadMyFeedback() {
  if (!authed.value || feedbacksLoaded.value) return;
  feedbacksLoading.value = true;
  feedbacksError.value = '';
  try {
    const token = await getAccessToken();
    if (!token) {
      feedbacksError.value = '请先登录';
      return;
    }
    const res = await fetch('/api/feedback/mine', {
      headers: buildAuthHeaders(token),
    });
    const data = (await res.json().catch(() => ({}))) as { feedback?: MyFeedback[]; message?: string };
    if (!res.ok) throw new Error(data.message || '反馈列表加载失败');
    feedbacks.value = data.feedback ?? [];
    feedbacksLoaded.value = true;
  } catch (e) {
    feedbacksError.value = e instanceof Error ? e.message : '反馈列表加载失败，请稍后重试';
  } finally {
    feedbacksLoading.value = false;
  }
}

async function submitFeedback() {
  feedbackError.value = '';
  feedbackSuccess.value = '';
  const content = feedbackContent.value.trim();
  if (!content || content.length > 2000) {
    feedbackError.value = '经过与结果描述需为 1~2000 字';
    return;
  }
  feedbackSubmitting.value = true;
  try {
    const token = await getAccessToken();
    if (!token) {
      feedbackError.value = '请先登录';
      return;
    }
    const res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(token) },
      body: JSON.stringify({
        diagnosisId: feedbackDiagnosisId.value || undefined,
        outcome: feedbackOutcome.value,
        amountRecovered: feedbackAmount.value.trim() || undefined,
        content,
        consentToPublish: feedbackConsent.value,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!res.ok || !data.ok) throw new Error(data.message || '提交反馈失败');
    feedbackSuccess.value = '已收到，审核通过并脱敏后才可能公开';
    feedbackFormOpen.value = false;
    feedbackContent.value = '';
    feedbackAmount.value = '';
    feedbackDiagnosisId.value = '';
    feedbackConsent.value = false;
    feedbacksLoaded.value = false;
    await loadMyFeedback();
  } catch (e) {
    feedbackError.value = e instanceof Error ? e.message : '提交反馈失败，请稍后重试';
  } finally {
    feedbackSubmitting.value = false;
  }
}

watch(tab, (v) => {
  if (v === 'analysis') void loadMyFeedback();
});
</script>

<template>
  <div class="page-wrap py-10">
    <!-- 资料头 -->
    <div class="flex flex-col gap-6 border-b border-line pb-8 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-center gap-4">
        <DefaultAvatar :size="56" :label="authed ? `${user.name} 的头像` : '未登录头像'" />
        <div v-if="authed">
          <div class="flex items-center gap-2">
            <h1 class="text-[20px] tracking-[-0.02em]">{{ user.name }}</h1>
            <span class="rounded-md border border-line bg-white px-1.5 py-[2px] text-[10.5px] text-ink-muted">{{ user.plan }}</span>
          </div>
          <p class="mt-1 text-[12.5px] text-ink-faint">加入于 {{ user.joinedAt }}</p>
        </div>
        <div v-else>
          <h1 class="text-[20px] tracking-[-0.02em]">未登录</h1>
          <p class="mt-1 text-[12.5px] text-ink-faint">登录后可以发布案例、收藏内容、查看分析记录</p>
        </div>
      </div>
      <div v-if="authed" class="flex items-center gap-2">
        <button class="btn-secondary !min-h-[44px] !w-11 !px-0" aria-label="账户设置">
          <Settings :size="15" />
        </button>
      </div>
    </div>

    <!-- 未登录 -->
    <div v-if="!authed" class="mt-8 rounded-[14px] border border-dashed border-line bg-white px-6 py-12 text-center">
      <p class="text-[14px] text-ink">登录后，你的案例、收藏与分析记录会显示在这里</p>
      <p class="mt-2 text-[12.5px] text-ink-faint">用邮箱收 6 位验证码登录，不用记密码。</p>
      <RouterLink to="/login?redirect=/profile" class="btn-primary mt-5 !min-h-[44px] !px-5 !text-[13px]">
        登录 / 注册
      </RouterLink>
    </div>

    <!-- 概览 -->
    <div v-if="authed" class="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div v-for="s in overview" :key="s.label" class="rounded-[12px] border border-line bg-white px-4 py-4">
        <p class="text-[20px] font-semibold tabular tracking-[-0.02em]">{{ s.value }}</p>
        <p class="mt-1 text-[11.5px] text-ink-faint">{{ s.label }}</p>
      </div>
    </div>

    <!-- Tab -->
    <div v-if="authed" class="mt-9 flex flex-wrap gap-1 border-b border-line">
      <button
        v-for="t in tabs"
        :key="t.key"
        class="relative flex min-h-[44px] shrink-0 items-center gap-2 px-4 py-3 text-[13px] transition-colors"
        :class="tab === t.key ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'"
        @click="tab = t.key"
      >
        <component :is="t.icon" :size="14" />
        {{ t.label }}
        <span
          class="absolute inset-x-3 -bottom-px h-[2px] rounded-full bg-brand transition-transform duration-300 ease-out-quart"
          :class="tab === t.key ? 'scale-x-100' : 'scale-x-0'"
        />
      </button>
    </div>

    <div v-if="authed" class="mt-6">
      <!-- 我的案例 -->
      <div v-if="tab === 'cases'" class="space-y-3">
        <div v-if="myPostsLoading" class="space-y-3">
          <div class="h-24 animate-pulse rounded-[12px] bg-canvas" />
          <div class="h-24 animate-pulse rounded-[12px] bg-canvas" />
        </div>
        <p v-else-if="myPostsError" class="rounded-[12px] border border-line bg-white p-5 text-center text-[13px] text-red-600">
          {{ myPostsError }}
          <button class="ml-2 font-medium text-brand hover:underline" @click="loadCommunityData">重新加载</button>
        </p>
        <div v-else-if="!myPosts.length" class="rounded-[12px] border border-dashed border-line bg-white p-8 text-center">
          <p class="text-[13.5px] text-ink-muted">还没有发布过经历</p>
          <RouterLink to="/publish" class="btn-primary mt-4 !min-h-[44px] !text-[13px]">去发布经历</RouterLink>
        </div>
        <template v-else>
          <RouterLink
            v-for="p in myPosts"
            :key="p.id"
            :to="`/posts/${p.id}`"
            class="group flex items-start gap-4 rounded-[12px] border border-line bg-white p-5 transition-all duration-300 hover:border-brand-200 hover:shadow-card"
          >
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="rounded-md border border-brand-100 bg-brand-50 px-1.5 py-[2px] text-[10.5px] text-brand-700">用户分享</span>
              <span class="rounded-md border px-1.5 py-[2px] text-[10.5px]" :class="postStatusClass(p.status)">
                {{ postStatusLabel(p.status) }}
              </span>
              <span class="text-[11px] text-ink-faint">{{ timeAgo(p.createdAt) }}</span>
            </div>
            <p class="mt-2 text-[14px] font-medium text-ink transition-colors group-hover:text-brand-700">{{ p.title }}</p>
            <p class="mt-1.5 line-clamp-1 text-[12px] text-ink-muted">{{ p.body }}</p>
            <div class="mt-3 flex flex-wrap items-center gap-4 text-[11.5px] text-ink-faint">
              <span>{{ categoryLabel(p.category) }}</span>
              <span>{{ p.commentCount }} 条评论</span>
              <span>{{ p.favoriteCount }} 人收藏</span>
            </div>
          </div>
          <ArrowRight :size="15" class="mt-1 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
        </RouterLink>
        </template>
      </div>

      <!-- 收藏 -->
      <div v-else-if="tab === 'saved'" class="space-y-3">
        <div v-if="favsLoading" class="space-y-3">
          <div class="h-14 animate-pulse rounded-[12px] bg-canvas" />
          <div class="h-14 animate-pulse rounded-[12px] bg-canvas" />
        </div>
        <p v-else-if="favsError" class="rounded-[12px] border border-line bg-white p-5 text-center text-[13px] text-red-600">
          {{ favsError }}
          <button class="ml-2 font-medium text-brand hover:underline" @click="loadCommunityData">重新加载</button>
        </p>
        <div v-else-if="!savedRows.length" class="rounded-[12px] border border-dashed border-line bg-white p-8 text-center">
          <p class="text-[13.5px] text-ink-muted">还没有收藏内容</p>
          <RouterLink to="/cases" class="mt-4 inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline">
            去社区大厅看看 <ArrowRight :size="13" />
          </RouterLink>
        </div>
        <template v-else>
          <RouterLink
            v-for="s in savedRows"
            :key="s.key"
            :to="s.to"
            class="group flex items-center gap-4 rounded-[12px] border border-line bg-white p-4 transition-all duration-300 hover:border-brand-200 hover:shadow-card"
          >
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-brand-50 text-brand">
            <Bookmark :size="14" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13.5px] font-medium text-ink group-hover:text-brand-700">{{ s.title }}</p>
            <p class="mt-0.5 text-[11.5px] text-ink-faint">{{ s.badge }} · {{ s.subtitle }}</p>
          </div>
          <ArrowRight :size="14" class="shrink-0 text-ink-faint" />
          </RouterLink>
        </template>
      </div>

      <!-- 评论 -->
      <div v-else-if="tab === 'comments'" class="space-y-3">
        <div v-if="myCommentsLoading" class="space-y-3">
          <div class="h-20 animate-pulse rounded-[12px] bg-canvas" />
          <div class="h-20 animate-pulse rounded-[12px] bg-canvas" />
        </div>
        <p v-else-if="myCommentsError" class="rounded-[12px] border border-line bg-white p-5 text-center text-[13px] text-red-600">
          {{ myCommentsError }}
          <button class="ml-2 font-medium text-brand hover:underline" @click="loadCommunityData">重新加载</button>
        </p>
        <div v-else-if="!commentRows.length" class="rounded-[12px] border border-dashed border-line bg-white p-8 text-center">
          <p class="text-[13.5px] text-ink-muted">还没有发表过评论</p>
          <RouterLink to="/cases" class="mt-4 inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline">
            去社区大厅看看 <ArrowRight :size="13" />
          </RouterLink>
        </div>
        <template v-else>
          <div v-for="c in commentRows" :key="c.key" class="rounded-[12px] border border-line bg-white p-5">
            <div class="flex items-start gap-2.5">
              <MessageSquare :size="14" class="mt-0.5 shrink-0 text-ink-faint" />
              <p class="whitespace-pre-wrap text-[13px] leading-[1.8] text-ink/85">{{ c.body }}</p>
            </div>
            <div class="mt-3 flex items-center gap-2 border-t border-line/70 pt-3 text-[11.5px] text-ink-faint">
              <span>{{ c.time }}</span>
              <span class="h-2.5 w-px bg-line" />
              <RouterLink :to="c.to" class="truncate text-ink-muted hover:text-brand">
                评论于《{{ c.onTitle }}》
              </RouterLink>
            </div>
          </div>
        </template>
      </div>

      <!-- 分析记录 -->
      <div v-else-if="tab === 'analysis'" class="space-y-3">
        <RouterLink
          v-for="(r, i) in records"
          :key="i"
          to="/assistant"
          class="group flex items-center gap-4 rounded-[12px] border border-line bg-white p-4 transition-all duration-300 hover:border-brand-200 hover:shadow-card"
        >
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-brand-50 text-brand">
            <ScanSearch :size="14" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13.5px] font-medium text-ink group-hover:text-brand-700">{{ r.title }}</p>
            <p class="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-ink-faint">
              <Clock3 :size="11" /> {{ r.date }}
            </p>
          </div>
          <span class="rounded-md bg-canvas px-2 py-1 text-[10.5px] text-ink-muted">{{ r.status }}</span>
        </RouterLink>

        <!-- 维权进度 · 反馈结果 -->
        <div class="rounded-[12px] border border-line bg-white p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-[14px] font-semibold">反馈维权结果</h3>
              <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">
                告诉我们这件事最后怎么样了：有没有退款、追回多少钱。你的真实结果会帮助更多人，也可能在审核通过并脱敏后成为案例。
              </p>
            </div>
            <button
              v-if="!feedbackFormOpen"
              class="btn-primary !min-h-[40px] !text-[12.5px]"
              @click="feedbackFormOpen = true; feedbackSuccess = ''"
            >
              反馈结果
            </button>
          </div>

          <p v-if="feedbackSuccess" class="mt-4 rounded-[8px] bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-700">
            {{ feedbackSuccess }}
          </p>

          <!-- 反馈表单 -->
          <form v-if="feedbackFormOpen" class="mt-4 space-y-4 border-t border-line pt-4" @submit.prevent="submitFeedback">
            <div>
              <p class="text-[12px] font-medium text-ink">关联哪次诊断（可选）</p>
              <select v-model="feedbackDiagnosisId" class="mt-2 w-full rounded-[8px] border border-line bg-white px-3 py-2.5 text-[13px] text-ink outline-none focus:border-brand">
                <option value="">不关联具体诊断</option>
                <option v-for="r in records" :key="r.title" :value="r.title">{{ r.title }}</option>
              </select>
            </div>
            <div>
              <p class="text-[12px] font-medium text-ink">维权结果</p>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  v-for="o in OUTCOME_OPTIONS"
                  :key="o.value"
                  type="button"
                  class="rounded-full border px-3.5 py-2 text-[12.5px] transition-colors"
                  :class="feedbackOutcome === o.value ? 'border-brand bg-brand-50 font-medium text-brand-700' : 'border-line bg-white text-ink-muted hover:border-brand-200'"
                  @click="feedbackOutcome = o.value"
                >
                  {{ o.label }}
                </button>
              </div>
            </div>
            <div>
              <label class="text-[12px] font-medium text-ink" for="feedback-amount">追回金额（可选）</label>
              <input
                id="feedback-amount"
                v-model="feedbackAmount"
                type="text"
                maxlength="50"
                placeholder="例如：退了 1200 元 / 未追回"
                class="mt-2 w-full rounded-[8px] border border-line bg-white px-3 py-2.5 text-[13px] text-ink outline-none placeholder:text-ink-faint focus:border-brand"
              />
            </div>
            <div>
              <label class="text-[12px] font-medium text-ink" for="feedback-content">经过与结果描述</label>
              <textarea
                id="feedback-content"
                v-model="feedbackContent"
                rows="4"
                maxlength="2000"
                placeholder="简单说说事情最后怎么解决的：商家怎么回应的、走了哪些步骤、等了多久……"
                class="mt-2 w-full resize-none rounded-[8px] border border-line bg-white px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none placeholder:text-ink-faint focus:border-brand"
              />
              <p class="mt-1 text-right text-[11px] text-ink-faint">{{ feedbackContent.length }} / 2000</p>
            </div>
            <label class="flex cursor-pointer items-start gap-2 text-[12.5px] leading-relaxed text-ink-muted">
              <input v-model="feedbackConsent" type="checkbox" class="mt-0.5 h-4 w-4 shrink-0 accent-[#2563eb]" />
              <span>同意在审核通过并脱敏后公开为案例（不勾选也不会影响你使用；勾选了也仍需人工审核通过才可能公开）</span>
            </label>
            <p v-if="feedbackError" class="text-[12.5px] text-red-600">{{ feedbackError }}</p>
            <div class="flex gap-2">
              <button type="submit" class="btn-primary !min-h-[44px] !text-[13px]" :disabled="feedbackSubmitting">
                {{ feedbackSubmitting ? '提交中…' : '提交反馈' }}
              </button>
              <button type="button" class="btn-secondary !min-h-[44px] !text-[13px]" @click="feedbackFormOpen = false; feedbackError = ''">
                取消
              </button>
            </div>
          </form>

          <!-- 本人已提交的反馈 -->
          <div class="mt-5 border-t border-line pt-4">
            <p class="text-[12px] font-medium text-ink">我提交的反馈</p>
            <div v-if="feedbacksLoading" class="mt-3 space-y-2">
              <div class="h-16 animate-pulse rounded-[8px] bg-canvas" />
            </div>
            <p v-else-if="feedbacksError" class="mt-3 text-[12.5px] text-red-600">
              {{ feedbacksError }}
              <button class="ml-2 font-medium text-brand hover:underline" @click="feedbacksLoaded = false; loadMyFeedback()">重新加载</button>
            </p>
            <p v-else-if="!feedbacks.length" class="mt-3 text-[12.5px] text-ink-faint">还没有提交过维权结果反馈。</p>
            <ul v-else class="mt-3 space-y-3">
              <li v-for="f in feedbacks" :key="f.id" class="rounded-[8px] border border-line bg-canvas/50 p-4">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="rounded-md bg-brand-50 px-1.5 py-[2px] text-[10.5px] font-medium text-brand-700">{{ outcomeLabel(f.outcome) }}</span>
                  <span v-if="f.amountRecovered" class="text-[11.5px] text-ink-muted">追回：{{ f.amountRecovered }}</span>
                  <span class="rounded-md px-1.5 py-[2px] text-[10.5px]" :class="reviewStatusClass(f.reviewStatus)">{{ reviewStatusLabel(f.reviewStatus) }}</span>
                  <span class="ml-auto text-[11px] text-ink-faint">{{ new Date(f.createdAt).toLocaleDateString('zh-CN') }}</span>
                </div>
                <p v-if="f.diagnosisId" class="mt-2 text-[11.5px] text-ink-faint">关联诊断：{{ f.diagnosisId }}</p>
                <p class="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink/85">{{ f.content }}</p>
                <p class="mt-2 text-[11px] text-ink-faint">
                  {{ f.consentToPublish ? '已同意在审核通过并脱敏后公开' : '未同意公开' }}
                  · {{ f.reviewStatus === 'pending' ? '正在等待人工审核，审核通过并脱敏后才可能公开' : f.reviewStatus === 'approved' ? '已通过审核' : '未通过审核，不会公开' }}
                </p>
              </li>
            </ul>
          </div>
        </div>

      </div>

      <!-- 快捷入口 -->
      <div class="mt-8 grid gap-2 sm:grid-cols-2">
        <RouterLink
          to="/legal"
          class="group flex items-center gap-3 rounded-[12px] border border-line bg-white px-4 py-3.5 transition-all duration-300 hover:border-brand-200 hover:shadow-card"
        >
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-brand-50 text-brand"><Scale :size="15" /></span>
          <span class="min-w-0">
            <span class="block text-[13px] font-medium text-ink group-hover:text-brand-700">法律条文库</span>
            <span class="mt-0.5 block text-[11px] text-ink-faint">70 条现行条文</span>
          </span>
        </RouterLink>
        <RouterLink
          to="/publish"
          class="group flex items-center gap-3 rounded-[12px] border border-line bg-white px-4 py-3.5 transition-all duration-300 hover:border-brand-200 hover:shadow-card"
        >
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-brand-50 text-brand"><Plus :size="15" /></span>
          <span class="min-w-0">
            <span class="block text-[13px] font-medium text-ink group-hover:text-brand-700">发布经历</span>
            <span class="mt-0.5 block text-[11px] text-ink-faint">让更多人少走弯路</span>
          </span>
        </RouterLink>
      </div>
    </div>
  </div>
</template>
