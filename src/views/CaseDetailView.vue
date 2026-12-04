<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import {
  ArrowLeft,
  Bookmark,
  Share2,
  ArrowRight,
  FileText,
  Scale,
  MapPin,
  ShieldCheck,
  ExternalLink,
  TriangleAlert,
  Send,
  Trash2,
} from 'lucide-vue-next';
import { getRawCase, getCaseById, cases } from '@/data/cases';
import { lawsForCase, lawForBase, relatedCases, tagName } from '@/data/kb';
import { useAuth } from '@/composables/useAuth';
import {
  listComments,
  createComment,
  deleteComment,
  checkFavorite,
  addFavorite,
  removeFavorite,
  timeAgo,
  communityErrorMessage,
  type Comment,
} from '@/composables/useCommunity';

const route = useRoute();
const { authed, userId } = useAuth();
const raw = computed(() => getRawCase(String(route.params.id)) ?? getRawCase(cases[0].id)!);
const laws = computed(() => lawsForCase(raw.value));
const similar = computed(() => relatedCases(raw.value, 3));

const saved = ref(false);
const favBusy = ref(false);
const needLogin = ref(false);
const toast = ref('');

/** 评论（targetType 'case'）：列表按时间从旧到新，登录后可发表、删自己的。 */
const comments = ref<Comment[]>([]);
const commentsLoading = ref(false);
const commentBody = ref('');
const commentBusy = ref(false);
const commentError = ref('');
const commentValid = computed(() => {
  const len = commentBody.value.trim().length;
  return len >= 1 && len <= 1000;
});

async function loadFavorite() {
  if (!authed.value) {
    saved.value = false;
    return;
  }
  try {
    const { favorited } = await checkFavorite({ targetType: 'case', targetId: raw.value.id });
    saved.value = favorited;
  } catch {
    // 收藏状态查不到不阻断正文展示
  }
}

async function loadComments() {
  commentsLoading.value = true;
  try {
    const { comments: list } = await listComments({
      targetType: 'case',
      targetId: raw.value.id,
      limit: 100,
    });
    comments.value = list;
  } catch {
    comments.value = [];
  } finally {
    commentsLoading.value = false;
  }
}

async function toggleFavorite() {
  if (!authed.value) {
    needLogin.value = true;
    return;
  }
  needLogin.value = false;
  favBusy.value = true;
  try {
    if (saved.value) {
      await removeFavorite({ targetType: 'case', targetId: raw.value.id });
      saved.value = false;
    } else {
      await addFavorite({ targetType: 'case', targetId: raw.value.id });
      saved.value = true;
    }
  } catch (err) {
    toast.value = communityErrorMessage(err);
    setTimeout(() => (toast.value = ''), 2500);
  } finally {
    favBusy.value = false;
  }
}

async function submitComment() {
  if (!commentValid.value || commentBusy.value) return;
  if (!authed.value) {
    needLogin.value = true;
    return;
  }
  commentBusy.value = true;
  commentError.value = '';
  try {
    const { comment } = await createComment({
      targetType: 'case',
      targetId: raw.value.id,
      body: commentBody.value.trim(),
    });
    comments.value = [...comments.value, comment];
    commentBody.value = '';
  } catch (err) {
    commentError.value = communityErrorMessage(err);
  } finally {
    commentBusy.value = false;
  }
}

async function removeComment(c: Comment) {
  try {
    await deleteComment(c.id);
    comments.value = comments.value.filter((x) => x.id !== c.id);
  } catch (err) {
    commentError.value = communityErrorMessage(err);
  }
}

onMounted(() => {
  void loadFavorite();
  void loadComments();
});

watch(
  () => route.params.id,
  () => {
    void loadFavorite();
    void loadComments();
  },
);

/** 真实案例没有逐日时间线，按「进入官方渠道 → 争议焦点 → 处理结果」三段呈现。 */
const steps = computed(() => [
  {
    label: '受理',
    title: '进入官方渠道',
    desc: `本案属于${raw.value.sourceType}，由官方渠道受理并公开发布，事实经过已做脱敏改写。`,
  },
  { label: '争点', title: '争议焦点', desc: raw.value.disputeFocus },
  { label: '结果', title: '处理结果', desc: raw.value.outcome },
]);

async function share() {
  try {
    await navigator.clipboard.writeText(window.location.href);
    toast.value = '链接已复制';
  } catch {
    toast.value = '请复制浏览器地址栏链接';
  }
  setTimeout(() => (toast.value = ''), 2000);
}
</script>

<template>
  <div class="page-wrap py-6 sm:py-8">
    <RouterLink to="/cases" class="inline-flex items-center gap-1.5 text-[13px] text-ink-muted transition-colors hover:text-ink">
      <ArrowLeft :size="15" /> 返回案例列表
    </RouterLink>

    <div class="mt-5 grid gap-8 lg:mt-6 lg:grid-cols-[minmax(0,1.7fr)_320px] lg:gap-10">
      <!-- 正文 -->
      <article>
        <div class="flex flex-wrap items-center gap-2">
          <span class="rounded-md bg-canvas px-2 py-1 text-[11.5px] text-ink-muted">{{ raw.category.name }}</span>
          <span class="inline-flex items-center gap-1 rounded-md border border-emerald-100 bg-emerald-50 px-2 py-1 text-[11.5px] text-emerald-700">
            <ShieldCheck :size="12" /> {{ raw.sourceType }}
          </span>
          <span v-if="raw.region" class="inline-flex items-center gap-1 text-[11.5px] text-ink-faint">
            <MapPin :size="12" />{{ raw.region }}
          </span>
          <span v-if="raw.compensationRange" class="text-[11.5px] text-ink-faint">结果 {{ raw.compensationRange }}</span>
        </div>

        <h1 class="mt-3.5 text-[24px] leading-[1.35] tracking-[-0.03em] sm:mt-4 sm:text-[31px]">
          {{ raw.title }}
        </h1>

        <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line pb-4 sm:mt-5 sm:pb-5">
          <div class="flex items-center gap-2.5">
            <span class="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-[12px] font-medium text-brand-700">官</span>
            <div class="leading-tight">
              <p class="text-[13px] font-medium text-ink">{{ raw.author }}</p>
              <p class="mt-0.5 text-[11.5px] text-ink-faint">官方发布 · 已脱敏改写</p>
            </div>
          </div>
          <span class="hidden h-3 w-px bg-line sm:block" />
          <span class="text-[12px] text-ink-faint">发布 {{ raw.publishedAt }}</span>
        </div>

        <section class="mt-6 sm:mt-8">
          <h2 class="text-[17px] sm:text-[18px]">事件经过</h2>
          <p class="mt-3 text-[14px] leading-[1.9] text-ink/85 sm:text-[14.5px]">{{ raw.facts }}</p>
          <div class="mt-4 flex flex-wrap gap-2">
            <span
              v-for="t in raw.scenarioTags"
              :key="t"
              class="inline-flex items-center rounded-md bg-brand-50/70 px-2.5 py-1.5 text-[12px] text-brand-900"
            >
              {{ tagName(t) }}
            </span>
          </div>
        </section>

        <!-- 处理过程 -->
        <section class="mt-8 sm:mt-10">
          <div class="flex items-center justify-between">
            <h2 class="text-[17px] sm:text-[18px]">处理过程</h2>
            <span class="text-[11.5px] text-ink-faint">三段式</span>
          </div>

          <ol class="relative mt-5">
            <li v-for="(node, i) in steps" :key="i" class="relative flex gap-4 pb-6 last:pb-0">
              <div class="relative flex w-4 shrink-0 justify-center">
                <span
                  class="absolute top-2 h-full w-px bg-[#DCE4EF]"
                  :aria-hidden="true"
                />
                <span
                  class="relative z-10 mt-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white"
                  :class="i === 2 ? 'bg-emerald-500' : 'bg-brand'"
                />
              </div>
              <div class="min-w-0 flex-1 pb-1">
                <div class="flex flex-wrap items-center gap-2.5">
                  <span class="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-faint">{{ node.label }}</span>
                  <span class="text-[13.5px] font-medium text-ink">{{ node.title }}</span>
                </div>
                <p class="mt-1.5 text-[13px] leading-[1.8] text-ink-muted">{{ node.desc }}</p>
              </div>
            </li>
          </ol>
        </section>

        <!-- 引用法条 -->
        <section class="mt-8 sm:mt-10">
          <div class="flex items-center justify-between">
            <h2 class="text-[17px] sm:text-[18px]">适用法律条文</h2>
            <RouterLink to="/legal" class="text-[12px] text-ink-muted transition-colors hover:text-brand">
              全部条文
            </RouterLink>
          </div>

          <div class="mt-3.5 space-y-3">
            <RouterLink
              v-for="base in raw.legalBases"
              :key="`${base.law}-${base.article}`"
              :to="`/legal?focus=${lawForBase(base)?.id ?? ''}`"
              class="group block rounded-[12px] border border-line bg-white p-4 transition-all duration-300 hover:border-brand-200 hover:shadow-soft"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-[12px] text-ink-faint">{{ base.law }}</p>
                  <p class="mt-1 text-[14.5px] font-medium text-ink transition-colors group-hover:text-brand-700">
                    {{ base.article
                    }}<span v-if="lawForBase(base)?.articleTitle" class="text-ink-muted"> · {{ lawForBase(base)!.articleTitle }}</span>
                  </p>
                </div>
                <ArrowRight :size="15" class="mt-1 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
              </div>
              <p v-if="lawForBase(base)?.quote" class="mt-2.5 border-l border-brand-200 pl-3 text-[12.5px] leading-[1.75] text-ink-muted">
                「{{ lawForBase(base)!.quote }}」
              </p>
              <p v-else-if="lawForBase(base)?.summary" class="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.75] text-ink-muted">
                {{ lawForBase(base)!.summary }}
              </p>
            </RouterLink>
          </div>
        </section>

        <!-- 消费者提示 -->
        <section v-if="raw.consumerTips.length" class="mt-8 sm:mt-10">
          <h2 class="text-[17px] sm:text-[18px]">这类情况可以这样做</h2>
          <ul class="mt-4 space-y-3">
            <li v-for="(tip, i) in raw.consumerTips" :key="i" class="flex gap-3">
              <span class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-50 text-[11px] font-medium text-brand-700">
                {{ i + 1 }}
              </span>
              <p class="text-[13.5px] leading-[1.8] text-ink/80">{{ tip }}</p>
            </li>
          </ul>
        </section>

        <!-- 证据清单 -->
        <section v-if="raw.evidenceList.length" class="mt-8 sm:mt-10">
          <div class="flex items-center gap-2">
            <FileText :size="15" class="text-ink-faint" />
            <h2 class="text-[15px]">需要保留的证据</h2>
          </div>
          <div class="mt-3.5 flex flex-wrap gap-2">
            <span v-for="e in raw.evidenceList" :key="e" class="chip !cursor-default text-[12px]">{{ e }}</span>
          </div>
        </section>

        <!-- 来源 -->
        <section class="mt-8 rounded-[12px] border border-line bg-canvas/50 p-4 sm:mt-10">
          <p class="text-[12px] leading-[1.75] text-ink-muted">
            本案例由 {{ raw.sourceOrg }} 公开发布，已做脱敏改写，仅保留与法律判断相关的事实。
          </p>
          <a
            v-if="raw.sourceUrl"
            :href="raw.sourceUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-2 inline-flex items-center gap-1.5 text-[12px] text-brand transition-colors hover:text-brand-700"
          >
            查看原始发布页 <ExternalLink :size="12" />
          </a>
        </section>

        <!-- 评论（放在来源说明之后、互动行之前） -->
        <section class="mt-8 sm:mt-10">
          <div class="flex items-baseline justify-between">
            <h2 class="text-[17px] sm:text-[18px]">评论</h2>
            <span class="text-[12px] text-ink-faint">{{ comments.length }} 条</span>
          </div>

          <div v-if="commentsLoading" class="mt-4 space-y-3">
            <div class="h-16 animate-pulse rounded-[12px] bg-canvas" />
            <div class="h-16 animate-pulse rounded-[12px] bg-canvas" />
          </div>
          <div v-else-if="comments.length" class="mt-4 space-y-3">
            <div v-for="c in comments" :key="c.id" class="rounded-[12px] border border-line bg-white p-4">
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-2">
                  <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-50 text-[11px] font-medium text-brand-700">
                    {{ (c.authorName || '用').slice(0, 1) }}
                  </span>
                  <span class="text-[13px] font-medium text-ink">{{ c.authorName }}</span>
                  <span class="text-[11.5px] text-ink-faint">{{ timeAgo(c.createdAt) }}</span>
                </div>
                <button
                  v-if="c.authorId && c.authorId === userId"
                  class="inline-flex items-center gap-1 text-[12px] text-ink-faint transition-colors hover:text-red-600"
                  @click="removeComment(c)"
                >
                  <Trash2 :size="13" /> 删除
                </button>
              </div>
              <p class="mt-2.5 whitespace-pre-wrap pl-9 text-[13.5px] leading-[1.8] text-ink/85">{{ c.body }}</p>
            </div>
          </div>
          <div v-else class="mt-4 rounded-[12px] border border-dashed border-line bg-white p-6 text-center">
            <p class="text-[13px] text-ink-muted">还没有人评论，来聊聊你的看法吧</p>
          </div>

          <div v-if="authed" class="mt-4">
            <textarea
              v-model="commentBody"
              rows="3"
              maxlength="1000"
              class="w-full resize-none rounded-[10px] border border-line p-4 text-[15px] leading-[1.8] outline-none transition-all placeholder:text-ink-faint focus:border-brand-300 focus:shadow-[0_0_0_4px_rgba(37,99,235,0.08)]"
              placeholder="写下你的看法或补充（1～1000 字）"
            />
            <div class="mt-2 flex items-center justify-between">
              <span class="text-[11.5px] tabular text-ink-faint">{{ commentBody.trim().length }} / 1000</span>
              <button class="btn-primary !min-h-[40px] !px-4 !text-[13px]" :disabled="!commentValid || commentBusy" @click="submitComment">
                <Send :size="14" /> {{ commentBusy ? '发送中…' : '发表评论' }}
              </button>
            </div>
            <p v-if="commentError" class="mt-2 text-[12.5px] text-red-600">{{ commentError }}</p>
          </div>
          <div v-else class="mt-4 rounded-[12px] border border-dashed border-line bg-white px-5 py-6 text-center">
            <p class="text-[13px] text-ink-muted">登录后可以发表评论</p>
            <RouterLink :to="`/login?redirect=/cases/${raw.id}`" class="btn-primary mt-3 !min-h-[40px] !px-4 !text-[13px]">
              登录 / 注册
            </RouterLink>
          </div>
        </section>

        <p class="mt-4 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-faint">
          <TriangleAlert :size="12" class="mt-0.5 shrink-0" />
          案例仅供参考，不构成法律意见；不同地区的处理口径可能不同，重大纠纷建议咨询执业律师。
        </p>

        <!-- 互动 -->
        <div class="mt-8 flex flex-wrap items-center gap-2.5 border-t border-line pt-5 sm:mt-10 sm:pt-6">
          <button
            class="inline-flex h-11 items-center gap-2 rounded-[9px] border px-4 text-[13px] transition-all duration-200 active:scale-95"
            :class="saved ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-muted hover:text-ink'"
            :disabled="favBusy"
            @click="toggleFavorite"
          >
            <Bookmark :size="15" :class="saved ? 'fill-brand text-brand animate-pop-in' : ''" />
            {{ saved ? '已收藏' : '收藏' }}
          </button>
          <button class="inline-flex h-11 items-center gap-2 rounded-[9px] border border-line bg-white px-4 text-[13px] text-ink-muted transition-all hover:text-ink active:scale-95" @click="share">
            <Share2 :size="15" /> 分享
          </button>
          <transition
            enter-active-class="transition duration-200"
            enter-from-class="opacity-0 translate-y-1"
            leave-active-class="transition duration-150"
            leave-to-class="opacity-0"
          >
            <span v-if="toast" class="ml-1 rounded-md bg-ink px-2.5 py-1.5 text-[12px] text-white">{{ toast }}</span>
          </transition>
        </div>
        <div
          v-if="needLogin"
          class="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-brand-100 bg-brand-50/60 px-4 py-3 text-[13px] text-ink"
        >
          <span>登录后才能收藏和评论。</span>
          <RouterLink :to="`/login?redirect=/cases/${raw.id}`" class="font-medium text-brand hover:underline">
            去登录
          </RouterLink>
        </div>
      </article>

      <!-- 侧边栏 -->
      <aside class="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
        <div class="card p-5">
          <div class="flex items-center justify-between">
            <h3 class="text-[14px] font-semibold">相似案例</h3>
            <span class="text-[11px] text-ink-faint">按类别与标签</span>
          </div>
          <div v-if="similar.length" class="mt-3.5 space-y-1">
            <RouterLink
              v-for="s in similar"
              :key="s.id"
              :to="`/cases/${s.id}`"
              class="group block rounded-[10px] p-2.5 transition-colors hover:bg-canvas"
            >
              <p class="line-clamp-2 text-[13px] leading-[1.6] text-ink transition-colors group-hover:text-brand-700">
                {{ s.title }}
              </p>
              <p class="mt-1.5 flex items-center gap-2 text-[11px] text-ink-faint">
                <span>{{ s.category.name }}</span>
                <span class="h-2.5 w-px bg-line" />
                <span>{{ s.sourceType }}</span>
              </p>
            </RouterLink>
          </div>
          <p v-else class="mt-3 text-[12.5px] leading-relaxed text-ink-muted">暂无同类案例，可先看法律条文库。</p>
        </div>

        <div class="card p-5">
          <div class="flex items-center gap-2 text-ink">
            <Scale :size="15" class="text-brand" />
            <h3 class="text-[14px] font-semibold">相关法条</h3>
          </div>
          <div class="mt-3 space-y-2">
            <RouterLink
              v-for="(l, i) in laws.slice(0, 3)"
              :key="l.id"
              :to="`/legal?focus=${l.id}`"
              class="block rounded-[9px] px-2 py-2 transition-colors hover:bg-canvas"
            >
              <p class="text-[12.5px] font-medium text-ink">{{ l.lawShort }} {{ l.articleNo }}</p>
              <p class="mt-0.5 line-clamp-1 text-[11.5px] text-ink-faint">{{ l.articleTitle }}</p>
            </RouterLink>
            <p v-if="!laws.length" class="text-[12.5px] text-ink-muted">该案例未标注具体条文。</p>
          </div>
        </div>

        <div class="overflow-hidden rounded-[14px] border border-brand-100 bg-brand-50/60 p-5">
          <div class="flex items-center gap-2 text-brand-700">
            <Scale :size="15" />
            <span class="text-[12px] font-medium">遇到类似问题？</span>
          </div>
          <p class="mt-2 text-[12.5px] leading-[1.7] text-brand-900/70">
            描述你的情况，助手会比对相似案例并整理应对步骤。
          </p>
          <RouterLink to="/assistant" class="btn-primary mt-4 w-full !min-h-[44px] !text-[13px]">
            免费分析一次 <ArrowRight :size="15" />
          </RouterLink>
          <p class="mt-3 text-[11px] leading-relaxed text-brand-900/45">
            案例分析不构成法律意见，重大纠纷建议咨询执业律师。
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>
