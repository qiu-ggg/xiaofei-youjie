<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  Bookmark,
  MessageSquare,
  Trash2,
  Send,
  PenLine,
  TriangleAlert,
} from 'lucide-vue-next';
import {
  getPost,
  listComments,
  createComment,
  deleteComment,
  deletePost,
  checkFavorite,
  addFavorite,
  removeFavorite,
  createConversation,
  categoryLabel,
  postStatusLabel,
  postStatusClass,
  timeAgo,
  communityErrorMessage,
  isCommunityError,
  type Post,
  type Comment,
} from '@/composables/useCommunity';
import { useAuth } from '@/composables/useAuth';

const route = useRoute();
const router = useRouter();
const { authed, userId } = useAuth();

const post = ref<Post | null>(null);
const loading = ref(true);
const notFound = ref(false);
const loadError = ref('');

const comments = ref<Comment[]>([]);
const commentsLoading = ref(false);
const commentBody = ref('');
const commentBusy = ref(false);
const commentError = ref('');

const favorited = ref(false);
const favBusy = ref(false);
const needLogin = ref(false);
const actionError = ref('');
const deleting = ref(false);
const dmBusy = ref(false);

const isMine = computed(() => !!post.value && !!userId.value && post.value.authorId === userId.value);
const canDm = computed(
  () => !!post.value && !post.value.anonymous && !!post.value.authorId && !isMine.value,
);
const commentValid = computed(() => {
  const len = commentBody.value.trim().length;
  return len >= 1 && len <= 1000;
});

async function load() {
  const id = String(route.params.id);
  loading.value = true;
  notFound.value = false;
  loadError.value = '';
  try {
    const { post: p } = await getPost(id);
    post.value = p;
    favorited.value = p.favoritedByMe;
  } catch (err) {
    if (isCommunityError(err) && err.code === 'NOT_FOUND') notFound.value = true;
    else loadError.value = communityErrorMessage(err);
  } finally {
    loading.value = false;
  }
  if (!post.value) return;
  void loadComments();
  if (authed.value) {
    try {
      const { favorited: f } = await checkFavorite({ targetType: 'post', targetId: post.value.id });
      favorited.value = f;
    } catch {
      // 收藏状态查不到不阻断正文展示
    }
  }
}

async function loadComments() {
  if (!post.value) return;
  commentsLoading.value = true;
  try {
    const { comments: list } = await listComments({
      targetType: 'post',
      targetId: post.value.id,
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
  if (!post.value) return;
  if (!authed.value) {
    needLogin.value = true;
    return;
  }
  needLogin.value = false;
  favBusy.value = true;
  actionError.value = '';
  try {
    if (favorited.value) {
      await removeFavorite({ targetType: 'post', targetId: post.value.id });
      favorited.value = false;
      post.value.favoriteCount = Math.max(0, post.value.favoriteCount - 1);
    } else {
      await addFavorite({ targetType: 'post', targetId: post.value.id });
      favorited.value = true;
      post.value.favoriteCount += 1;
    }
  } catch (err) {
    actionError.value = communityErrorMessage(err);
  } finally {
    favBusy.value = false;
  }
}

async function submitComment() {
  if (!post.value || !commentValid.value || commentBusy.value) return;
  if (!authed.value) {
    needLogin.value = true;
    return;
  }
  commentBusy.value = true;
  commentError.value = '';
  try {
    const { comment } = await createComment({
      targetType: 'post',
      targetId: post.value.id,
      body: commentBody.value.trim(),
    });
    comments.value = [...comments.value, comment];
    post.value.commentCount += 1;
    commentBody.value = '';
  } catch (err) {
    commentError.value = communityErrorMessage(err);
  } finally {
    commentBusy.value = false;
  }
}

async function removeComment(c: Comment) {
  if (!post.value) return;
  try {
    await deleteComment(c.id);
    comments.value = comments.value.filter((x) => x.id !== c.id);
    post.value.commentCount = Math.max(0, post.value.commentCount - 1);
  } catch (err) {
    commentError.value = communityErrorMessage(err);
  }
}

async function removePost() {
  if (!post.value || deleting.value) return;
  if (!window.confirm('确定要删除这条分享吗？删除后无法恢复。')) return;
  deleting.value = true;
  try {
    await deletePost(post.value.id);
    void router.push('/cases');
  } catch (err) {
    actionError.value = communityErrorMessage(err);
  } finally {
    deleting.value = false;
  }
}

async function startDm() {
  if (!post.value || !canDm.value || dmBusy.value) return;
  if (!authed.value) {
    needLogin.value = true;
    return;
  }
  dmBusy.value = true;
  actionError.value = '';
  try {
    const { conversation } = await createConversation({
      otherUserId: post.value.authorId,
      otherUserName: post.value.authorName,
    });
    void router.push(`/messages/${conversation.id}`);
  } catch (err) {
    actionError.value = communityErrorMessage(err);
  } finally {
    dmBusy.value = false;
  }
}

onMounted(load);
watch(
  () => route.params.id,
  () => {
    void load();
  },
);
</script>

<template>
  <div class="page-wrap py-6 sm:py-8">
    <RouterLink to="/cases" class="inline-flex items-center gap-1.5 text-[13px] text-ink-muted transition-colors hover:text-ink">
      <ArrowLeft :size="15" /> 返回社区大厅
    </RouterLink>

    <div v-if="loading" class="mt-8 space-y-4">
      <div class="h-6 w-2/3 animate-pulse rounded bg-canvas" />
      <div class="h-4 w-1/3 animate-pulse rounded bg-canvas" />
      <div class="card h-48 animate-pulse" />
    </div>

    <div v-else-if="notFound" class="card mt-8 px-6 py-20 text-center">
      <p class="text-[15px] font-medium">这条分享不存在或已被删除</p>
      <p class="mt-2 text-[13px] text-ink-muted">可能作者已经删除了它，或者链接不对。</p>
      <RouterLink to="/cases" class="btn-primary mt-6 !min-h-[44px] !text-[13px]">回社区大厅看看</RouterLink>
    </div>

    <div v-else-if="loadError" class="card mt-8 px-6 py-20 text-center">
      <p class="text-[15px] font-medium">加载失败</p>
      <p class="mt-2 text-[13px] text-ink-muted">{{ loadError }}</p>
      <button class="btn-primary mt-6 !min-h-[44px] !text-[13px]" @click="load">重新加载</button>
    </div>

    <div v-else-if="post" class="mt-5 grid gap-8 lg:mt-6 lg:grid-cols-[minmax(0,1.7fr)_320px] lg:gap-10">
      <article>
        <div class="flex flex-wrap items-center gap-2">
          <span class="inline-flex items-center rounded-md border border-brand-100 bg-brand-50 px-2 py-1 text-[11.5px] text-brand-700">
            用户分享
          </span>
          <span class="rounded-md bg-canvas px-2 py-1 text-[11.5px] text-ink-muted">{{ categoryLabel(post.category) }}</span>
          <span class="rounded-md border px-1.5 py-[2px] text-[11px]" :class="postStatusClass(post.status)">
            {{ postStatusLabel(post.status) }}
          </span>
          <span v-if="post.amountText" class="text-[11.5px] text-ink-faint">涉及金额 {{ post.amountText }}</span>
          <span v-if="post.happenedAt" class="text-[11.5px] text-ink-faint">{{ post.happenedAt }}</span>
        </div>

        <h1 class="mt-3.5 text-[24px] leading-[1.35] tracking-[-0.03em] sm:mt-4 sm:text-[31px]">
          {{ post.title }}
        </h1>

        <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line pb-4 sm:mt-5 sm:pb-5">
          <div class="flex items-center gap-2.5">
            <span class="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-[12px] font-medium text-brand-700">
              {{ post.anonymous ? '匿' : (post.authorName || '用').slice(0, 1) }}
            </span>
            <div class="leading-tight">
              <p class="text-[13px] font-medium text-ink">{{ post.authorName }}</p>
              <p class="mt-0.5 text-[11.5px] text-ink-faint">用户分享 · 非官方案例</p>
            </div>
          </div>
          <span class="hidden h-3 w-px bg-line sm:block" />
          <span class="text-[12px] text-ink-faint">{{ timeAgo(post.createdAt) }}</span>
          <span class="text-[12px] text-ink-faint">{{ post.commentCount }} 条评论 · {{ post.favoriteCount }} 人收藏</span>
        </div>

        <section class="mt-6 sm:mt-8">
          <h2 class="text-[17px] sm:text-[18px]">事件经过</h2>
          <p class="mt-3 whitespace-pre-wrap text-[14px] leading-[1.9] text-ink/85 sm:text-[14.5px]">{{ post.body }}</p>
        </section>

        <section v-if="post.actionsTaken" class="mt-8 sm:mt-10">
          <h2 class="text-[17px] sm:text-[18px]">已采取的措施</h2>
          <p class="mt-3 whitespace-pre-wrap text-[14px] leading-[1.9] text-ink/85">{{ post.actionsTaken }}</p>
        </section>

        <section v-if="post.outcome" class="mt-8 sm:mt-10">
          <h2 class="text-[17px] sm:text-[18px]">最终结果</h2>
          <p class="mt-3 whitespace-pre-wrap text-[14px] leading-[1.9] text-ink/85">{{ post.outcome }}</p>
        </section>

        <p class="mt-8 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-ink-faint">
          <TriangleAlert :size="12" class="mt-0.5 shrink-0" />
          这是用户自己分享的经历，未经官方核实，仅供参考；不同地区的处理口径可能不同，重大纠纷建议咨询执业律师。
        </p>

        <!-- 操作 -->
        <div class="mt-6 flex flex-wrap items-center gap-2.5 border-t border-line pt-5">
          <button
            class="inline-flex h-11 items-center gap-2 rounded-[9px] border px-4 text-[13px] transition-all duration-200 active:scale-95"
            :class="favorited ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-muted hover:text-ink'"
            :disabled="favBusy"
            @click="toggleFavorite"
          >
            <Bookmark :size="15" :class="favorited ? 'fill-brand text-brand' : ''" />
            {{ favorited ? '已收藏' : '收藏' }}<span v-if="post.favoriteCount">（{{ post.favoriteCount }}）</span>
          </button>
          <button
            v-if="canDm"
            class="inline-flex h-11 items-center gap-2 rounded-[9px] border border-line bg-white px-4 text-[13px] text-ink-muted transition-all hover:text-ink active:scale-95"
            :disabled="dmBusy"
            @click="startDm"
          >
            <MessageSquare :size="15" /> {{ dmBusy ? '正在打开…' : '私信TA' }}
          </button>
          <button
            v-if="isMine"
            class="inline-flex h-11 items-center gap-2 rounded-[9px] border border-red-100 bg-white px-4 text-[13px] text-red-600 transition-all hover:bg-red-50 active:scale-95"
            :disabled="deleting"
            @click="removePost"
          >
            <Trash2 :size="15" /> {{ deleting ? '删除中…' : '删除这条分享' }}
          </button>
        </div>
        <div
          v-if="needLogin"
          class="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-brand-100 bg-brand-50/60 px-4 py-3 text-[13px] text-ink"
        >
          <span>登录后才能收藏、评论和私信。</span>
          <RouterLink :to="`/login?redirect=/posts/${post.id}`" class="font-medium text-brand hover:underline">
            去登录
          </RouterLink>
        </div>
        <p v-if="actionError" class="mt-3 text-[12.5px] text-red-600">{{ actionError }}</p>

        <!-- 评论 -->
        <section class="mt-10">
          <div class="flex items-baseline justify-between">
            <h2 class="text-[17px] sm:text-[18px]">评论</h2>
            <span class="text-[12px] text-ink-faint">{{ post.commentCount }} 条</span>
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
              placeholder="写下你的看法或建议（1～1000 字）"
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
            <RouterLink :to="`/login?redirect=/posts/${post.id}`" class="btn-primary mt-3 !min-h-[40px] !px-4 !text-[13px]">
              登录 / 注册
            </RouterLink>
          </div>
        </section>
      </article>

      <!-- 侧边栏 -->
      <aside class="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
        <div class="overflow-hidden rounded-[14px] border border-brand-100 bg-brand-50/60 p-5">
          <div class="flex items-center gap-2 text-brand-700">
            <PenLine :size="15" />
            <span class="text-[12px] font-medium">发布你的经历</span>
          </div>
          <p class="mt-2 text-[12.5px] leading-[1.7] text-brand-900/70">
            遇到过类似的消费问题？写下来，让遇到同样情况的人少走弯路。
          </p>
          <RouterLink to="/publish" class="btn-primary mt-4 w-full !min-h-[44px] !text-[13px]">
            写我的经历
          </RouterLink>
        </div>
        <div class="card p-5">
          <h3 class="text-[14px] font-semibold">这是一条用户分享</h3>
          <p class="mt-2 text-[12.5px] leading-[1.8] text-ink-muted">
            内容由用户自行发布，未经官方核实，与「官方案例」不同。想看经过核实的案例，请去社区大厅的官方案例区。
          </p>
          <RouterLink to="/cases" class="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline">
            去看官方案例 <ArrowLeft :size="13" class="rotate-180" />
          </RouterLink>
        </div>
      </aside>
    </div>
  </div>
</template>
