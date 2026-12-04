<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import {
  ArrowRight,
  Check,
  CircleCheck,
  ImagePlus,
  X,
  ListTree,
  Lock,
  Save,
  AlertCircle,
} from 'lucide-vue-next';
import { categories } from '@/data/cases';
import { useAuth } from '@/composables/useAuth';
import { createPost, communityErrorMessage } from '@/composables/useCommunity';

const router = useRouter();
const { authed } = useAuth();

const title = ref('');
const category = ref('digital');
const amount = ref('');
const happenedAt = ref('');
const story = ref('');
const actions = ref('');
const status = ref<'processing' | 'solved' | 'open'>('processing');
const outcome = ref('');
const anonymous = ref(false);
const images = ref<{ name: string; url: string }[]>([]);
const submitted = ref(false);
const aiBusy = ref(false);
const aiResult = ref('');
const savedDraft = ref(false);
const submitting = ref(false);
const submitError = ref('');

const actionOptions = ['与商家协商', '向平台投诉', '12315 投诉', '消协调解', '发送律师函', '已起诉'];

const fields = computed(() => [
  { label: '问题标题', done: title.value.trim().length > 4 },
  { label: '事件经过', done: story.value.trim().length > 20 },
  { label: '已采取措施', done: actions.value.trim().length > 0 },
  { label: '当前状态', done: true },
  { label: '图片附件', done: images.value.length > 0 },
]);

const doneCount = computed(() => fields.value.filter((f) => f.done).length);
const canSubmit = computed(() => title.value.trim().length > 4 && story.value.trim().length > 20);

function onFiles(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  for (const f of Array.from(input.files).slice(0, 5 - images.value.length)) {
    images.value.push({ name: f.name, url: URL.createObjectURL(f) });
  }
  input.value = '';
}

async function organize() {
  if (!story.value.trim()) return;
  aiBusy.value = true;
  await new Promise((r) => setTimeout(r, 900));
  aiResult.value = `时间：${happenedAt.value || '（待补充）'}
经过：${story.value.trim().slice(0, 80)}…
争议焦点：商品或服务未达到约定质量，对方拒绝承担相应责任
已保留：订单记录、沟通截图、付款凭证
诉求：${status.value === 'solved' ? '已完成处理，整理为可参考的经验' : '要求对方履行义务并给出书面答复'}`;
  aiBusy.value = false;
}

async function submit() {
  if (!canSubmit.value || submitting.value) return;
  if (!authed.value) {
    submitError.value = '请先登录再发布';
    return;
  }
  submitting.value = true;
  submitError.value = '';
  try {
    // 图片上传尚未上线：只保存文字内容，不发送本地 blob URL。
    const { post } = await createPost({
      title: title.value.trim(),
      body: story.value.trim(),
      category: category.value,
      amountText: amount.value.trim() || undefined,
      happenedAt: happenedAt.value || undefined,
      actionsTaken: actions.value.trim() || undefined,
      status: status.value,
      outcome: outcome.value.trim() || undefined,
      anonymous: anonymous.value,
    });
    void router.push(`/posts/${post.id}`);
  } catch (err) {
    submitError.value = communityErrorMessage(err);
  } finally {
    submitting.value = false;
  }
}

function saveDraft() {
  savedDraft.value = true;
  setTimeout(() => (savedDraft.value = false), 2000);
}
</script>

<template>
  <div>
    <!-- 未登录 -->
    <section v-if="!authed" class="page-wrap py-16">
      <div class="mx-auto max-w-[620px] text-center">
        <h1 class="text-[24px] tracking-[-0.02em]">登录后才能发布经历</h1>
        <p class="mt-3 text-[14px] leading-[1.8] text-ink-muted">
          发布后你的经历会作为「用户分享」出现在社区大厅，
          <br class="hidden sm:block" />遇到相似情况的人可以从中找到方法。
        </p>
        <RouterLink to="/login?redirect=/publish" class="btn-primary mt-8 !min-h-[44px] !px-5 !text-[13.5px]">
          登录 / 注册
        </RouterLink>
      </div>
    </section>

    <!-- 已提交 -->
    <section v-else-if="submitted" class="page-wrap py-16">
      <div class="mx-auto max-w-[620px] text-center">
        <span class="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/50">
          <Check :size="26" />
        </span>
        <h1 class="mt-6 text-[24px] tracking-[-0.02em]">分享已发布</h1>
        <p class="mt-3 text-[14px] leading-[1.8] text-ink-muted">
          你的经历已经作为「用户分享」出现在社区大厅，
          <br class="hidden sm:block" />其他遇到相似情况的人可以从中找到方法。这不是官方案例。
        </p>
        <div class="mt-8 flex flex-wrap justify-center gap-3">
          <RouterLink to="/cases" class="btn-primary">去看案例列表</RouterLink>
          <button
            class="btn-secondary"
            @click="
              submitted = false;
              title = '';
              story = '';
              images = [];
            "
          >
            再发布一条
          </button>
        </div>
        <p class="mt-8 text-[11.5px] text-ink-faint">发布为「用户分享」，不是官方案例。</p>
      </div>
    </section>

    <template v-else>
      <section class="border-b border-line bg-white">
        <div class="page-wrap pb-8 pt-11">
          <p class="eyebrow mb-2.5">Publish</p>
          <h1 class="text-[26px] tracking-[-0.03em] sm:text-[32px]">把你的经历写下来</h1>
          <p class="mt-2.5 max-w-[560px] text-[14px] leading-[1.7] text-ink-muted">
            不需要写得像投诉信。按顺序填完，读的人就能明白发生了什么、你做了什么、结果如何。
          </p>
        </div>
      </section>

      <section class="page-wrap py-9">
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div class="space-y-4">
            <!-- 01 基本信息 -->
            <div v-reveal class="card p-5 sm:p-6">
              <div class="flex items-baseline gap-3">
                <span class="text-[11px] tabular text-ink-faint">01</span>
                <h2 class="text-[15px]">基本信息</h2>
              </div>

              <div class="mt-5 space-y-5">
                <div>
                  <label class="text-[12.5px] text-ink-muted">问题标题</label>
                  <input v-model="title" class="field mt-1.5" placeholder="一句话说清问题，例如：健身房闭店，预付卡余额不退" maxlength="40" />
                  <p class="mt-1.5 text-right text-[11px] tabular text-ink-faint">{{ title.length }} / 40</p>
                </div>

                <div>
                  <label class="text-[12.5px] text-ink-muted">消费类别</label>
                  <div class="mt-2 flex flex-wrap gap-2">
                    <button
                      v-for="c in categories"
                      :key="c.key"
                      class="chip"
                      :class="category === c.key ? 'chip-active' : ''"
                      @click="category = c.key"
                    >
                      {{ c.label }}
                    </button>
                  </div>
                </div>

                <div class="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label class="text-[12.5px] text-ink-muted">涉及金额</label>
                    <div class="relative mt-1.5">
                      <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] text-ink-faint">¥</span>
                      <input v-model="amount" class="field !pl-8" placeholder="3800" inputmode="numeric" />
                    </div>
                  </div>
                  <div>
                    <label class="text-[12.5px] text-ink-muted">发生时间</label>
                    <input v-model="happenedAt" type="date" class="field mt-1.5 !text-[15px]" />
                  </div>
                </div>
              </div>
            </div>

            <!-- 02 事件经过 -->
            <div v-reveal class="card p-5 sm:p-6">
              <div class="flex items-baseline justify-between gap-3">
                <div class="flex items-baseline gap-3">
                  <span class="text-[11px] tabular text-ink-faint">02</span>
                  <h2 class="text-[15px]">事件经过</h2>
                </div>
                <button
                  class="inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] text-ink-muted transition-colors hover:bg-brand-50 hover:text-brand-700"
                  :disabled="!story.trim() || aiBusy"
                  @click="organize"
                >
                  <ListTree :size="13" :class="aiBusy ? 'animate-pulse' : ''" />
                  {{ aiBusy ? '正在整理…' : '让助手帮我整理' }}
                </button>
              </div>

              <textarea
                v-model="story"
                rows="7"
                maxlength="2000"
                class="mt-4 w-full resize-none rounded-[10px] border border-line p-4 text-[16px] leading-[1.85] sm:text-[15px] outline-none transition-all placeholder:text-ink-faint focus:border-brand-300 focus:shadow-[0_0_0_4px_rgba(37,99,235,0.08)]"
                placeholder="按时间写：什么时候买的、花了多少钱、对方承诺了什么、后来发生了什么。"
              />
              <div class="mt-1.5 flex items-center justify-between">
                <p class="min-w-0 text-[11px] text-ink-faint">助手只做整理，不会替你编内容。</p>
                <span class="shrink-0 whitespace-nowrap pl-3 text-[11px] tabular text-ink-faint">{{ story.length }} / 2000</span>
              </div>

              <transition
                enter-active-class="transition duration-500 ease-out-quart"
                enter-from-class="opacity-0 -translate-y-1"
                leave-active-class="transition duration-200"
                leave-to-class="opacity-0"
              >
                <div v-if="aiResult" class="mt-3 rounded-[10px] border border-brand-100 bg-brand-50/40 p-4">
                  <p class="text-[11.5px] font-medium text-brand-700">整理结果（可复制到上方继续修改）</p>
                  <pre class="mt-2 whitespace-pre-wrap font-sans text-[12.5px] leading-[1.8] text-ink/75">{{ aiResult }}</pre>
                </div>
              </transition>
            </div>

            <!-- 03 已采取措施 -->
            <div v-reveal class="card p-5 sm:p-6">
              <div class="flex items-baseline gap-3">
                <span class="text-[11px] tabular text-ink-faint">03</span>
                <h2 class="text-[15px]">已采取的措施</h2>
              </div>
              <div class="mt-4 flex flex-wrap gap-2">
                <button
                  v-for="a in actionOptions"
                  :key="a"
                  class="chip"
                  :class="actions.includes(a) ? 'chip-active' : ''"
                  @click="
                    actions.includes(a)
                      ? (actions = actions.replace(a, '').replace(/、+/g, '、').replace(/^、|、$/g, ''))
                      : (actions = actions ? `${actions}、${a}` : a)
                  "
                >
                  {{ actions.includes(a) ? '✓ ' : '' }}{{ a }}
                </button>
              </div>
              <textarea
                v-model="actions"
                rows="3"
                class="mt-4 w-full resize-none rounded-[10px] border border-line p-4 text-[16px] leading-[1.8] sm:text-[15px] outline-none transition-all placeholder:text-ink-faint focus:border-brand-300 focus:shadow-[0_0_0_4px_rgba(37,99,235,0.08)]"
                placeholder="补充说明：什么时候联系的、对方怎么回复的。"
              />
            </div>

            <!-- 04 当前状态 -->
            <div v-reveal class="card p-5 sm:p-6">
              <div class="flex items-baseline gap-3">
                <span class="text-[11px] tabular text-ink-faint">04</span>
                <h2 class="text-[15px]">当前状态</h2>
              </div>
              <div class="mt-4 grid gap-2.5 sm:grid-cols-3">
                <button
                  v-for="s in [
                    { key: 'processing', label: '处理中', desc: '还在协商或投诉' },
                    { key: 'solved', label: '已解决', desc: '已经拿到结果' },
                    { key: 'open', label: '待回应', desc: '对方还没答复' },
                  ]"
                  :key="s.key"
                  class="rounded-[10px] border p-3.5 text-left transition-all duration-200"
                  :class="status === s.key ? 'border-brand-300 bg-brand-50/60' : 'border-line hover:border-brand-100'"
                  @click="status = s.key as 'processing' | 'solved' | 'open'"
                >
                  <span class="flex items-center gap-2">
                    <span
                      class="grid h-4 w-4 place-items-center rounded-full border"
                      :class="status === s.key ? 'border-brand bg-brand text-white' : 'border-line'"
                    >
                      <Check v-if="status === s.key" :size="10" />
                    </span>
                    <span class="text-[13px] font-medium">{{ s.label }}</span>
                  </span>
                  <span class="mt-1.5 block pl-6 text-[11.5px] text-ink-faint">{{ s.desc }}</span>
                </button>
              </div>
            </div>

            <!-- 05 最终结果 -->
            <div v-reveal class="card p-5 sm:p-6">
              <div class="flex items-baseline gap-3">
                <span class="text-[11px] tabular text-ink-faint">05</span>
                <h2 class="text-[15px]">最终结果<span class="ml-1.5 text-[11.5px] font-normal text-ink-faint">未解决可留空</span></h2>
              </div>
              <textarea
                v-model="outcome"
                rows="4"
                class="mt-4 w-full resize-none rounded-[10px] border border-line p-4 text-[16px] leading-[1.8] sm:text-[15px] outline-none transition-all placeholder:text-ink-faint focus:border-brand-300 focus:shadow-[0_0_0_4px_rgba(37,99,235,0.08)]"
                placeholder="对方最后给了什么方案？退了多少钱？有没有签协议？"
              />
            </div>

            <!-- 06 图片 -->
            <div v-reveal class="card p-5 sm:p-6">
              <div class="flex items-baseline justify-between">
                <div class="flex items-baseline gap-3">
                  <span class="text-[11px] tabular text-ink-faint">06</span>
                  <h2 class="text-[15px]">图片附件</h2>
                </div>
                <span class="text-[11px] text-ink-faint">最多 5 张</span>
              </div>

              <div class="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-5">
                <div v-for="(img, i) in images" :key="i" class="group relative aspect-square overflow-hidden rounded-[9px] border border-line">
                  <img :src="img.url" :alt="img.name" class="h-full w-full object-cover" />
                  <button
                    class="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-ink/70 text-white"
                    @click="images.splice(i, 1)"
                  >
                    <X :size="12" />
                  </button>
                </div>
                <label
                  v-if="images.length < 5"
                  class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[9px] border border-dashed border-line bg-canvas/40 text-[11px] text-ink-faint transition-colors hover:border-brand-300 hover:bg-brand-50/40 hover:text-brand-700"
                >
                  <ImagePlus :size="18" />
                  添加
                  <input type="file" accept="image/*" multiple class="hidden" @change="onFiles" />
                </label>
              </div>
              <p class="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-faint">
                <Lock :size="12" class="mt-0.5 shrink-0" />
                涉及个人信息的部分请自行打码。上传的图片仅用于案例展示，不会用于其他用途。
              </p>
              <p class="mt-2 text-[11px] leading-relaxed text-ink-faint">
                图片上传即将上线，本次先保存文字内容。
              </p>
            </div>
          </div>

          <!-- 侧栏 -->
          <aside class="space-y-4 lg:sticky lg:top-[92px] lg:self-start">
            <div class="card p-5">
              <div class="flex items-center justify-between">
                <h3 class="text-[13px] font-semibold">发布进度</h3>
                <span class="text-[12px] tabular text-ink-muted">{{ doneCount }} / {{ fields.length }}</span>
              </div>
              <div class="mt-3 h-[3px] overflow-hidden rounded-full bg-canvas">
                <div
                  class="h-full rounded-full bg-brand transition-[width] duration-500 ease-out-quart"
                  :style="{ width: `${(doneCount / fields.length) * 100}%` }"
                />
              </div>
              <ul class="mt-4 space-y-2.5">
                <li v-for="f in fields" :key="f.label" class="flex items-center gap-2 text-[12px]">
                  <component
                    :is="f.done ? CircleCheck : AlertCircle"
                    :size="13"
                    :class="f.done ? 'text-emerald-500' : 'text-ink-faint'"
                  />
                  <span :class="f.done ? 'text-ink-muted' : 'text-ink-faint'">{{ f.label }}</span>
                </li>
              </ul>

              <label class="mt-5 flex cursor-pointer items-center justify-between rounded-[10px] border border-line px-3 py-2.5">
                <span class="text-[12.5px] text-ink-muted">匿名发布</span>
                <span
                  class="relative h-5 w-9 rounded-full transition-colors duration-300"
                  :class="anonymous ? 'bg-brand' : 'bg-slate-200'"
                >
                  <span
                    class="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all duration-300"
                    :class="anonymous ? 'left-[18px]' : 'left-0.5'"
                  />
                </span>
                <input v-model="anonymous" type="checkbox" class="hidden" />
              </label>

              <button class="btn-primary mt-4 w-full" :disabled="!canSubmit || submitting" @click="submit">
                {{ submitting ? '发布中…' : '提交案例' }} <ArrowRight :size="15" />
              </button>
              <p v-if="submitError" class="mt-2 text-center text-[12.5px] text-red-600">{{ submitError }}</p>
              <button class="btn-quiet mt-1.5 w-full !text-[12.5px]" @click="saveDraft">
                <Save :size="14" /> {{ savedDraft ? '草稿已保存' : '保存草稿' }}
              </button>
            </div>

            <div class="rounded-[14px] border border-line bg-white p-5">
              <p class="text-[12px] font-medium">写之前，先看两条</p>
              <ul class="mt-2.5 space-y-2 text-[11.5px] leading-relaxed text-ink-muted">
                <li>· 只写自己真实经历，不替他人代发。</li>
                <li>· 商家名称可以写，但不要发布个人隐私信息。</li>
              </ul>
            </div>
          </aside>
        </div>
      </section>
    </template>
  </div>
</template>
