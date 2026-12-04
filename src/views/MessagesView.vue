<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ArrowLeft, MessageSquare, Send } from 'lucide-vue-next';
import {
  listConversations,
  listMessages,
  sendMessage,
  timeAgo,
  communityErrorMessage,
  type Conversation,
  type Message,
} from '@/composables/useCommunity';
import { useAuth } from '@/composables/useAuth';

const route = useRoute();
const router = useRouter();
const { authed, userId } = useAuth();

const conversations = ref<Conversation[]>([]);
const convLoading = ref(false);
const convError = ref('');

const messages = ref<Message[]>([]);
const msgLoading = ref(false);
const msgError = ref('');
const draft = ref('');
const sending = ref(false);

const scrollBox = ref<HTMLElement | null>(null);
const activeId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const activeConv = computed(() => conversations.value.find((c) => c.id === activeId.value));
const canSend = computed(() => draft.value.trim().length > 0 && draft.value.trim().length <= 2000);

function scrollToBottom() {
  void nextTick(() => {
    const el = scrollBox.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

async function loadConversations() {
  convLoading.value = true;
  convError.value = '';
  try {
    const { conversations: list } = await listConversations({ limit: 50 });
    conversations.value = list;
  } catch (err) {
    convError.value = communityErrorMessage(err);
  } finally {
    convLoading.value = false;
  }
}

async function loadMessages(id: string) {
  msgLoading.value = true;
  msgError.value = '';
  messages.value = [];
  try {
    // 服务端在拉取消息时把对方发来的未读标记为已读。
    const { messages: list } = await listMessages(id, { limit: 100 });
    messages.value = list;
    scrollToBottom();
    // 刷新会话列表，清掉刚读过的未读数。
    void loadConversations();
  } catch (err) {
    msgError.value = communityErrorMessage(err);
  } finally {
    msgLoading.value = false;
  }
}

async function send() {
  if (!activeId.value || !canSend.value || sending.value) return;
  const body = draft.value.trim();
  sending.value = true;
  try {
    const { message } = await sendMessage(activeId.value, body);
    messages.value = [...messages.value, message];
    draft.value = '';
    scrollToBottom();
    void loadConversations();
  } catch (err) {
    msgError.value = communityErrorMessage(err);
  } finally {
    sending.value = false;
  }
}

function openChat(id: string) {
  void router.push(`/messages/${id}`);
}

function backToList() {
  void router.push('/messages');
}

onMounted(() => {
  if (!authed.value) return;
  void loadConversations();
  if (activeId.value) void loadMessages(activeId.value);
});

watch(
  () => route.params.id,
  (id) => {
    if (typeof id === 'string' && id) void loadMessages(id);
    else messages.value = [];
  },
);

watch(authed, (v) => {
  if (v) {
    void loadConversations();
    if (activeId.value) void loadMessages(activeId.value);
  }
});
</script>

<template>
  <div class="page-wrap py-6 sm:py-8">
    <h1 class="text-[22px] tracking-[-0.02em] sm:text-[26px]">私信</h1>
    <p class="mt-1.5 text-[13px] text-ink-muted">和分享经历的用户聊聊细节，互相帮一把。</p>

    <!-- 未登录 -->
    <div v-if="!authed" class="mt-8 rounded-[14px] border border-dashed border-line bg-white px-6 py-12 text-center">
      <p class="text-[14px] text-ink">登录后才能查看和发送私信</p>
      <p class="mt-2 text-[12.5px] text-ink-faint">私信只在你和对方之间可见。</p>
      <RouterLink to="/login?redirect=/messages" class="btn-primary mt-5 !min-h-[44px] !px-5 !text-[13px]">
        登录 / 注册
      </RouterLink>
    </div>

    <div v-else class="mt-6 grid gap-4 md:grid-cols-[320px_minmax(0,1fr)]">
      <!-- 会话列表 -->
      <div
        class="card overflow-hidden"
        :class="activeId ? 'hidden md:block' : 'block'"
      >
        <div class="border-b border-line px-4 py-3.5">
          <p class="text-[13px] font-semibold">全部会话</p>
        </div>
        <div v-if="convLoading" class="space-y-3 p-4">
          <div class="h-12 animate-pulse rounded-[10px] bg-canvas" />
          <div class="h-12 animate-pulse rounded-[10px] bg-canvas" />
          <div class="h-12 animate-pulse rounded-[10px] bg-canvas" />
        </div>
        <p v-else-if="convError" class="p-5 text-[13px] text-red-600">{{ convError }}</p>
        <div v-else-if="conversations.length" class="max-h-[60vh] divide-y divide-line/70 overflow-y-auto md:max-h-[calc(100vh-260px)]">
          <button
            v-for="c in conversations"
            :key="c.id"
            class="flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-canvas/60"
            :class="c.id === activeId ? 'bg-brand-50/50' : ''"
            @click="openChat(c.id)"
          >
            <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-50 text-[13px] font-medium text-brand-700">
              {{ (c.otherUserName || '用').slice(0, 1) }}
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center justify-between gap-2">
                <span class="truncate text-[13.5px] font-medium text-ink">{{ c.otherUserName }}</span>
                <span class="shrink-0 text-[11px] text-ink-faint">{{ c.lastMessageAt ? timeAgo(c.lastMessageAt) : '' }}</span>
              </span>
              <span class="mt-0.5 flex items-center justify-between gap-2">
                <span class="truncate text-[12px] text-ink-muted">{{ c.lastMessagePreview || '还没有消息' }}</span>
                <span
                  v-if="c.unreadCount > 0"
                  class="grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-brand px-1 text-[10.5px] font-medium text-white"
                >
                  {{ c.unreadCount > 99 ? '99+' : c.unreadCount }}
                </span>
              </span>
            </span>
          </button>
        </div>
        <div v-else class="flex flex-col items-center px-6 py-14 text-center">
          <span class="grid h-12 w-12 place-items-center rounded-full bg-canvas text-ink-faint">
            <MessageSquare :size="20" />
          </span>
          <p class="mt-4 text-[13.5px] font-medium">还没有私信</p>
          <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
            在用户分享的详情页点「私信TA」，就能和对方聊聊。
          </p>
          <RouterLink to="/cases" class="btn-secondary mt-5 !min-h-[40px] !text-[13px]">去社区大厅看看</RouterLink>
        </div>
      </div>

      <!-- 聊天区 -->
      <div
        class="card flex min-h-[480px] flex-col overflow-hidden"
        :class="activeId ? 'flex' : 'hidden md:flex'"
      >
        <template v-if="!activeId">
          <div class="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <span class="grid h-12 w-12 place-items-center rounded-full bg-canvas text-ink-faint">
              <MessageSquare :size="20" />
            </span>
            <p class="mt-4 text-[13.5px] font-medium">选一个会话开始聊天</p>
            <p class="mt-1.5 text-[12.5px] text-ink-muted">左侧列表里点任意对话，就能在这里继续聊。</p>
          </div>
        </template>

        <template v-else>
          <div class="flex items-center gap-2 border-b border-line px-4 py-3">
            <button class="grid h-9 w-9 place-items-center rounded-md text-ink-muted hover:bg-canvas md:hidden" aria-label="返回会话列表" @click="backToList">
              <ArrowLeft :size="17" />
            </button>
            <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-50 text-[13px] font-medium text-brand-700">
              {{ (activeConv?.otherUserName || '用').slice(0, 1) }}
            </span>
            <div class="min-w-0 leading-tight">
              <p class="truncate text-[14px] font-medium text-ink">{{ activeConv?.otherUserName ?? '对方' }}</p>
              <p class="text-[11px] text-ink-faint">私信只在你们两人之间可见</p>
            </div>
          </div>

          <div ref="scrollBox" class="flex-1 space-y-3 overflow-y-auto bg-canvas/40 px-4 py-5">
            <div v-if="msgLoading" class="space-y-3">
              <div class="h-10 w-2/3 animate-pulse rounded-[12px] bg-white" />
              <div class="ml-auto h-10 w-1/2 animate-pulse rounded-[12px] bg-brand-100" />
            </div>
            <p v-else-if="msgError" class="py-10 text-center text-[13px] text-red-600">{{ msgError }}</p>
            <div v-else-if="!messages.length" class="py-10 text-center text-[13px] text-ink-muted">
              还没有消息，打个招呼吧。
            </div>
            <template v-else>
              <div v-for="m in messages" :key="m.id" class="flex" :class="m.senderId === userId ? 'justify-end' : 'justify-start'">
              <div
                class="max-w-[75%] rounded-[14px] px-3.5 py-2.5"
                :class="
                  m.senderId === userId
                    ? 'rounded-br-[4px] bg-brand text-[13.5px] leading-[1.7] text-white'
                    : 'rounded-bl-[4px] border border-line bg-white text-[13.5px] leading-[1.7] text-ink/85'
                "
              >
                <p class="whitespace-pre-wrap break-words">{{ m.body }}</p>
                <p class="mt-1 text-right text-[10.5px]" :class="m.senderId === userId ? 'text-white/70' : 'text-ink-faint'">
                  {{ timeAgo(m.createdAt) }}
                </p>
              </div>
            </div>
            </template>
          </div>

          <div class="border-t border-line bg-white p-3">
            <div class="flex items-end gap-2">
              <textarea
                v-model="draft"
                rows="1"
                maxlength="2000"
                class="field !min-h-[44px] flex-1 resize-none !py-2.5 leading-[1.6]"
                placeholder="输入消息…"
                @keydown.enter.exact.prevent="send"
              />
              <button class="btn-primary !min-h-[44px] !px-4" :disabled="!canSend || sending" @click="send">
                <Send :size="15" /> {{ sending ? '发送中' : '发送' }}
              </button>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
