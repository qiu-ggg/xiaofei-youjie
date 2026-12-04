/**
 * 消费有解 · 智能体思考过程钩子（useAgentTrace）
 *
 * 本钩子是“思考过程怎么显示”的唯一状态来源：AssistantView 在调接口的
 * 真实节点上推进它，AgentTrace.vue 只按它给的状态渲染，不自己发请求、
 * 不自己编步骤。/api/agent 目前一次返回整条 trace（无流式推送），所以
 * 请求进行中先按真实里程碑展示分阶段状态（liveSteps），拿到服务端返回
 * 的整条 trace 后再换成真实步骤（steps）——进行中的文案只说“正在做
 * 什么”，不等同于服务端已完成的步骤。
 *
 * 用到的响应式状态（ref / computed）：
 * - steps：服务端返回的真实推理轨迹（/api/agent 的 trace），结果页展示用。
 * - plan：服务端返回的待办清单（write_plan 的结果），结果页勾选展示用。
 * - isThinking：是否正在等服务端返回；为 true 时显示“正在思考”。
 * - liveStage：进行中的阶段（planning → searching → checking → writing），
 *   只在真实里程碑处推进（见 advance 的调用点），不用定时器假跑进度。
 * - liveSteps：由 liveStage 推导出的四步分阶段状态（doing / done / pending），
 *   分析进行中展示用。
 * - currentLabel：当前阶段的一句话（“正在检索案例、法条与社区分享…”），
 *   分析页标题下方展示用。
 * - hasTrace / planDoneCount：结果页展示用的派生状态（有没有轨迹、清单完成数）。
 *
 * 动作（调用方按请求生命周期使用）：
 * - begin()：一次分析开始时调用——清空旧轨迹与清单，进入思考态。
 * - advance(stage)：在真实节点推进阶段（发请求前 → searching；收到响应后 →
 *   checking；整理结果时 → writing）；只允许向前，不回退。
 * - applyResult(trace, plan)：收到服务端响应后调用——写入真实轨迹与清单，
 *   退出思考态。
 * - appendLiveStep(step)（Batch F · Item 8）：SSE step 事件到达时调用——
 *   把服务端真实里程碑追加进进行中列表，替代四步分阶段猜测。
 * - fail()：请求失败时调用——退出思考态，回到 idle。
 * - reset()：重新开始一轮对话时调用——清空全部状态。
 */

import { computed, ref } from 'vue';

/** 服务端返回的推理轨迹单步（与 AgentTrace.vue 的 TraceStep 同形）。 */
export interface AgentTraceStep {
  step: number;
  thought: string;
  tool: string;
  args?: Record<string, unknown>;
  observation?: string;
}

/** write_plan 列出的待办清单单项。 */
export interface AgentPlanItem {
  id: string;
  label: string;
  tool: string;
  done: boolean;
}

export interface AgentPlan {
  items: AgentPlanItem[];
}

/** 进行中的阶段：idle 未开始，done 已拿到真实轨迹。 */
export type LiveStage = 'idle' | 'planning' | 'searching' | 'checking' | 'writing' | 'done';

export type LiveStepStatus = 'doing' | 'done' | 'pending';

export interface LiveTraceStep {
  key: string;
  label: string;
  status: LiveStepStatus;
}

/** 分阶段顺序：列计划 → 检索 → 核对 → 整理方案。 */
const LIVE_STAGE_ORDER: Exclude<LiveStage, 'idle' | 'done'>[] = ['planning', 'searching', 'checking', 'writing'];

const LIVE_STAGE_LABELS: Record<Exclude<LiveStage, 'idle' | 'done'>, string> = {
  planning: '正在列出待办清单',
  searching: '正在检索案例、法条与社区分享',
  checking: '正在核对事实与材料',
  writing: '正在整理诊断方案',
};

/** 在分阶段顺序里找下标；idle/done 不在顺序里，返回 -1。 */
function stageIndex(stage: LiveStage): number {
  return LIVE_STAGE_ORDER.indexOf(stage as Exclude<LiveStage, 'idle' | 'done'>);
}

export function useAgentTrace() {
  const steps = ref<AgentTraceStep[]>([]);
  const plan = ref<AgentPlan | null>(null);
  const isThinking = ref(false);
  const liveStage = ref<LiveStage>('idle');
  /** Batch F · Item 8：SSE step 事件到达时追加的服务端真实里程碑
   * （如“已列出待办清单”“已找到相似案例：…（相似度 82 分）”）。
   * 一旦有真实里程碑，liveSteps 就改按它渲染，不再用四步分阶段猜测。 */
  const liveServerSteps = ref<LiveTraceStep[]>([]);
  let liveServerSeq = 0;

  /** 四步分阶段状态：当前阶段之前为 done，当前为 doing，之后为 pending。
   * 有服务端真实里程碑时直接返回它（最后一条 doing、之前 done）。 */
  const liveSteps = computed<LiveTraceStep[]>(() => {
    if (liveServerSteps.value.length) return liveServerSteps.value;
    const currentIdx = stageIndex(liveStage.value);
    return LIVE_STAGE_ORDER.map((stage, i) => ({
      key: stage,
      label: LIVE_STAGE_LABELS[stage],
      status:
        liveStage.value === 'done'
          ? 'done'
          : currentIdx === -1
            ? 'pending'
            : i < currentIdx
              ? 'done'
              : i === currentIdx
                ? 'doing'
                : 'pending',
    }));
  });

  const currentLabel = computed(() => {
    const last = liveServerSteps.value[liveServerSteps.value.length - 1];
    if (isThinking.value && last) return last.label;
    const stage = liveStage.value;
    if (stage === 'done') return '思考完成';
    if (stage === 'idle') return '';
    return LIVE_STAGE_LABELS[stage];
  });

  const hasTrace = computed(() => steps.value.length > 0);

  const planDoneCount = computed(() => plan.value?.items.filter((i) => i.done).length ?? 0);

  function begin() {
    steps.value = [];
    plan.value = null;
    liveServerSteps.value = [];
    liveServerSeq = 0;
    isThinking.value = true;
    liveStage.value = 'planning';
  }

  /** Batch F · Item 8：SSE step 事件到达时调用——把服务端真实里程碑
   * 追加进进行中列表（上一条变 done，新来的 doing）；同标签重复到达
   * 时不重复追加，只刷新状态。思考结束/失败/重置时清空。 */
  function appendLiveStep(step: { label: string; tool?: string }) {
    if (!isThinking.value) return;
    const label = (step?.label || '').trim();
    if (!label) return;
    const prev = liveServerSteps.value[liveServerSteps.value.length - 1];
    if (prev && prev.label === label) return;
    if (prev) prev.status = 'done';
    liveServerSeq += 1;
    liveServerSteps.value.push({
      key: `server-${liveServerSeq}`,
      label,
      status: 'doing',
    });
  }

  /** 只在真实里程碑处调用；只允许向前推进，不回退。 */
  function advance(stage: LiveStage) {
    if (!isThinking.value) return;
    const currentIdx = stageIndex(liveStage.value);
    const nextIdx = stageIndex(stage);
    if (nextIdx >= currentIdx) liveStage.value = stage;
  }

  function applyResult(trace: AgentTraceStep[] | undefined, agentPlan: AgentPlan | null | undefined) {
    steps.value = trace ?? [];
    plan.value = agentPlan ?? null;
    liveServerSteps.value = [];
    isThinking.value = false;
    liveStage.value = 'done';
  }

  function fail() {
    isThinking.value = false;
    liveServerSteps.value = [];
    liveStage.value = 'idle';
  }

  function reset() {
    steps.value = [];
    plan.value = null;
    liveServerSteps.value = [];
    isThinking.value = false;
    liveStage.value = 'idle';
  }

  return {
    steps,
    plan,
    isThinking,
    liveStage,
    liveSteps,
    currentLabel,
    hasTrace,
    planDoneCount,
    begin,
    advance,
    appendLiveStep,
    applyResult,
    fail,
    reset,
  };
}
