<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Search, X, Scale, ExternalLink, ChevronDown, BookOpen } from 'lucide-vue-next';
import { kbLegal, legalGroups, kbStats, tagName, getKbLegal } from '@/data/kb';

const route = useRoute();

const keyword = ref('');
const activeLaw = ref('all');
const expanded = ref<Set<string>>(new Set());
/** 已展开查看全文的条文 id。 */
const fullShown = ref<Set<string>>(new Set());

const filtered = computed(() => {
  let list = [...kbLegal];
  if (activeLaw.value !== 'all') list = list.filter((l) => l.lawName === activeLaw.value);
  const kw = keyword.value.trim();
  if (kw) {
    list = list.filter(
      (l) =>
        l.articleNo.includes(kw) ||
        l.articleTitle.includes(kw) ||
        l.lawName.includes(kw) ||
        l.summary.includes(kw) ||
        l.quote.includes(kw) ||
        (l.fullText || '').includes(kw),
    );
  }
  return list;
});

function toggleFull(id: string) {
  const next = new Set(fullShown.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  fullShown.value = next;
}

function isFullShown(id: string) {
  return fullShown.value.has(id);
}

function toggle(id: string) {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
}

function isOpen(id: string) {
  return expanded.value.has(id);
}

/** 从案例详情点进来时，定位到对应条文并展开。 */
async function focusFromQuery() {
  const id = route.query.focus;
  if (typeof id !== 'string' || !id) return;
  const law = getKbLegal(id);
  if (!law) return;
  activeLaw.value = 'all';
  keyword.value = '';
  expanded.value = new Set([law.id]);
  await nextTick();
  // 路由切换后的 scrollBehavior 会先回到顶部，等页面稳定再定位
  window.setTimeout(() => {
    document.getElementById(`law-${law.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 420);
}

onMounted(focusFromQuery);
watch(() => route.query.focus, focusFromQuery);
</script>

<template>
  <div>
    <section class="border-b border-line bg-white">
      <div class="page-wrap pb-8 pt-10 sm:pb-10 sm:pt-14">
        <p v-reveal class="eyebrow mb-2.5">Legal Library</p>
        <h1 v-reveal="40" class="text-[26px] tracking-[-0.03em] sm:text-[34px]">法律条文库</h1>
        <p v-reveal="80" class="mt-2.5 max-w-[600px] text-[14px] leading-[1.7] text-ink-muted">
          收录 {{ kbStats.legal }} 条与消费维权直接相关的现行条文，覆盖消法、消保条例、民法典、电子商务法、产品质量法与食品安全法。每条都标了原文、要点、可主张的结果和要留的证据。
        </p>

        <div v-reveal="100" class="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[12.5px] text-ink-muted">
          <span>{{ legalGroups.length }} 部法律法规</span>
          <span class="hidden text-ink-faint sm:inline">·</span>
          <span>条文原文已补全，可展开查看全文；解释性内容为要点转述</span>
        </div>

        <div v-reveal="120" class="relative mt-6 max-w-[520px]">
          <Search :size="16" class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            v-model="keyword"
            class="field !h-[44px] !min-h-[44px] !pl-10 !text-[16px] sm:!text-[14px]"
            placeholder="搜索条文号、标题或关键词，如「欺诈」「七日无理由」"
            aria-label="搜索法律条文"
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
      </div>
    </section>

    <section class="page-wrap py-8 sm:py-10">
      <div class="grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
        <!-- 目录 -->
        <aside class="lg:sticky lg:top-[92px] lg:self-start">
          <p class="mb-3 text-[11.5px] font-medium uppercase tracking-wide text-ink-faint">按法律分类</p>
          <div class="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0">
            <button
              class="min-h-[40px] shrink-0 rounded-[9px] px-3 py-2.5 text-left text-[13px] transition-colors lg:w-full"
              :class="activeLaw === 'all' ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-muted hover:bg-canvas hover:text-ink'"
              @click="activeLaw = 'all'"
            >
              全部条文
              <span class="ml-1 text-[11px] text-ink-faint">{{ kbLegal.length }}</span>
            </button>
            <button
              v-for="g in legalGroups"
              :key="g.name"
              class="min-h-[40px] shrink-0 rounded-[9px] px-3 py-2.5 text-left text-[13px] transition-colors lg:w-full"
              :class="activeLaw === g.name ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-muted hover:bg-canvas hover:text-ink'"
              @click="activeLaw = g.name"
            >
              {{ g.short }}
              <span class="ml-1 text-[11px] text-ink-faint">{{ g.items.length }}</span>
            </button>
          </div>

          <p class="mt-5 hidden text-[11.5px] leading-relaxed text-ink-faint lg:block">
            条文核验日期 2026-11-12。遇到未收录的情形，可以在 AI 助手里描述具体情况。
          </p>
        </aside>

        <!-- 条文列表 -->
        <div>
          <div class="mb-4 flex items-center justify-between">
            <p class="text-[13px] text-ink-muted">
              共 <span class="font-medium text-ink">{{ filtered.length }}</span> 条
              <span v-if="activeLaw !== 'all'" class="text-ink-faint">· {{ activeLaw }}</span>
            </p>
            <button
              v-if="keyword || activeLaw !== 'all'"
              class="text-[12.5px] text-ink-muted underline-offset-4 hover:text-brand hover:underline"
              @click="keyword = ''; activeLaw = 'all'"
            >
              清除筛选
            </button>
          </div>

          <div v-if="filtered.length" class="space-y-2.5">
            <article
              v-for="law in filtered"
              :id="`law-${law.id}`"
              :key="law.id"
              class="scroll-mt-28 overflow-hidden rounded-[12px] border bg-white transition-all duration-300"
              :class="isOpen(law.id) ? 'border-brand-200 shadow-soft' : 'border-line hover:border-brand-100'"
            >
              <button
                class="flex w-full items-start gap-3 px-4 py-4 text-left sm:px-5"
                :aria-expanded="isOpen(law.id)"
                @click="toggle(law.id)"
              >
                <span class="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-canvas text-ink-muted">
                  <Scale :size="15" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span class="text-[11.5px] text-ink-faint">{{ law.lawName }}</span>
                    <span class="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-muted">{{ law.articleNo }}</span>
                  </span>
                  <span class="mt-1 block text-[14.5px] font-medium leading-[1.55] text-ink">
                    {{ law.articleTitle || law.articleNo }}
                  </span>
                  <span v-if="!isOpen(law.id)" class="mt-1 line-clamp-1 block text-[12.5px] text-ink-muted">
                    {{ law.summary || law.quote }}
                  </span>
                </span>
                <ChevronDown
                  :size="16"
                  class="mt-1 shrink-0 text-ink-faint transition-transform duration-300"
                  :class="isOpen(law.id) ? 'rotate-180' : ''"
                />
              </button>

              <div v-if="isOpen(law.id)" class="border-t border-line px-4 pb-5 pt-4 sm:px-5">
                <p
                  v-if="law.quote && !isFullShown(law.id)"
                  class="border-l-2 border-brand-200 pl-3.5 text-[13.5px] leading-[1.9] text-ink/85"
                >
                  {{ law.quote }}
                </p>
                <p
                  v-if="isFullShown(law.id) && law.fullText"
                  class="whitespace-pre-line border-l-2 border-brand-200 pl-3.5 text-[13.5px] leading-[1.9] text-ink/85"
                >
                  {{ law.fullText }}
                </p>
                <button
                  v-if="law.fullText"
                  class="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:text-brand-700"
                  :aria-expanded="isFullShown(law.id)"
                  @click="toggleFull(law.id)"
                >
                  {{ isFullShown(law.id) ? '收起全文' : '查看全文' }}
                  <ChevronDown
                    :size="13"
                    class="transition-transform duration-300"
                    :class="isFullShown(law.id) ? 'rotate-180' : ''"
                  />
                </button>
                <p v-if="law.textType === 'summary'" class="mt-1.5 text-[11px] text-ink-faint">
                  本条为要点转述，引用原文请以官方发布文本为准。
                </p>

                <div v-if="law.summary && law.quote" class="mt-3.5">
                  <p class="text-[11.5px] font-medium text-ink-faint">通俗解释</p>
                  <p class="mt-1.5 text-[13px] leading-[1.85] text-ink-muted">{{ law.summary }}</p>
                </div>

                <div v-if="law.remedies.length" class="mt-4">
                  <p class="text-[11.5px] font-medium text-ink-faint">可以主张</p>
                  <div class="mt-2 flex flex-wrap gap-2">
                    <span v-for="r in law.remedies" :key="r" class="rounded-md bg-brand-50/70 px-2.5 py-1.5 text-[12px] text-brand-900">
                      {{ r }}
                    </span>
                  </div>
                </div>

                <div v-if="law.evidenceTips.length" class="mt-4">
                  <p class="text-[11.5px] font-medium text-ink-faint">需要留的证据</p>
                  <div class="mt-2 flex flex-wrap gap-2">
                    <span v-for="e in law.evidenceTips" :key="e" class="chip !cursor-default text-[11.5px]">{{ e }}</span>
                  </div>
                </div>

                <div v-if="law.burdenOfProof" class="mt-4 rounded-[9px] bg-canvas/60 p-3">
                  <p class="text-[11.5px] font-medium text-ink-faint">举证责任</p>
                  <p class="mt-1 text-[12.5px] leading-[1.75] text-ink-muted">{{ law.burdenOfProof }}</p>
                </div>

                <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
                  <span v-if="law.tags.length" class="flex flex-wrap gap-1.5">
                    <span
                      v-for="t in law.tags.slice(0, 4)"
                      :key="t"
                      class="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-faint"
                    >
                      {{ tagName(t) }}
                    </span>
                  </span>
                  <a
                    v-if="law.sourceUrl"
                    :href="law.sourceUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="ml-auto inline-flex items-center gap-1 text-[11.5px] text-brand hover:text-brand-700"
                  >
                    官方原文 <ExternalLink :size="11" />
                  </a>
                </div>
              </div>
            </article>
          </div>

          <div v-else class="card flex flex-col items-center justify-center px-6 py-16 text-center">
            <div class="grid h-12 w-12 place-items-center rounded-full bg-canvas text-ink-faint">
              <BookOpen :size="20" />
            </div>
            <p class="mt-4 text-[14.5px] font-medium">没有找到对应条文</p>
            <p class="mt-1.5 text-[13px] text-ink-muted">换个关键词试试，或在 AI 助手里描述你的具体情况。</p>
          </div>

          <p class="mt-8 rounded-[10px] border border-line bg-canvas/50 px-4 py-3 text-[12px] leading-[1.8] text-ink-muted">
            条文内容来自官方公开文本，仅供参考，不构成法律意见。法律会修订，个案适用请以现行有效文本和执业律师意见为准。
          </p>
        </div>
      </div>
    </section>
  </div>
</template>
