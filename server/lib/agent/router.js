// 消费有解 · agent 路由（Item 4：简单问题快捷直答；Item 1：信息太薄直接追问）
//
// 不是所有问题都需要走 5 轮规划循环：用户只问一句简单事实（比如“健身房
// 退费能找消协吗”），且没有金额/日期/商家说法这类硬事实，同时 top-1
// 案例检索分够高时，直接查案例+法条作答，跳过规划循环。
// 复杂纠纷（有金额/日期/商家说法，或 top-1 分不够高）一律走 planner 循环。
// 信息太薄（没有硬事实、检索也弱）时也不走循环：循环查完也只会追问
// 同样 3 个问题，直接追问（thin-info）。
// 路由结果写进 trace/response 的 route 字段，前端可展示走了哪条路。

import { rankCases } from '../retrieval.js';
import { hasStrongEvidence } from './planner.js';

/** top-1 融合相似度达到这个分，才认为“案例已经够像，可以直接答”。 */
export const QUICK_TOP1_MIN = 40;
/**
 * 分数稍低但焦点和法条都对得上时也放行（短问题关键词少，分数天然偏低；
 * focus≥0.5 且 legal≥0.5 说明争议焦点和适用法条都撞上了）。
 */
export const QUICK_GATE_MIN = 30;

function isQuickEnough(top1) {
  if (!top1) return false;
  if (top1.similarity >= QUICK_TOP1_MIN) return true;
  const d = top1.dimensions || {};
  return top1.similarity >= QUICK_GATE_MIN && (d.focus || 0) >= 0.5 && (d.legal || 0) >= 0.5;
}

/**
 * 路由判定：输入 buildQueryContext 的 ctx。
 * 返回 { route: 'quick-rag' | 'thin-info' | 'agent-loop', reason, top1 }。
 */
export function routeQuestion(ctx) {
  const { extracted } = ctx;
  const hasHardFacts =
    extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0;
  if (hasHardFacts) {
    return {
      route: 'agent-loop',
      reason: '问题里有金额/日期/商家说法，是具体纠纷，走完整规划循环。',
      top1: null,
    };
  }
  const { ranked } = rankCases(ctx, 'hybrid-rerank');
  const top1 = ranked.find((s) => s.similarity > 0) || null;
  if (isQuickEnough(top1)) {
    return {
      route: 'quick-rag',
      reason: `简单事实问题，最相似案例「${top1.item.title}」相似度 ${top1.similarity} 分，直接查案例和法条作答。`,
      top1,
    };
  }
  // Item 1（thin-info）：无硬事实、检索也弱时不走 5 轮规划循环——
  // 前 3 名连文本/焦点/法条任一维都撞不上 EVIDENCE_MIN，循环查完也只会
  // 追问同样 3 个问题。hasStrongEvidence 的判断与循环里 ask_user 的
  // 条件是同一把尺子（state.top 就是这里的 ranked 前 3 名）。
  // 有实质证据时绝不走这条路：直接作答不够格、但证据够出诊断的，仍走循环。
  const top3 = ranked.filter((s) => s.similarity > 0).slice(0, 3);
  if (!hasStrongEvidence({ top: top3 })) {
    return {
      route: 'thin-info',
      reason: top1
        ? `没有硬事实，最相似案例只有 ${top1.similarity} 分、且前 3 名都没有实质证据，直接追问关键事实。`
        : '没有硬事实，也没找到够像的案例，直接追问关键事实。',
      top1,
    };
  }
  return {
    route: 'agent-loop',
    reason: '没有硬事实、也不能直接作答，但检索到了实质证据，走完整规划循环出诊断。',
    top1,
  };
}
