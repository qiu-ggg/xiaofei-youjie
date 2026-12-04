// 消费有解 · agent 规划器 + 循环（第 8 项：agent 编排层）
//
// 每轮：把当前状态（合并后的问题、history、已调工具及结果摘要）发给
// DeepSeek，要求只返回 JSON { nextTool, reasoning, args }；nextTool 是
// 注册表 6 个工具之一或 'finish'。LLM 未配置或返回不合法时，用确定性
// 回落规划器（与 analyze.js 同款顺序）。最多 5 轮，超了强制 finish。
// ask_user 被选中时循环暂停（planner 返回 paused），等用户回答后再调一次。
//
// 规划器顺序开关（2026-11-28，优化第 2 条：deterministic planner 作默认）：
//   LLM_PLANNER 未设置（默认）：deterministic-first——先走确定性规划器，
//     只有它处理不了的状态（查完案例仍证据弱 + 有硬事实）才升级到 LLM 规划器。
//   LLM_PLANNER=llm-first（或 LLM_PLANNER_FIRST=1）：恢复旧行为，LLM 规划器优先。
//   LLM_PLANNER=off：彻底关掉 LLM 规划器，只走确定性规划器（评测 / 排障用）。

import { TOOL_MAP, TOOL_NAMES, TOOLS, syncAgentPlan } from './tools.js';

export const MAX_STEPS = 5;

/** LLM 配置：沿用 analyze.js 的 modelConfig 写法，三个环境变量缺任一都不调用。 */
export function modelConfig() {
  const apiKey = (process.env.LLM_API_KEY || '').trim();
  const baseUrl = (process.env.LLM_BASE_URL || '').trim();
  const model = (process.env.LLM_MODEL || '').trim();
  if (!apiKey || !baseUrl || !model) return { configured: false, model: null };
  return { configured: true, model, apiKey, baseUrl };
}

/** 去掉模型常包的 ```json fences，再解析 JSON；解析失败返回 null。 */
function parseModelJson(text) {
  const clean = String(text || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(clean);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    return null;
  }
  return null;
}

/** 初始循环状态：tools.js 的各工具 run(state) 会往里写结果。 */
export function createAgentState({ mergedQuestion, question, ctx, categoryKey = '' }) {
  return {
    mergedQuestion,
    question,
    ctx,
    categoryKey,
    called: [],
    toolResults: {},
    ranked: null,
    matched: [],
    top: [],
    laws: [],
    planLaws: [],
    communityMatches: [],
    metadataFilter: null,
    plan: null,
    complaintMaterial: null,
    questions: null,
    photoPrompt: '',
    photoRequested: false,
    askedAfterSearch: false,
    // Item 1：显式待办清单（write_plan 工具创建，syncAgentPlan 打勾）。
    agentPlan: null,
    // Item 7：事实核对（requireFactConfirm 由请求体 confirmFacts 开启）。
    requireFactConfirm: false,
    factsConfirmed: false,
    factsToConfirm: null,
    confirmedFacts: null,
    // Item 2：已委派过的专家（delegate 工具按专家名去重）。
    delegated: [],
    // Item 6：本轮 LLM 规划器消耗的 token 总数（usage 累加，未配置时为 0）。
    llmTokens: 0,
  };
}

/**
 * 检索证据是否够强（Self-RAG 的 Retrieve 判定：先查，再看证据够不够，
 * 而不是凭感觉先问——AkariAsai/self-rag，MIT）。
 *
 * 前 3 个案例里，任一案例的 text / focus / legal 任一维 ≥ 0.1，就算有
 * 实质证据，可以出诊断；outcome 维不算——“退/赔”这类诉求词几乎每题
 * 都有，单独撞上它说明不了什么。
 *
 * 实测 40 题集（2026-11-26）：28 道已完成题的 top-1 这一项最低 0.188；
 * 12 道追问题里 10 道 ≥ 0.1、只有 2 道（RAG-030 瘦身糖果、RAG-035
 * 假运动鞋）低于 0.1；阈值 0.1 正好把“证据够、能答”与“证据太弱、
 * 该追问”分开。金额缺失不算证据弱——金额只影响索赔基数，不影响
 * 能不能诊断，缺了它 plan 里已有 infoGaps 和占位符，诊断照常出。
 */
export const EVIDENCE_MIN = 0.1;

export function hasStrongEvidence(state) {
  const top = state.top || [];
  for (const s of top.slice(0, 3)) {
    const d = s.dimensions || {};
    if (Math.max(d.text || 0, d.focus || 0, d.legal || 0) >= EVIDENCE_MIN) return true;
  }
  return false;
}

/** 案情是否靠照片更能说清：商品瑕疵标签，或提到瑕疵/损坏/单据/合同等词。 */
function photoWouldHelp(state) {
  const tags = new Set((state.ctx.inferredTags || []).map((t) => t.tag));
  if (tags.has('product_defect')) return true;
  return /瑕疵|竖线|裂屏|屏裂|损坏|划痕|掉漆|单据|合同|发票|收据|小票|聊天记录/.test(state.mergedQuestion);
}

/**
 * 确定性回落规划器（LLM 未配置或返回不合法时用）。
 * 返回 { toolCalls: [{tool, args}...], reasoning }，与 LLM 决定同形。
 * 顺序：先 write_plan 列清单 → 三路检索并行一轮
 * （search_official_cases + search_laws + search_community_posts）→
 * 检索证据太弱、且没有任何硬事实时 ask_user（只问一次）→
 * （要求核对事实且事实够时 confirm_facts）→
 * 靠照片更能说清时 request_photo → generate_complaint_material → finish。
 *
 * 先查再问（Self-RAG 的 Retrieve 判定）：2026-11-26 之前是“问题太薄
 * 先追问”，结果 40 道评测题里 12 道被拦在诊断门外——其中 10 道检索
 * 本来就能找到对的案例和法条（比如“榴莲品种不对能退一赔三吗”，
 * CASE-017 就是同一件事），只因缺金额就被迫停下。现在改成查完再看
 * 证据：证据够强就直接出诊断，缺的金额写进 infoGaps 和投诉材料占位
 * 符里一并问出来；只有证据也弱、且问题里连金额/时间/商家说法都没
 * 有时才追问（给了硬事实但实在找不到案例的，如实说没找到、给通用
 * 步骤，不追问）。
 * 三路检索并行一轮（Anthropic “parallelization / sectioning”：互相独立的
 * 子任务同时跑、结果再汇总）：三者互相不依赖结果——search_laws 没查到
 * 案例时会自己先补查一次，社区检索只读 posts 表。分开调要占 3 轮，
 * 并成一轮省 2 轮：既少两次规划调用、答案更快，也让拍照路径能在
 * 5 轮预算内走完（清单→检索→拍照→备材料→finish），不用把 MAX_STEPS 加到 6。
 */
const SEARCH_BATCH = ['search_official_cases', 'search_laws', 'search_community_posts'];

export function deterministicNext(state) {
  const called = state.called;
  const single = (nextTool, reasoning, args = {}) => ({ toolCalls: [{ tool: nextTool, args }], reasoning });
  const batch = (tools, reasoning) => ({ toolCalls: tools.map((tool) => ({ tool, args: {} })), reasoning });
  // Item 1：第 1 步永远先列待办清单（write_plan），再开始查案例。
  if (!state.agentPlan) {
    return single(
      'write_plan',
      '先列一个待办清单：查案例、查法条、看用户分享、备投诉材料，再一步步走。',
    );
  }
  const last = called[called.length - 1];
  // Item 2：刚委派过专家时，确定性回落按专家已完成的工作继续——
  // 案例研究员视同查过案例，法条研究员视同查过法条，投诉撰写员视同备好材料。
  const delegatedLast = last === 'delegate' ? state.delegated[state.delegated.length - 1] : null;
  const effectiveLast =
    delegatedLast === 'law_researcher'
      ? 'search_laws'
      : delegatedLast === 'complaint_writer'
        ? 'generate_complaint_material'
        : delegatedLast === 'case_researcher'
          ? 'search_official_cases'
          : last;
  // write_plan 刚列完清单：按没调过工具一样，从检索开始。
  // 先查再问：不凭“问题太薄”先追问，查完看证据再决定问不问。
  if (!called.length || last === 'write_plan') {
    // 三路检索并行一轮：官方案例、法条、用户分享各查各的、一次查完。
    return batch(
      SEARCH_BATCH,
      '先三路一起查：官方案例、适用法条、用户分享，各查各的、一次查完；查完再看证据够不够出诊断。',
    );
  }
  if (effectiveLast === 'search_official_cases') {
    // 只查了案例：法条和社区还没查，并成一轮补齐（法条会自己先补查案例）。
    return batch(
      ['search_laws', 'search_community_posts'],
      '相似案例已找到，法条和用户分享一起查：法条给诊断法律依据，社区看看别人怎么处理的。',
    );
  }
  if (effectiveLast === 'search_laws') {
    return single(
      'search_community_posts',
      '官方案例和法条都有了，再看看社区里其他用户有没有类似经历可以参考。',
    );
  }
  if (effectiveLast === 'search_community_posts') {
    // 证据太弱且没有任何硬事实才追问（只问一次）：前 3 个案例和问题基本
    // 不沾边，问题里也没有金额、时间、商家说法可以落脚。证据够强时直接
    // 往下走；只有金额/时间/商家说法、但实在找不到相似案例时，也照常出
    // 诊断——如实说没找到、给通用步骤（smoke-agent 第 8 项守着这条），
    // 而不是追问。缺金额本身不单独追问，金额只影响索赔基数，plan 的
    // infoGaps 和投诉材料占位符里会一并问出来。
    const { extracted } = state.ctx;
    const hasHardFacts =
      extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0;
    if (!state.askedAfterSearch && !hasStrongEvidence(state) && !hasHardFacts) {
      state.askedAfterSearch = true;
      return single(
        'ask_user',
        '查到的案例和问题基本不沾边，问题里也没有金额、时间、商家说法这些关键事实，先追问关键事实再查。',
      );
    }
    // Item 7：用户要求先核对事实、且事实够时，备材料之前先请用户核对。
    if (state.requireFactConfirm && !state.factsConfirmed && hasConfirmableFacts(state)) {
      return single(
        'confirm_facts',
        '事实已经够出诊断了，先请你核对一下金额、时间、商家说法对不对，确认无误再备投诉材料。',
      );
    }
    if (photoWouldHelp(state) && !state.photoRequested) {
      return single(
        'request_photo',
        '这类问题靠照片更能说清：商品瑕疵、单据或合同拍下来，事实会比文字描述更准。',
      );
    }
    return single(
      'generate_complaint_material',
      '案例、法条、社区经验都查完了，信息够出诊断，先把投诉材料的字段备好。',
    );
  }
  // Item 7：事实核对完了，继续备投诉材料。
  if (effectiveLast === 'confirm_facts') {
    return single(
      'generate_complaint_material',
      '事实已核对无误，接下来把投诉材料的字段备好。',
    );
  }
  if (effectiveLast === 'request_photo') {
    return single(
      'generate_complaint_material',
      '已请用户拍照补充，拍照识别的事实会随下一轮 history 回来；先把现有的投诉材料字段备好。',
    );
  }
  if (effectiveLast === 'generate_complaint_material') {
    return single('finish', '投诉材料字段已备好，可以出完整诊断和分步骤方案了。');
  }
  return single('finish', '已收集足够信息，可以出完整诊断了。');
}

/** LLM 规划器：返回 { toolCalls: [{tool, args}], reasoning }；不合法返回 null。 */
async function planNextWithLLM(config, state, step) {
  const toolsDesc = TOOLS.map((t) => `- ${t.name}：${t.description}`).join('\n');
  const calledSummary = state.called.length
    ? state.called
        .map((name, i) => {
          const obs = state.toolResults[name]?.summary || '';
          return `第 ${i + 1} 步调了 ${name}，结果：${obs}`;
        })
        .join('\n')
    : '还没调过任何工具。';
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
        max_tokens: 600,
        messages: [
          {
            role: 'system',
            content: `你是「消费有解」的诊断规划器，决定下一步调哪个工具。只返回 JSON，不要返回其他内容。

单工具时返回：{"nextTool": "工具名或 finish", "reasoning": "中文一两句，说清为什么调这个", "args": {}}。
一次并行调多个工具时返回：{"tool_calls": [{"tool": "工具名", "args": {}}, ...], "reasoning": "中文一两句"}。
只有 search_official_cases、search_laws、search_community_posts 可以并行；
write_plan、ask_user、request_photo、confirm_facts、delegate、generate_complaint_material 每次只能单独调。

可选工具：
${toolsDesc}
- finish：信息已够出完整诊断，不再调工具。

必须遵守：
1. nextTool 只能是上面列出的工具名之一或 finish，不要编造工具名。
2. 不要凭感觉先追问：先调三路检索查案例，查完再看证据——最相似案例和问题基本不沾边（文本、焦点、法条都对不上）时才调 ask_user 追问；只缺金额时不要追问，金额不影响出诊断，诊断里会标出来请用户补充。
3. 查案例之前不要调 search_laws；出诊断之前先调 generate_complaint_material 备好投诉材料字段。
4. reasoning 只写一两句中文，说清为什么是这一步，不要编造用户没给的事实。
5. 不要重复调已经调过的工具；投诉材料备好（调过 generate_complaint_material）之后直接 finish，不再追问。
6. 第 1 步先调 write_plan 列出待办清单，再开始查案例。
7. 事实已经够出诊断、且用户要求先核对事实时，在备投诉材料之前调 confirm_facts 请用户核对事实清单；事实不够时不要调它。
8. 某一步值得专家单独深挖时可以调 delegate（args 里传 specialist：case_researcher / law_researcher / complaint_writer）；投诉撰写员只有在事实已核对后才能委派，委派时不要重复委派同一个专家。`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              step,
              maxSteps: MAX_STEPS,
              question: state.mergedQuestion,
              focus: state.ctx.focus,
              category: state.ctx.category?.category?.name || '',
              extracted: state.ctx.extracted,
              calledSummary,
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    // Item 6：累计本轮规划器消耗的 token（供 agent_runs 结构化追踪用）。
    if (data?.usage?.total_tokens) state.llmTokens = (state.llmTokens || 0) + data.usage.total_tokens;
    const text = data?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelJson(text);
    if (!parsed || typeof parsed !== 'object') return null;
    const reasoning = typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
      ? parsed.reasoning.trim().slice(0, 200)
      : '';
    if (!reasoning) return null;
    // Item 8：并行决定 { tool_calls: [{tool, args}] }；单工具决定 { nextTool, args }。
    if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length) {
      const toolCalls = parsed.tool_calls
        .filter((c) => c && typeof c.tool === 'string')
        .map((c) => ({ tool: c.tool, args: c.args && typeof c.args === 'object' ? c.args : {} }));
      if (!toolCalls.length) return null;
      return { toolCalls, reasoning };
    }
    const nextTool = parsed.nextTool;
    if (nextTool !== 'finish' && !TOOL_MAP.has(nextTool)) return null;
    return {
      nextTool,
      reasoning,
      args: parsed.args && typeof parsed.args === 'object' ? parsed.args : {},
    };
  } catch {
    return null;
  }
}

/**
 * 校验 LLM 规划器的决定：LLM 偶尔会跳步（没查案例就 finish/查法条/备材料）
 * 或重复调已调过的工具，或在材料备好后还追问。校验不通过返回 null，
 * 调用方改用确定性回落——确定性回落永远是安全底线。跳步时直接纠正为
 * 先查案例（trace 里留一笔，不让演示里出现只有 finish 的空推理）。
 *
 * Item 8（并行调用）：决定可以是一批工具 { toolCalls: [{tool, args}, ...] }。
 * 只有 search_official_cases / search_laws / search_community_posts 可以并行
 * （三者互相不依赖结果：search_laws 没查到案例时会自己先补查一次）；
 * write_plan、ask_user、request_photo、confirm_facts、delegate、
 * generate_complaint_material 每次只能单独调——一批里混进它们，整批作废。
 * finish 只能单独出现，且必须先查过案例。
 */
const PARALLEL_OK = new Set(['search_official_cases', 'search_laws', 'search_community_posts']);

/** 事实是否够核对：金额/日期/商家说法至少有一项（Item 7 用）。 */
export function hasConfirmableFacts(state) {
  const { extracted } = state.ctx;
  return (
    extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0
  );
}

function validateToolCalls(state, calls) {
  const called = new Set(state.called);
  // Item 2：案例研究员委派过 = 案例已经查过（state.top 已写回），视同查过案例。
  const casesDone =
    called.has('search_official_cases') || (state.delegated || []).includes('case_researcher');
  const seen = new Set();
  const out = [];
  for (const c of calls) {
    const name = c?.tool;
    if (typeof name !== 'string') return null;
    if (name === 'finish') {
      // finish 只能单独出现，且必须先查过案例。
      if (calls.length > 1) return null;
      if (!casesDone) {
        return [
          {
            tool: 'search_official_cases',
            args: {},
            reasoning: '先在官方案例库里找最相似的案例，再决定下一步。',
          },
        ];
      }
      out.push({ tool: 'finish', args: {} });
      continue;
    }
    if (!TOOL_MAP.has(name)) return null;
    // 证据已够时不再追问：查完案例、证据够强（文本/焦点/法条任一维对得上），
    // 追问只会挡住本可以出的诊断；校验不通过改走确定性回落继续诊断。
    if (name === 'ask_user' && hasStrongEvidence(state)) return null;
    // Item 2：delegate 按专家去重——同一专家不重复委派，不同专家可以各委派一次；
    // 投诉撰写专家只有在事实已核对后才允许委派。
    if (name === 'delegate') {
      const spec = c?.args?.specialist;
      if (!['case_researcher', 'law_researcher', 'complaint_writer'].includes(spec)) return null;
      if (seen.has(`delegate:${spec}`) || (state.delegated || []).includes(spec)) return null;
      if (spec === 'complaint_writer' && !state.factsConfirmed) return null;
      if (calls.length > 1) return null; // 委派只能单独调，不能并行。
      seen.add(`delegate:${spec}`);
      out.push({ tool: name, args: { specialist: spec } });
      continue;
    }
    // 已调过的工具不再调：工具结果已缓存，重复调只会浪费一轮。
    if (called.has(name) || seen.has(name)) return null;
    // 并行白名单之外的工具只能单独调。
    if (calls.length > 1 && !PARALLEL_OK.has(name)) return null;
    // Item 7：核对事实只有在用户开启且事实够时才允许。
    if (name === 'confirm_facts' && (!state.requireFactConfirm || !hasConfirmableFacts(state))) return null;
    seen.add(name);
    out.push({ tool: name, args: c.args && typeof c.args === 'object' ? c.args : {} });
  }
  // 诊断还没开始：finish / 查法条 / 备材料 / 核对事实之前必须先查案例。
  if (!casesDone) {
    const needsCasesFirst = out.some((c) =>
      ['finish', 'search_laws', 'generate_complaint_material', 'confirm_facts'].includes(c.tool),
    );
    if (needsCasesFirst) {
      return [
        {
          tool: 'search_official_cases',
          args: {},
          reasoning: '先在官方案例库里找最相似的案例，再决定下一步。',
        },
      ];
    }
  }
  // 投诉材料已备好：诊断已经可以出了，不再追问。
  if (out.some((c) => c.tool === 'ask_user') && called.has('generate_complaint_material')) {
    return [{ tool: 'finish', args: {}, reasoning: '信息已够出完整诊断，不再追问。' }];
  }
  return out;
}

function validateDecision(state, decision) {
  // 归一化：单工具决定 { nextTool } 和并行决定 { toolCalls } 走同一套校验。
  const rawCalls =
    Array.isArray(decision.toolCalls) && decision.toolCalls.length
      ? decision.toolCalls
      : [{ tool: decision.nextTool, args: decision.args || {} }];
  // Item 1：清单还没列，第 1 步必须是 write_plan。
  if (!state.agentPlan && !rawCalls.some((c) => c?.tool === 'write_plan')) {
    return {
      toolCalls: [{ tool: 'write_plan', args: {}, reasoning: '先列一个待办清单，再开始查案例。' }],
      reasoning: '先列一个待办清单，再开始查案例。',
    };
  }
  const valid = validateToolCalls(state, rawCalls);
  if (!valid) return null;
  return { ...decision, toolCalls: valid };
}

/**
 * agent 循环：最多 MAX_STEPS 轮，每轮可并行调一批工具，超了强制 finish。
 * 返回 { finished, paused, pauseKind, trace, plannerUsed, plan, state }。
 * - paused=true 且 pauseKind='ask_user'：本轮选中了 ask_user，已把 questions
 *   记进 state，调用方直接返回追问响应（不扣次数）；用户回答后带着 history 再调一次。
 * - paused=true 且 pauseKind='confirm_facts'：本轮选中了 confirm_facts，已把
 *   factsToConfirm 记进 state，调用方返回事实核对卡；用户确认后带着
 *   confirmedFacts 再调一次。
 * - finished=true：可以出完整诊断（或已到步数上限）。
 * trace 每项：{ step, thought, tool, args, observation }，observation ≤200 字。
 * plan：write_plan 列出的待办清单（含每步是否已完成），供前端渲染勾选清单。
 */
/** 规划器顺序（见文件头注释）：'deterministic-first'（默认）| 'llm-first' | 'off'。 */
export function plannerMode() {
  const v = (process.env.LLM_PLANNER || '').trim().toLowerCase();
  if (v === 'off') return 'off';
  if (v === 'llm-first' || process.env.LLM_PLANNER_FIRST === '1') return 'llm-first';
  return 'deterministic-first';
}

/**
 * deterministic 规划器处理不了、值得升级到 LLM 规划器的状态：
 * 已查过案例、证据仍弱、且问题里有硬事实——deterministic 只能按通用
 * 步骤出诊断，LLM 可能委派专家深挖或追问关键事实。
 * 还没查过案例时证据未知，不升级（先走 deterministic 查一轮）；
 * deterministic 已决定收尾时状态已解决，也不升级。
 */
function needsLlmEscalation(state, decision) {
  // state.top 初始是 []：还没查过案例时证据未知，不升级（先走 deterministic 查一轮）。
  if (!state.top || state.top.length === 0) return false;
  if (decision.toolCalls.length === 1 && decision.toolCalls[0].tool === 'finish') return false;
  const { extracted } = state.ctx;
  const hasHardFacts =
    extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0;
  return hasHardFacts && !hasStrongEvidence(state);
}

export async function runAgentLoop(state, config = modelConfig(), options = {}) {
  const trace = [];
  let plannerUsed = 'deterministic';
  const mode = plannerMode();
  let step = 0;
  // Batch F · Item 8 (SSE milestones-first)：可选 onStep 回调，每轮完成
  // 后把本轮新增的 trace 步推给调用方（由 agent.js 转成 SSE step 事件）。
  // 只通知，不改变规划顺序、MAX_STEPS 或 Batch A 的 flag 行为。
  const onStep = typeof options?.onStep === 'function' ? options.onStep : null;
  const emitStep = (round, beforeLen) => {
    if (!onStep) return;
    try {
      onStep({ round, steps: trace.slice(beforeLen), plannerUsed });
    } catch {
      /* 回调异常不影响循环 */
    }
  };
  for (let round = 1; round <= MAX_STEPS; round++) {
    let decision = null;
    // llm-first（旧行为）：LLM 规划器优先，返回不合法才回落到确定性规划器。
    if (mode === 'llm-first' && config.configured) {
      decision = await planNextWithLLM(config, state, round);
      if (decision) {
        // LLM 的决定先过校验：跳步纠正、重复调改走确定性回落。
        decision = validateDecision(state, decision);
        if (decision) plannerUsed = 'llm';
      }
    }
    if (!decision) {
      // 确定性规划器是默认：先算出确定性决定；只有它处理不了的状态
      // 才升级到 LLM 规划器（off 模式下永不升级）。
      decision = deterministicNext(state);
      if (mode === 'deterministic-first' && config.configured && needsLlmEscalation(state, decision)) {
        const llmDecision = await planNextWithLLM(config, state, round);
        if (llmDecision) {
          const validated = validateDecision(state, llmDecision);
          if (validated) {
            decision = validated;
            plannerUsed = 'llm';
          }
        }
      }
    }
    const calls = decision.toolCalls;
    const reasoning = decision.reasoning || '';
    const roundTraceBefore = trace.length;

    // finish：单步收尾。
    if (calls.length === 1 && calls[0].tool === 'finish') {
      step += 1;
      syncAgentPlan(state, true);
      trace.push({
        step,
        thought: reasoning,
        tool: 'finish',
        args: {},
        observation: '已收集足够信息，开始生成完整诊断。',
      });
      emitStep(round, roundTraceBefore);
      return { finished: true, paused: false, pauseKind: null, trace, plannerUsed, plan: state.agentPlan || null, state };
    }

    // 执行一批工具：并行时 Promise.all 一起跑，单工具时就是一次调用。
    const results = await Promise.all(
      calls.map(async (c) => {
        const tool = TOOL_MAP.get(c.tool);
        if (!tool) return { tool: c.tool, result: null, missing: true };
        const result = await tool.run(state, c.args || {});
        return { tool: c.tool, result };
      }),
    );
    for (const { tool: name, result, missing } of results) {
      step += 1;
      state.called.push(name);
      trace.push({
        step,
        thought: reasoning,
        tool: name,
        args: calls.find((c) => c.tool === name)?.args || {},
        observation: missing ? '规划器返回了未注册的工具，已跳过。' : String(result?.summary || '').slice(0, 200),
      });
      if (name === 'ask_user') {
        syncAgentPlan(state);
        emitStep(round, roundTraceBefore);
        return { finished: false, paused: true, pauseKind: 'ask_user', trace, plannerUsed, plan: state.agentPlan || null, state };
      }
      if (name === 'confirm_facts') {
        syncAgentPlan(state);
        emitStep(round, roundTraceBefore);
        return { finished: false, paused: true, pauseKind: 'confirm_facts', trace, plannerUsed, plan: state.agentPlan || null, state };
      }
    }
    syncAgentPlan(state);
    emitStep(round, roundTraceBefore);
  }
  // 步数用完还没 finish：强制收尾，trace 里记一笔。
  step += 1;
  syncAgentPlan(state, true);
  trace.push({
    step: MAX_STEPS + 1,
    thought: '已到最多 5 轮，按现有信息出完整诊断。',
    tool: 'finish',
    args: {},
    observation: '已收集足够信息，开始生成完整诊断。',
  });
  emitStep(MAX_STEPS, trace.length - 1);
  return { finished: true, paused: false, pauseKind: null, trace, plannerUsed, plan: state.agentPlan || null, state };
}

export { TOOL_NAMES };
