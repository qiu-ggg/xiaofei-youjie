<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  ClipboardCheck,
  FileText,
  ListChecks,
  Loader2,
  MessageCircleQuestion,
  Scale,
  ScanSearch,
  ShieldCheck,
  Users,
  Zap,
} from 'lucide-vue-next';
import type { Component } from 'vue';
import AiMark from './AiMark.vue';

/**
 * 消费有解 · 智能体思考过程展示（useAgentTrace 驱动）
 *
 * 只做展示，不发请求。两种形态：
 * - 进行中（thinking=true）：按 useAgentTrace 的 liveSteps 渲染四步分阶段
 *   状态（doing / done / pending），图标随步骤种类变化，正在做的那步带
 *   脉冲环；文案只说“正在做什么”，不等同于服务端已完成的步骤。
 * - 已完成（trace 非空）：渲染服务端返回的整条轨迹，每步一个专属图标，
 *   全部为已完成态；上方是 write_plan 的待办清单（已完成打勾）。
 *
 * 图标体系（与 Ai 品牌同色系，蓝底白字）：
 * - 主标记：AiMark（邱帅手绘稿的 Ai 标记，蓝渐变底 + 白色手绘线条）。
 * - 每种工具一个专属图标：列计划 ListChecks、检索官方案例 Scale、
 *   查找法条 BookOpen、检索社区分享 Users、核对事实 ClipboardCheck、
 *   委派专家 Users、向用户追问 MessageCircleQuestion、准备投诉材料 FileText、
 *   核对投诉材料 ShieldCheck、建议拍照 Camera、完成诊断 CircleCheck、
 *   快捷直答 Zap；兜底 ScanSearch。
 */

export interface TraceStep {
  step: number;
  thought: string;
  tool: string;
  args?: Record<string, unknown>;
  observation?: string;
}

export interface AgentPlanItem {
  id: string;
  label: string;
  tool: string;
  done: boolean;
}

export interface AgentPlan {
  items: AgentPlanItem[];
}

/** 进行中的分阶段步骤（useAgentTrace.liveSteps）。 */
export interface LiveTraceStep {
  key: string;
  label: string;
  status: 'doing' | 'done' | 'pending';
}

const props = defineProps<{
  trace: TraceStep[];
  plan?: AgentPlan | null;
  /** 进行中的分阶段步骤（thinking 时展示）。 */
  liveSteps?: LiveTraceStep[];
  /** 是否正在等服务端返回。 */
  thinking?: boolean;
  /** 已完成轨迹默认是否展开；对话内展示时传 false，默认收起，点一下再展开。 */
  defaultOpen?: boolean;
}>();

const open = ref(props.defaultOpen ?? true);

const TOOL_LABELS: Record<string, string> = {
  route: '快捷直答',
  write_plan: '列出待办清单',
  search_official_cases: '检索官方案例',
  search_laws: '查找适用法条',
  search_community_posts: '检索用户分享',
  ask_user: '向你追问',
  confirm_facts: '核对事实',
  delegate: '委派专家',
  critic_check: '核对投诉材料',
  generate_complaint_material: '准备投诉材料',
  request_photo: '建议拍照补充',
  finish: '完成诊断',
};

/** 每种工具一个专属图标。 */
const TOOL_ICONS: Record<string, Component> = {
  route: Zap,
  write_plan: ListChecks,
  search_official_cases: Scale,
  search_laws: BookOpen,
  search_community_posts: Users,
  ask_user: MessageCircleQuestion,
  confirm_facts: ClipboardCheck,
  delegate: Users,
  critic_check: ShieldCheck,
  generate_complaint_material: FileText,
  request_photo: Camera,
  finish: CircleCheck,
};

/** 进行中四步的图标：列计划 / 检索 / 核对 / 整理方案。 */
const LIVE_ICONS: Record<string, Component> = {
  planning: ListChecks,
  searching: ScanSearch,
  checking: ClipboardCheck,
  writing: FileText,
};

function toolLabel(tool: string): string {
  return TOOL_LABELS[tool] || tool;
}

function toolIcon(tool: string): Component {
  return TOOL_ICONS[tool] ?? ScanSearch;
}

function liveIcon(key: string): Component {
  return LIVE_ICONS[key] ?? ScanSearch;
}

const steps = computed(() => props.trace || []);
const planItems = computed(() => props.plan?.items || []);
const planDoneCount = computed(() => planItems.value.filter((i) => i.done).length);
const liveList = computed(() => props.liveSteps ?? []);
const doingStep = computed(() => liveList.value.find((s) => s.status === 'doing'));
const show = computed(() => steps.value.length > 0 || props.thinking);
</script>

<template>
  <div v-if="show" class="agent-trace">
    <!-- 进行中：分阶段状态（扁平列表，嵌在分析卡片里时不另加边框） -->
    <template v-if="thinking">
      <ol class="live-list">
        <li v-for="(item, i) in liveList" :key="item.key" class="live-item">
          <span
            v-if="i < liveList.length - 1"
            class="live-line"
            :class="item.status === 'done' ? 'live-line-done' : ''"
            aria-hidden="true"
          />
          <span
            class="live-icon"
            :class="{
              'live-icon-doing': item.status === 'doing',
              'live-icon-done': item.status === 'done',
              'live-icon-pending': item.status === 'pending',
            }"
            aria-hidden="true"
          >
            <component :is="liveIcon(item.key)" :size="13" />
            <span v-if="item.status === 'doing'" class="live-pulse" />
          </span>
          <span class="live-label" :class="{ 'live-label-doing': item.status === 'doing' }">
            {{ item.label }}
            <span v-if="item.status === 'doing'" class="live-dots" aria-hidden="true">…</span>
          </span>
          <Check v-if="item.status === 'done'" :size="14" class="live-check" aria-hidden="true" />
          <Loader2 v-else-if="item.status === 'doing'" :size="14" class="live-spinner" aria-hidden="true" />
        </li>
      </ol>
      <p v-if="doingStep" class="live-hint">{{ doingStep.label }}，请稍等</p>
    </template>

    <!-- 已完成：整条轨迹时间线 -->
    <template v-else>
      <button type="button" class="trace-toggle" @click="open = !open" :aria-expanded="open">
        <AiMark :size="22" :radius="7" />
        <span class="trace-toggle-title">AI 是这样想的</span>
        <span class="trace-toggle-count">{{ steps.length }} 步</span>
        <component :is="open ? ChevronUp : ChevronDown" class="trace-toggle-chevron" />
      </button>

      <!-- 待办清单：write_plan 列出的步骤，完成的打勾 -->
      <ul v-show="open && planItems.length" class="plan-list">
        <li v-for="item in planItems" :key="item.id" class="plan-item" :class="{ done: item.done }">
          <span class="plan-check" aria-hidden="true">
            <Check v-if="item.done" :size="13" />
          </span>
          <span class="plan-label">{{ item.label }}</span>
        </li>
        <li class="plan-progress">{{ planDoneCount }} / {{ planItems.length }} 已完成</li>
      </ul>

      <ol v-show="open" class="trace-list">
        <li v-for="item in steps" :key="item.step" class="trace-item">
          <span class="trace-icon" :class="{ 'trace-icon-done': true }" aria-hidden="true">
            <component :is="toolIcon(item.tool)" :size="13" />
          </span>
          <div class="trace-body">
            <div class="trace-head">
              <span class="chip trace-tool">{{ toolLabel(item.tool) }}</span>
              <code class="trace-tool-name">{{ item.tool }}</code>
              <CircleCheck :size="14" class="trace-step-check" aria-label="已完成" />
            </div>
            <p v-if="item.thought" class="trace-thought">{{ item.thought }}</p>
            <p v-if="item.observation" class="trace-observation">{{ item.observation }}</p>
          </div>
        </li>
      </ol>
    </template>
  </div>
</template>

<style scoped>
.agent-trace {
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--brand-soft);
  overflow: hidden;
}

.trace-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 14px;
  cursor: pointer;
  text-align: left;
}

.trace-toggle-title {
  font-weight: 600;
}

.trace-toggle-count {
  color: var(--ink-muted);
  font-size: 12px;
}

.trace-toggle-chevron {
  width: 16px;
  height: 16px;
  margin-left: auto;
  color: var(--ink-muted);
  flex: none;
}

/* 待办清单：完成打勾，未完成灰显 */
.plan-list {
  list-style: none;
  margin: 0;
  padding: 2px 12px 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  border-bottom: 1px solid var(--line);
}

.plan-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-muted);
}

.plan-item.done {
  color: var(--ink);
}

.plan-check {
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 1.5px solid var(--line);
  display: grid;
  place-items: center;
  color: #fff;
  background: transparent;
}

.plan-item.done .plan-check {
  background: var(--brand);
  border-color: var(--brand);
}

.plan-label {
  line-height: 1.4;
}

.plan-progress {
  width: 100%;
  font-size: 11px;
  color: var(--ink-faint);
}

.trace-list {
  list-style: none;
  margin: 0;
  padding: 4px 12px 12px;
  position: relative;
}

.trace-list::before {
  content: '';
  position: absolute;
  top: 8px;
  bottom: 16px;
  left: 23px;
  width: 2px;
  background: var(--line);
}

.trace-item {
  position: relative;
  display: flex;
  gap: 10px;
  padding: 8px 0;
}

.trace-item:last-child {
  padding-bottom: 0;
}

/* 每步一个专属图标：蓝底白字，已完成态 */
.trace-icon {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  display: grid;
  place-items: center;
  position: relative;
  z-index: 1;
  box-shadow: 0 0 0 3px var(--brand-soft);
}

.trace-body {
  flex: 1;
  min-width: 0;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
}

.trace-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.trace-tool {
  background: var(--brand-soft);
  color: var(--brand);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
}

.trace-tool-name {
  color: var(--ink-muted);
  font-size: 11px;
}

.trace-step-check {
  margin-left: auto;
  color: var(--brand);
  flex: none;
}

.trace-thought {
  margin: 8px 0 0;
  color: var(--ink);
  font-size: 13px;
  line-height: 1.6;
}

.trace-observation {
  margin: 6px 0 0;
  color: var(--ink-muted);
  font-size: 13px;
  line-height: 1.6;
}

/* 进行中：分阶段状态列表 */
.live-list {
  list-style: none;
  margin: 0;
  padding: 10px 12px 6px;
}

.live-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
}

.live-line {
  position: absolute;
  left: 11px;
  top: 30px;
  bottom: -2px;
  width: 2px;
  background: var(--line);
}

.live-line-done {
  background: var(--brand);
  opacity: 0.45;
}

.live-item:last-child .live-line {
  display: none;
}

.live-icon {
  position: relative;
  z-index: 1;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
}

.live-icon-doing {
  background: var(--brand);
  color: #fff;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.16);
}

.live-icon-done {
  background: var(--brand-soft);
  color: var(--brand);
}

.live-icon-pending {
  background: var(--canvas);
  color: var(--ink-faint);
}

.live-pulse {
  position: absolute;
  inset: -4px;
  border-radius: 50%;
  border: 2px solid rgba(37, 99, 235, 0.4);
  animation: live-pulse-ring 1.6s ease-out infinite;
}

@keyframes live-pulse-ring {
  0% {
    transform: scale(0.85);
    opacity: 0.9;
  }
  100% {
    transform: scale(1.35);
    opacity: 0;
  }
}

.live-label {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-faint);
}

.live-label-doing {
  color: var(--ink);
  font-weight: 600;
}

.live-dots {
  letter-spacing: 1px;
}

.live-check {
  flex: none;
  color: var(--brand);
}

.live-spinner {
  flex: none;
  color: var(--brand);
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.live-hint {
  margin: 2px 0 10px;
  padding-left: 46px;
  font-size: 11.5px;
  color: var(--ink-faint);
}
</style>
