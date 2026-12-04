<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { RouterLink } from 'vue-router';
import { Search, ArrowRight, Store } from 'lucide-vue-next';
import { hotTopics, cases } from '@/data/cases';

const router = useRouter();
const q = ref('');
const focused = ref(false);
const narrow = ref(typeof window !== 'undefined' ? window.matchMedia('(max-width: 640px)').matches : false);
const placeholder = computed(() =>
  narrow.value ? '描述你遇到的问题…' : '描述你遇到的问题，我们帮你寻找相似案例……',
);

function submit() {
  hideCardSoon();
  if (!q.value.trim()) {
    router.push('/assistant');
    return;
  }
  router.push({ name: 'assistant', query: { q: q.value.trim() } });
}

const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 640px)') : null;
function syncNarrow(e: MediaQueryListEvent | MediaQueryList) {
  narrow.value = e.matches;
}
onMounted(() => mq?.addEventListener('change', syncNarrow));
onBeforeUnmount(() => mq?.removeEventListener('change', syncNarrow));

function pick(topic: string) {
  q.value = topic;
  submit();
}

/* ---------- 商家速查（2026-11-19 第四轮新增，R8） ----------
 * 输入 ≥2 字时，在资料库 200 个真实案例里按标题/事实/争议焦点/类别/场景标签
 * 做关键词匹配，展示速查卡：相关案例数 + 高频投诉词 + 最新一条相关案例。
 * 案例库没有品牌字段，匹配的是商家类型与纠纷关键词，文案如实写“相关案例”，
 * 不声称是“该商家的投诉记录”。 */
const showCard = ref(false);
let hideTimer: number | undefined;

function onFocus() {
  focused.value = true;
  window.clearTimeout(hideTimer);
  if (q.value.trim().length >= 2) showCard.value = true;
}
function onBlur() {
  focused.value = false;
  hideCardSoon();
}
function hideCardSoon() {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    showCard.value = false;
  }, 180);
}

const merchantQuery = computed(() => q.value.trim());
const merchantMatches = computed(() => {
  const query = merchantQuery.value;
  if (query.length < 2) return [];
  return cases.filter((c) => {
    const hay = `${c.title} ${c.facts} ${c.disputeFocus} ${c.category} ${c.tags.join(' ')}`;
    return hay.includes(query);
  });
});
const merchantTopTags = computed(() => {
  const counts = new Map<string, number>();
  for (const c of merchantMatches.value) {
    for (const t of c.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
});
const merchantLatest = computed(
  () =>
    [...merchantMatches.value].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))[0] ??
    null,
);
</script>

<template>
  <div class="relative w-full">
    <div
      class="relative rounded-[16px] bg-white transition-all duration-500 ease-out-quart"
      :class="
        focused
          ? 'shadow-[0_18px_50px_-20px_rgba(37,99,235,0.35),0_0_0_1px_rgba(37,99,235,0.22)]'
          : 'shadow-[0_14px_40px_-22px_rgba(18,59,112,0.28),0_0_0_1px_rgba(229,234,242,1)]'
      "
    >
      <div class="flex items-center gap-2 p-2 pl-4">
        <Search
          :size="19"
          class="shrink-0 transition-colors duration-300"
          :class="focused ? 'text-brand' : 'text-ink-faint'"
        />
        <input
          v-model="q"
          type="text"
          class="h-[52px] min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-faint sm:text-[15px]"
          :placeholder="placeholder"
          aria-label="描述你遇到的问题"
          @focus="onFocus"
          @input="showCard = q.trim().length >= 2"
          @blur="onBlur"
          @keydown.enter.prevent="submit"
          @keydown.escape="showCard = false"
        />
        <button class="btn-primary shrink-0 !h-[48px] !min-h-[48px] !rounded-[11px] !px-3.5 sm:!px-5" @click="submit">
          开始分析
          <ArrowRight :size="16" class="hidden transition-transform duration-300 sm:block" :class="focused ? 'translate-x-0.5' : ''" />
        </button>
      </div>

      <!-- 焦点描边扩散 -->
      <span
        class="pointer-events-none absolute inset-0 rounded-[16px] ring-1 ring-brand/0 transition-all duration-500"
        :class="focused ? 'ring-brand/25' : ''"
      />
    </div>

    <!-- 商家速查卡：输入商家名或纠纷关键词时出现 -->
    <div
      v-if="showCard && merchantQuery.length >= 2"
      class="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-[14px] border border-line bg-white text-left shadow-float"
      @mousedown.prevent
    >
      <div v-if="merchantMatches.length" class="p-4">
        <p class="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
          <Store :size="14" class="text-brand" />
          与「{{ merchantQuery }}」相关的案例 {{ merchantMatches.length }} 个
        </p>
        <p v-if="merchantTopTags.length" class="mt-2 flex flex-wrap gap-1.5">
          <span
            v-for="[t, n] in merchantTopTags"
            :key="t"
            class="rounded-md bg-canvas px-2 py-1 text-[11.5px] text-ink-muted"
          >
            {{ t }} ×{{ n }}
          </span>
        </p>
        <RouterLink
          v-if="merchantLatest"
          :to="`/cases/${merchantLatest.id}`"
          class="mt-3 block rounded-[10px] border border-line bg-canvas/40 p-3 transition-colors hover:border-brand-200 hover:bg-brand-50/40"
        >
          <p class="text-[11px] text-ink-faint">最新一条相关案例 · {{ merchantLatest.date }}</p>
          <p class="mt-1 line-clamp-2 text-[13px] font-medium leading-[1.6] text-ink">
            {{ merchantLatest.title }}
          </p>
        </RouterLink>
        <p class="mt-3 text-[11.5px] leading-relaxed text-ink-faint">
          消费前先瞄一眼：看看别人遇到过什么问题，再决定要不要下单。
        </p>
        <button class="btn-primary mt-3 w-full !min-h-[44px] !text-[13px]" @click="submit">
          开始维权 <ArrowRight :size="15" />
        </button>
      </div>
      <div v-else class="p-4">
        <p class="text-[12.5px] leading-relaxed text-ink-muted">
          资料库里暂时没有与「{{ merchantQuery }}」直接相关的案例，可以直接描述问题开始分析。
        </p>
        <button class="btn-primary mt-3 w-full !min-h-[44px] !text-[13px]" @click="submit">
          开始维权 <ArrowRight :size="15" />
        </button>
      </div>
    </div>

    <div class="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2">
      <span class="mr-1 text-[12.5px] text-ink-faint">热门问题</span>
      <button v-for="t in hotTopics" :key="t" class="chip !py-1 !text-[12.5px]" @click="pick(t)">
        {{ t }}
      </button>
    </div>
  </div>
</template>
