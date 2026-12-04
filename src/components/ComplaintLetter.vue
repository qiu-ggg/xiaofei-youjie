<script setup lang="ts">
/**
 * 正式投诉函（2026-11-18 第三轮新增；2026-11-19 第四轮新增 12315 版式）。
 * 内容只来自用户自己的输入（商家、诉求）与本次分析的真实返回（摘要、解决方案、
 * 法条），不编造商家名称、金额、日期或处理时限；未提供的商家显示“相关商家/平台”。
 * 同一份渲染用于结果页预览与打印（window.print 时只输出 #print-letter 内的这份）。
 * format="merchant"：致商家；format="regulator"：致市场监督管理部门（12315），
 * 按 12315 在线投诉的常见填写项整理，提交前请以平台实际表单为准。
 * 2026-11-24：金额/时间/事实要点/诉求改为用 plan.complaintMaterial.fields
 * （服务端已把未提取到的写成 [请补充…] 占位符）；未传时组件自己兜底占位符，
 * 绝不编造商家名、金额、日期。
 */
export interface LetterLaw {
  lawName: string;
  lawShort: string;
  articleNo: string;
  articleTitle: string;
  quote: string;
  apply: string;
}
export interface LetterSolution {
  step: number;
  title: string;
  desc: string;
}

withDefaults(
  defineProps<{
    merchant: string;
    summary: string;
    solutions: LetterSolution[];
    laws: LetterLaw[];
    desiredOutcome: string;
    dateStr: string;
    /** 函件版式：merchant = 致商家；regulator = 致 12315 */
    format?: 'merchant' | 'regulator';
    /** 证据清单，仅 12315 版式展示为附件 */
    evidenceList?: string[];
    /** 来自 plan.complaintMaterial.fields：金额 / 时间（未提供时传占位符）。 */
    amountText?: string;
    happenDateText?: string;
    /** 来自 plan.complaintMaterial.fields.facts：已核实的事实要点（不含 AI 推断）。 */
    factPoints?: string[];
    /** 来自 plan.complaintMaterial.fields.demands：诉求草稿（需用户核对）。 */
    demands?: string[];
  }>(),
  { format: 'merchant', evidenceList: () => [], amountText: '', happenDateText: '', factPoints: () => [], demands: () => [] },
);
</script>

<template>
  <div class="text-ink">
    <template v-if="format === 'regulator'">
      <p class="text-center text-[17px] font-semibold tracking-[0.2em]">投 诉 书</p>

      <p class="mt-5 text-[13.5px] leading-[1.9]">致：市场监督管理部门（12315）</p>

      <p class="mt-3 text-[13.5px] leading-[1.9]">
        本人就以下消费纠纷向贵部门投诉，请依法处理：
      </p>

      <p class="mt-4 text-[13px] font-semibold">一、投诉请求</p>
      <p class="mt-1.5 text-[13.5px] leading-[1.9]">
        {{ desiredOutcome || '请依法处理本次消费纠纷，并书面告知处理结果。' }}
      </p>
      <p class="mt-1.5 text-[13.5px] leading-[1.9]">
        被投诉人：{{ merchant || '相关商家/平台' }}
      </p>
      <p class="mt-1.5 text-[13.5px] leading-[1.9]">
        涉及金额：{{ amountText || '[请补充购买金额]' }}；发生时间：{{ happenDateText || '[请补充发生时间]' }}
      </p>
      <template v-if="demands.length">
        <p class="mt-1.5 text-[13.5px] leading-[1.9]">具体诉求：</p>
        <ol class="mt-1 list-decimal space-y-1 pl-5 text-[13.5px] leading-[1.9]">
          <li v-for="d in demands" :key="d">{{ d }}</li>
        </ol>
      </template>

      <p class="mt-4 text-[13px] font-semibold">二、事实与理由</p>
      <p class="mt-1.5 text-[13.5px] leading-[1.9]">{{ summary }}</p>
      <template v-if="factPoints.length">
        <p class="mt-2 text-[13.5px] leading-[1.9]">事实要点：</p>
        <ul class="mt-1 list-disc space-y-1 pl-5 text-[13.5px] leading-[1.9]">
          <li v-for="fp in factPoints" :key="fp">{{ fp }}</li>
        </ul>
      </template>

      <p class="mt-4 text-[13px] font-semibold">三、法律依据</p>
      <div v-if="laws.length" class="mt-1.5 space-y-3">
        <div v-for="l in laws" :key="l.lawName + l.articleNo">
          <p class="text-[13.5px] font-medium leading-[1.8]">
            《{{ l.lawName }}》{{ l.articleNo }} · {{ l.articleTitle }}
          </p>
          <p class="mt-0.5 text-[13px] leading-[1.85] text-ink-muted">“{{ l.quote }}”</p>
          <p class="mt-0.5 text-[12.5px] leading-[1.8] text-ink-muted">{{ l.apply }}</p>
        </div>
      </div>
      <p v-else class="mt-1.5 text-[13.5px] leading-[1.9] text-ink-muted">
        本次分析未匹配到适用法条，建议补充订单、聊天记录等证据后重新分析。
      </p>

      <p v-if="evidenceList.length" class="mt-4 text-[13px] font-semibold">四、附件</p>
      <ul v-if="evidenceList.length" class="mt-1.5 list-disc space-y-1 pl-5 text-[13.5px] leading-[1.9]">
        <li v-for="e in evidenceList" :key="e">{{ e }}</li>
      </ul>

      <div class="mt-6 text-right text-[13.5px] leading-[1.9]">
        <p>投诉人：消费者（本人）</p>
        <p>{{ dateStr }}</p>
      </div>

      <p class="mt-6 border-t border-line pt-3 text-[11.5px] leading-relaxed text-ink-faint">
        本函由消费有解 AI 助手根据本人描述与公开案例、现行法条整理生成，内容仅供参考，不构成法律建议；事实与金额以本人提供的证据为准。本版式按 12315 在线投诉的常见填写项整理，提交前请以平台实际表单为准。
      </p>
    </template>

    <template v-else>
      <p class="text-center text-[17px] font-semibold tracking-[0.2em]">投 诉 函</p>

      <p class="mt-5 text-[13.5px] leading-[1.9]">致：{{ merchant || '相关商家/平台' }}</p>

      <p class="mt-3 text-[13.5px] leading-[1.9]">
        本人就以下消费纠纷向贵方提出投诉，请贵方核实处理并予以回复：
      </p>

      <p class="mt-4 text-[13px] font-semibold">一、事实经过</p>
      <p class="mt-1.5 text-[13.5px] leading-[1.9]">{{ summary }}</p>
      <p class="mt-2 text-[13.5px] leading-[1.9]">
        涉及金额：{{ amountText || '[请补充购买金额]' }}；发生时间：{{ happenDateText || '[请补充发生时间]' }}
      </p>
      <template v-if="factPoints.length">
        <p class="mt-2 text-[13.5px] leading-[1.9]">事实要点：</p>
        <ul class="mt-1 list-disc space-y-1 pl-5 text-[13.5px] leading-[1.9]">
          <li v-for="fp in factPoints" :key="fp">{{ fp }}</li>
        </ul>
      </template>
      <p v-if="desiredOutcome" class="mt-2 text-[13.5px] leading-[1.9]">
        本人希望的结果：{{ desiredOutcome }}。
      </p>

      <p class="mt-4 text-[13px] font-semibold">二、诉求</p>
      <ol v-if="demands.length" class="mt-1.5 list-decimal space-y-1.5 pl-5 text-[13.5px] leading-[1.9]">
        <li v-for="d in demands" :key="d">{{ d }}</li>
      </ol>
      <ol v-else class="mt-1.5 list-decimal space-y-1.5 pl-5 text-[13.5px] leading-[1.9]">
        <li v-for="s in solutions" :key="s.step">{{ s.title }}：{{ s.desc }}</li>
        <li v-if="!solutions.length">请贵方就上述问题作出处理并书面回复。</li>
      </ol>

      <p class="mt-4 text-[13px] font-semibold">三、法律依据</p>
      <div v-if="laws.length" class="mt-1.5 space-y-3">
        <div v-for="l in laws" :key="l.lawName + l.articleNo">
          <p class="text-[13.5px] font-medium leading-[1.8]">
            《{{ l.lawName }}》{{ l.articleNo }} · {{ l.articleTitle }}
          </p>
          <p class="mt-0.5 text-[13px] leading-[1.85] text-ink-muted">“{{ l.quote }}”</p>
          <p class="mt-0.5 text-[12.5px] leading-[1.8] text-ink-muted">{{ l.apply }}</p>
        </div>
      </div>
      <p v-else class="mt-1.5 text-[13.5px] leading-[1.9] text-ink-muted">
        本次分析未匹配到适用法条，建议补充订单、聊天记录等证据后重新分析。
      </p>

      <p class="mt-4 text-[13.5px] leading-[1.9]">
        请贵方尽快予以处理并回复。如协商不成，本人将通过 12315、消费者协会等渠道继续维权。
      </p>

      <div class="mt-6 text-right text-[13.5px] leading-[1.9]">
        <p>投诉人：消费者（本人）</p>
        <p>{{ dateStr }}</p>
      </div>

      <p class="mt-6 border-t border-line pt-3 text-[11.5px] leading-relaxed text-ink-faint">
        本函由消费有解 AI 助手根据本人描述与公开案例、现行法条整理生成，内容仅供参考，不构成法律建议；事实与金额以本人提供的证据为准。
      </p>
    </template>
  </div>
</template>
