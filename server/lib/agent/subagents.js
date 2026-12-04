// 消费有解 · agent 专家委派（Item 2：orchestrator-workers / subagent-as-tool）
//
// planner（orchestrator）把某个子任务委派给专家（worker）单独处理，
// 每个专家只拿到自己需要的那部分上下文（隔离上下文，避免互相干扰）：
//   - case_researcher（案例研究员）：只找最像的官方案例，讲清异同；
//   - law_researcher（法条研究员）：只核对适用法条和有效性；
//   - complaint_writer（投诉撰写员）：只按已核对的事实写投诉材料。
//
// 每个专家分两步走：先用 retrieval.js 的确定性函数出结果（与对应工具
// 同款字段，写回 state）；LLM 已配置时再用专家提示词把结果浓缩成
// 2–3 句结构化摘要——摘要只是给人看的，绝不用来改事实、金额、法条。
// LLM 未配置或调用失败时直接用确定性摘要，专家照常完成任务。
// modelConfig 在这里内联一份（与 server/routes/agent.js 同款写法，
// 避免 planner ↔ tools ↔ subagents 循环 import）。

import {
  rankCases,
  legalByKey,
  lawValidity,
  buildPlan,
  buildSolutions,
  buildScripts,
  LAW_PICK_LIMIT,
} from '../retrieval.js';

export const SPECIALISTS = ['case_researcher', 'law_researcher', 'complaint_writer'];

const SPECIALIST_LABEL = {
  case_researcher: '案例研究员',
  law_researcher: '法条研究员',
  complaint_writer: '投诉撰写员',
};

/** LLM 配置：沿用 analyze.js 的 modelConfig 写法，三个环境变量缺任一都不调用。 */
function modelConfig() {
  const apiKey = (process.env.LLM_API_KEY || '').trim();
  const baseUrl = (process.env.LLM_BASE_URL || '').trim();
  const model = (process.env.LLM_MODEL || '').trim();
  if (!apiKey || !baseUrl || !model) return { configured: false, model: null };
  return { configured: true, model, apiKey, baseUrl };
}

/** 去掉模型常包的 ``` fences，取纯文本。 */
function cleanText(text) {
  return String(text || '')
    .replace(/^```(?:json|text)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
    .slice(0, 300);
}

/** 专家摘要：LLM 浓缩检索结果，失败时返回 null（调用方用确定性摘要）。 */
async function polishWithModel(config, systemPrompt, userPayload) {
  if (!config.configured) return null;
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(userPayload) },
        ],
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const text = cleanText(data?.choices?.[0]?.message?.content ?? '');
    return text || null;
  } catch {
    return null;
  }
}

/** 从已搜到的案例取法条（与 tools.js 的 lawsFromTop 同款逻辑，去重、上限 5 条）。 */
function lawsFromTop(top) {
  const laws = [];
  const planLaws = [];
  const seen = new Set();
  for (const s of top || []) {
    for (const base of s.item.legalBases || []) {
      const law = legalByKey.get(`${base.law}__${base.article}`);
      if (!law || seen.has(law.id)) continue;
      seen.add(law.id);
      planLaws.push(law);
      laws.push({
        id: law.id,
        lawName: law.lawName,
        lawShort: law.lawShort,
        articleNo: law.articleNo,
        articleTitle: law.articleTitle,
        summary: law.summary,
        quote: law.quote,
        apply: `与相似案例「${s.item.title}」的争议焦点相关：${s.item.disputeFocus}`,
        validity: lawValidity(law),
      });
      if (laws.length >= LAW_PICK_LIMIT) break;
    }
    if (laws.length >= LAW_PICK_LIMIT) break;
  }
  return { laws, planLaws };
}

/** 案例研究员：只找最像的官方案例，讲清与用户情况的异同。 */
async function runCaseResearcher(state, config) {
  if (!state.top || !state.top.length) {
    const { ranked } = rankCases(state.ctx, 'hybrid-rerank');
    state.ranked = ranked;
    state.matched = ranked.filter((s) => s.similarity > 0);
    state.top = state.matched.slice(0, 3);
  }
  const top = state.top;
  const data = top.map((s) => ({
    id: s.item.id,
    title: s.item.title,
    similarity: s.similarity,
    disputeFocus: s.item.disputeFocus,
    outcome: s.item.outcome,
  }));
  const deterministicSummary = data.length
    ? `最像的案例是「${data[0].title}」（相似度 ${data[0].similarity} 分），争议焦点：${data[0].disputeFocus.replace(/。$/, '')}；处理结果：${data[0].outcome}。`
    : '官方案例库里没有找到相似案例。';
  const polished = await polishWithModel(
    config,
    '你是「消费有解」的案例研究员。只用给定的案例和用户问题，讲清最像的案例与用户情况哪里像、哪里不一样，不要编造案例、金额、日期或处理结果。只返回 2–3 句中文摘要。',
    { question: state.mergedQuestion, focus: state.ctx.focus, topCases: data },
  );
  return {
    summary: polished || deterministicSummary,
    data,
  };
}

/** 法条研究员：只核对适用法条和有效性，不碰案例匹配和投诉材料。 */
async function runLawResearcher(state, config) {
  if (!state.top || !state.top.length) await runCaseResearcher(state, config);
  const { laws, planLaws } = lawsFromTop(state.top);
  state.laws = laws;
  state.planLaws = planLaws;
  const deterministicSummary = laws.length
    ? `适用法条 ${laws.length} 条：${laws.map((l) => `《${l.lawShort}》${l.articleNo}`).join('、')}，其中有效 ${laws.filter((l) => l.validity.status === '有效').length} 条。`
    : '相似案例关联的法条未能在法条库对上。';
  const polished = await polishWithModel(
    config,
    '你是「消费有解」的法条研究员。只用给定的法条和案例，讲清每条法条对应用户情况的哪一点、是否现行有效，不要编造法条、条文号或有效性。只返回 2–3 句中文摘要。',
    {
      question: state.mergedQuestion,
      laws: laws.map((l) => ({ id: l.id, lawName: l.lawName, articleNo: l.articleNo, validity: l.validity.status })),
    },
  );
  return {
    summary: polished || deterministicSummary,
    data: laws,
  };
}

/** 投诉撰写员：只按已核对的事实写投诉材料；事实没核对过时拒绝。 */
async function runComplaintWriter(state, config) {
  if (!state.factsConfirmed) {
    return {
      summary: '事实还没经过用户核对，投诉撰写员拒绝动笔：请先请用户核对事实清单。',
      data: null,
    };
  }
  if (!state.top || !state.top.length) await runCaseResearcher(state, config);
  if (!state.planLaws) await runLawResearcher(state, config);
  const solutions = buildSolutions(state.ctx.extracted, state.ctx.focus);
  const scripts = buildScripts(state.ctx.extracted, state.ctx.focus);
  const plan = buildPlan(state.ctx, state.top, state.planLaws || [], solutions, scripts);
  state.plan = plan;
  state.complaintMaterial = plan.complaintMaterial;
  const fields = plan.complaintMaterial.fields;
  const deterministicSummary = `投诉材料字段已备好：时间 ${fields.time}、金额 ${fields.amount}、诉求 ${fields.demands.join('、')}、法条 ${fields.laws.join('、') || '无'}、证据 ${fields.evidence.length} 项。`;
  const polished = await polishWithModel(
    config,
    '你是「消费有解」的投诉撰写员。只用给定的已核对事实和投诉材料字段，讲清投诉对象、诉求和依据是什么，不要编造金额、日期、法条或证据。只返回 2–3 句中文摘要。',
    {
      facts: (state.confirmedFacts || plan.facts).map((f) => f.text),
      fields: { time: fields.time, amount: fields.amount, demands: fields.demands, laws: fields.laws },
    },
  );
  return {
    summary: polished || deterministicSummary,
    data: plan.complaintMaterial,
  };
}

/**
 * 委派给专家。kind：case_researcher | law_researcher | complaint_writer。
 * 返回 { summary, data }（与工具返回同形，供 trace 展示）。
 */
export async function runSpecialist(kind, state) {
  const config = modelConfig();
  const label = SPECIALIST_LABEL[kind] || kind;
  if (kind === 'case_researcher') {
    const r = await runCaseResearcher(state, config);
    return { summary: `${label}：${r.summary}`.slice(0, 200), data: r.data };
  }
  if (kind === 'law_researcher') {
    const r = await runLawResearcher(state, config);
    return { summary: `${label}：${r.summary}`.slice(0, 200), data: r.data };
  }
  if (kind === 'complaint_writer') {
    const r = await runComplaintWriter(state, config);
    return { summary: `${label}：${r.summary}`.slice(0, 200), data: r.data };
  }
  return { summary: `未知的专家类型：${kind}。`, data: null };
}
