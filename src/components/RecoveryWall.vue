<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { ArrowRight, BadgeCheck } from 'lucide-vue-next';
import { cases, hasClearOutcome } from '@/data/cases';

/**
 * 追回实录墙（2026-11-19 第四轮新增，R6）。
 * 只取资料库真实案例：处理结果明确提到赔偿 / 退款 / 换新 / 返还，且
 * compensationRange 里含有数字的，按发布时间取最新 6 条。
 * 案例库没有“处理用时”字段，所以墙上不展示天数，只展示公开日期——不编造用时。
 */
const wallCases = computed(() =>
  cases
    .filter((c) => hasClearOutcome(c) && !!c.amount && /\d/.test(c.amount))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .slice(0, 6),
);
</script>

<template>
  <section class="page-wrap mt-20 sm:mt-24">
    <div>
      <p class="eyebrow">Recovered</p>
      <h2 class="mt-2 text-[22px] tracking-[-0.02em]">追回实录</h2>
      <p class="mt-2 max-w-[560px] text-[13px] leading-relaxed text-ink-muted">
        以下均为资料库真实案例，已脱敏；金额与结果来自公开处理结果。
      </p>
    </div>

    <div class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <RouterLink
        v-for="c in wallCases"
        :key="c.id"
        :to="`/cases/${c.id}`"
        class="group flex flex-col rounded-[14px] border border-line bg-white p-5 transition-all duration-500 ease-out-quart hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-card"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-2 py-1 text-[11.5px] text-emerald-700">
            <BadgeCheck :size="12" /> {{ c.category }} · 已有结果
          </span>
          <span class="shrink-0 text-[11.5px] tabular text-ink-faint">{{ c.date }}</span>
        </div>
        <p class="mt-4 line-clamp-2 min-h-[30px] text-[22px] font-semibold leading-tight tracking-[-0.02em] text-ink tabular">
          {{ c.amount }}
        </p>
        <p class="mt-2 line-clamp-2 min-h-[42px] text-[13px] leading-[1.7] text-ink-muted">
          {{ c.outcome }}
        </p>
        <span class="mt-4 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-700 opacity-0 transition-opacity group-hover:opacity-100">
          看完整过程 <ArrowRight :size="13" />
        </span>
      </RouterLink>
    </div>

    <div class="mt-6">
      <RouterLink to="/cases" class="btn-secondary !min-h-[44px] !text-[13px]">
        查看全部案例 <ArrowRight :size="15" />
      </RouterLink>
    </div>
  </section>
</template>
