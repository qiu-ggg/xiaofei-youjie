<script setup lang="ts">
import { computed, ref} from 'vue';
import { useRouter} from 'vue-router';
import { ArrowRight, Calculator, Info} from 'lucide-vue-next';
import { claimRules, estimateClaim, formatYuan} from '@/data/claimRules';

const router = useRouter();

const selectedKey = ref('fraud');
const amountText = ref('');

const selectedRule = computed(() => claimRules.find((r) => r.key === selectedKey.value));
const amount = computed(() => {
const n = Number(amountText.value.replace(/,/g, '').replace(/[元¥￥块钱\s]/g, ''));
return Number.isFinite(n) && n > 0? n: null;
});

const estimate = computed(() =>
selectedRule.value && amount.value!== null
? estimateClaim(selectedRule.value.key, amount.value)
: null,
);

function goAssistant() {
if (!selectedRule.value || amount.value === null) return;
const q = `涉及金额${formatYuan(amount.value)}，想知道按法律能索赔多少、该怎么维权。`;
router.push({ name: 'assistant', query: { q}});
}
</script>

<template>
<div class="card p-5 sm:p-6">
<div class="flex items-start gap-3">
<span class="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-brand-50 text-brand-700">
<Calculator :size="18" />
</span>
<div class="min-w-0">
<h2 class="text-[16px] font-semibold tracking-[-0.01em]">你可能被多扣了多少钱</h2>
<p class="mt-1 text-[12.5px] leading-relaxed text-ink-muted">
选一种情况，输金额，马上算出法定可索赔区间。规则全部来自法条库原文。
</p>
</div>
</div>

<p class="mt-5 text-[12.5px] font-medium text-ink">发生了什么？</p>
<div class="mt-2.5 flex flex-wrap gap-2">
<button
v-for="r in claimRules"
:key="r.key"
class="chip"
:class="selectedKey === r.key? 'chip-active': ''"
@click="selectedKey = r.key"
>
{{ r.label}}
</button>
</div>

<div class="mt-4">
<label for="calc-amount" class="text-[12.5px] font-medium text-ink">涉及金额</label>
<div class="relative mt-1.5">
<input
id="calc-amount"
v-model="amountText"
type="text"
inputmode="decimal"
maxlength="20"
class="field pr-10"
placeholder="例如：3000"
aria-label="涉及金额（元）"
/>
<span class="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[13px] text-ink-faint">元</span>
</div>
</div>

<div v-if="estimate" class="mt-5 rounded-[12px] border border-brand-100 bg-brand-50/50 p-4">
<p class="text-[11.5px] text-ink-faint">预估可索赔区间 · {{ estimate.rule.title}}</p>
<p class="mt-1.5 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-brand-900 tabular">
<template v-if="estimate.isRange && estimate.high!== null">
{{ formatYuan(estimate.low)}} ~ {{ formatYuan(estimate.high)}}
</template>
<template v-else>可主张退还 {{ formatYuan(estimate.low)}}</template>
</p>
<p class="mt-2 text-[12px] leading-[1.75] text-ink-muted">
{{ estimate.rule.basis}}
<span class="whitespace-nowrap text-brand-700">（依据：{{ estimate.rule.article}}）</span>
</p>
<p class="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-faint">
<Info :size="12" class="mt-0.5 shrink-0" />
预估区间，不构成承诺；实际能要回多少，取决于商家协商、平台调解或裁决结果。
</p>
</div>
<p v-else class="mt-5 rounded-[12px] border border-dashed border-line bg-canvas/40 p-4 text-[12.5px] leading-relaxed text-ink-muted">
输入金额后，这里会显示按法条算出的可索赔区间。
</p>

<button
class="btn-primary mt-5 w-full !min-h-[52px] !text-[15px]"
:disabled="estimate === null"
:title="estimate === null? '先选一种情况并输入金额': ''"
@click="goAssistant"
>
看看我能要回多少 <ArrowRight :size="17" />
</button>
<p class="mt-2.5 text-center text-[11.5px] text-ink-faint">
点一下会把情况带到 AI 助手，不用重新打字
</p>
</div>
</template>
