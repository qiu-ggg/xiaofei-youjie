<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { ArrowUpRight, MapPin } from 'lucide-vue-next';
import type { CaseItem } from '@/data/cases';

withDefaults(defineProps<{ item: CaseItem; showSummary?: boolean }>(), { showSummary: true });

function fmtDate(d: string) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${y} 年 ${Number(m)} 月 ${Number(day)} 日`;
}

/** 领域色条：深蓝主色下的同系区分，全部取自品牌蓝/青/靛系，不引入外部色板。 */
const categoryColors: Record<string, string> = {
  digital: '#2563EB',
  prepaid: '#1D4ED8',
  education: '#0EA5E9',
  home: '#6366F1',
  travel: '#0284C7',
  food: '#0891B2',
  apparel: '#4F46E5',
  auto: '#1E40AF',
  general: '#3B82F6',
  other: '#64748B',
};
function categoryColor(key: string) {
  return categoryColors[key] ?? '#2563EB';
}

/** 来源类型的展示色：判决用蓝，调解用灰，其余用浅绿。 */
function sourceClass(type: string) {
  if (type.includes('法院') || type.includes('诉讼')) return 'text-brand-700 bg-brand-50 border-brand-100';
  if (type.includes('行政')) return 'text-amber-800 bg-amber-50 border-amber-100';
  return 'text-emerald-700 bg-emerald-50 border-emerald-100';
}
</script>

<template>
  <RouterLink
    :to="`/cases/${item.id}`"
    class="card card-hover group relative flex flex-col overflow-hidden p-5"
  >
    <span
      class="absolute inset-x-0 top-0 h-[3px]"
      :style="{ background: categoryColor(item.categoryKey) }"
      aria-hidden="true"
    />
    <span class="pointer-events-none absolute right-4 top-4 text-ink-faint opacity-0 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100">
      <ArrowUpRight :size="16" />
    </span>

    <div class="mb-3 flex flex-wrap items-center gap-2 pr-6">
      <span class="rounded-md bg-canvas px-1.5 py-[3px] text-[11.5px] text-ink-muted">{{ item.category }}</span>
      <span class="rounded-md border px-1.5 py-[3px] text-[11.5px]" :class="sourceClass(item.sourceType)">
        {{ item.sourceType }}
      </span>
    </div>

    <h3 class="text-[16.5px] font-semibold leading-[1.5] tracking-[-0.015em] text-ink transition-colors duration-300 group-hover:text-brand-700">
      {{ item.title }}
    </h3>

    <p v-if="showSummary" class="mt-2 line-clamp-2 text-[13.5px] leading-[1.7] text-ink-muted">
      {{ item.summary }}
    </p>

    <div class="mt-auto flex items-center justify-between gap-3 pt-5">
      <div class="flex min-w-0 items-center gap-2">
        <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-[11px] font-medium text-brand-700">
          官
        </span>
        <span class="text-[12.5px] text-ink-muted">{{ item.author }}</span>
        <span class="truncate text-[12px] text-ink-faint">· {{ fmtDate(item.date) }}</span>
      </div>
      <span v-if="item.region" class="flex shrink-0 items-center gap-1 text-[11.5px] text-ink-faint">
        <MapPin :size="12" />{{ item.region }}
      </span>
    </div>
  </RouterLink>
</template>
