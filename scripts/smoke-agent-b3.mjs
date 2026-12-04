// 消费有解 · Batch 3 新功能冒烟：Item 2 专家委派 + Item 6 结构化追踪
// 用法：node scripts/smoke-agent-b3.mjs
// 不用 Supabase / 真实 LLM：Supabase 未配置时 recordAgentRun 静默跳过；
// 专家委派的 LLM 浓缩未配置时用确定性摘要；规划器调用用 fetch 桩模拟。
process.env.LLM_API_KEY = 'dummy-key';
process.env.LLM_BASE_URL = 'https://dummy.example/v1';
process.env.LLM_MODEL = 'dummy-model';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;

const { buildQueryContext } = await import('../server/lib/retrieval.js');
const { createAgentState, modelConfig, runAgentLoop } = await import('../server/lib/agent/planner.js');
const { runSpecialist } = await import('../server/lib/agent/subagents.js');
const { recordAgentRun } = await import('../server/lib/agent/trace.js');

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

// ---- fetch 桩：只拦截规划器的 /chat/completions 调用 ----
// 注意：专家委派里的 polishWithModel 也调 /chat/completions，但它的
// system 提示词是“研究员/撰写员”；只有“诊断规划器”的调用才消费 stub 决定，
// 其余的返回一段固定摘要，不消费计数。
let stubDecisions = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (typeof url === 'string' && url.includes('/chat/completions') && stubDecisions) {
    let body = {};
    try {
      body = JSON.parse(options?.body || '{}');
    } catch {
      body = {};
    }
    const systemPrompt = body?.messages?.[0]?.content || '';
    if (!systemPrompt.includes('诊断规划器')) {
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '专家摘要（桩）。' } }],
        }),
      };
    }
    const decision = stubDecisions();
    return {
      ok: true,
      json: async () => ({
        usage: { total_tokens: 10 },
        choices: [{ message: { content: JSON.stringify(decision) } }],
      }),
    };
  }
  return realFetch(url, options);
};

function toolNames(trace) {
  return (trace || []).map((t) => t.tool);
}

function makeState(question) {
  const ctx = buildQueryContext(question, '');
  return createAgentState({ mergedQuestion: question, question, ctx, categoryKey: '' });
}

const GYM = '楼下健身房让我办了卡，充了3000块，现在不给退';
// 升级路径专用问题：有硬事实（2000元）但检索证据弱（前 3 名 text/focus/legal
// 均 < 0.1），deterministic 查完三路检索后触发 needsLlmEscalation，才会咨询
// LLM 规划器——这是 Batch A 之后唯一能走到 delegate 的路径；GYM 证据够强，
// 从不升级，桩再怎么返回 delegate 也测不到。
const WEAK = '花了2000元报了线上配音课，上了两节觉得没用想退费';

try {
  // ---- Item 2：专家直调（无 LLM 时用确定性结果） ----
  const s1 = makeState(GYM);
  const caseRes = await runSpecialist('case_researcher', s1);
  // 案例库扩到 200 条后 GYM 的 top-1 是 CASE-096（预付卡退费，57.6 分），
  // 不再是旧的 CASE-008：断言专家结果与检索 top-1 一致，而不是写死旧 ID。
  check('专家：案例研究员找到相似案例', Array.isArray(caseRes.data) && caseRes.data.length > 0 && caseRes.data[0].id === s1.top?.[0]?.item?.id, JSON.stringify(caseRes.data?.[0]));
  check('专家：案例研究员把 top 写回 state', Array.isArray(s1.top) && s1.top.length > 0);
  check('专家：案例研究员摘要提到最像案例', caseRes.summary.includes(s1.top?.[0]?.item?.title || ''), caseRes.summary);

  const lawRes = await runSpecialist('law_researcher', s1);
  check('专家：法条研究员找到法条', Array.isArray(lawRes.data) && lawRes.data.length > 0, JSON.stringify(lawRes.data?.map((l) => l.id)));
  check('专家：法条研究员把 laws 写回 state', Array.isArray(s1.laws) && s1.laws.length > 0);

  // 投诉撰写员：事实未核对时拒绝；核对后才写材料。
  const writerRefused = await runSpecialist('complaint_writer', s1);
  check('专家：事实未核对时投诉撰写员拒绝', writerRefused.data === null && writerRefused.summary.includes('拒绝'), writerRefused.summary);
  s1.factsConfirmed = true;
  const writerOk = await runSpecialist('complaint_writer', s1);
  check('专家：事实核对后投诉撰写员写出材料', writerOk.data?.fields?.amount === '3000元', JSON.stringify(writerOk.data?.fields));
  check('专家：投诉撰写员把材料写回 state', s1.complaintMaterial?.fields?.amount === '3000元');

  const unknown = await runSpecialist('not_a_specialist', makeState(GYM));
  check('专家：未知类型返回提示不崩', typeof unknown.summary === 'string' && unknown.data === null);

  // ---- Item 2：经 planner 委派（走真实升级路径） ----
  // Batch A 之后 deterministic-first 是默认：LLM 规划器只在 needsLlmEscalation
  // 时被咨询（已查过案例、证据仍弱、有硬事实）。下面三组都用 WEAK 问题：
  // 第 1 轮列清单、第 2 轮三路检索查完证据仍弱 → 第 3 轮升级，桩的 delegate
  // 决定才会被采纳；之后每轮证据仍弱，继续升级，直到材料备好/finish。
  // LLM 第 3 轮委派案例研究员，第 4 轮委派法条研究员，第 5 轮 finish 收尾。
  let i2 = 0;
  stubDecisions = () => {
    i2 += 1;
    if (i2 === 1) return { nextTool: 'delegate', reasoning: '证据太弱，让案例研究员深挖最像的案例。', args: { specialist: 'case_researcher' } };
    if (i2 === 2) return { nextTool: 'delegate', reasoning: '让法条研究员核对法条。', args: { specialist: 'law_researcher' } };
    return { nextTool: 'finish', reasoning: '够了。' };
  };
  const r2 = await runAgentLoop(makeState(WEAK), modelConfig());
  const names2 = toolNames(r2.trace);
  check('委派（升级路径）：trace 里有两次 delegate', names2.filter((n) => n === 'delegate').length === 2, JSON.stringify(names2));
  check('委派（升级路径）：升级前已查完三路检索，再委派、再收尾', JSON.stringify(names2) === JSON.stringify(['write_plan', 'search_official_cases', 'search_laws', 'search_community_posts', 'delegate', 'delegate', 'finish']), JSON.stringify(names2));
  check('委派（升级路径）：仍正常结束', r2.finished === true, JSON.stringify(names2));
  check('委派（升级路径）：state.delegated 记了两个专家', JSON.stringify(r2.state.delegated) === JSON.stringify(['case_researcher', 'law_researcher']), JSON.stringify(r2.state.delegated));
  check('委派（升级路径）：升级确实咨询了 LLM', r2.plannerUsed === 'llm', r2.plannerUsed);

  // 投诉撰写员在事实未核对时不允许委派 → 校验作废，走确定性回落。
  let i2b = 0;
  stubDecisions = () => {
    i2b += 1;
    return { nextTool: 'delegate', reasoning: '让投诉撰写员写材料。', args: { specialist: 'complaint_writer' } };
  };
  const r2b = await runAgentLoop(makeState(WEAK), modelConfig());
  check('委派：事实未核对时投诉撰写员被拦下', !toolNames(r2b.trace).includes('delegate'), JSON.stringify(toolNames(r2b.trace)));
  check('委派：拦下后仍正常结束', r2b.finished === true);

  // 同一专家不重复委派。
  let i2c = 0;
  stubDecisions = () => {
    i2c += 1;
    return { nextTool: 'delegate', reasoning: '再让案例研究员看看。', args: { specialist: 'case_researcher' } };
  };
  const r2c = await runAgentLoop(makeState(WEAK), modelConfig());
  check('委派：同一专家只委派一次', toolNames(r2c.trace).filter((n) => n === 'delegate').length === 1, JSON.stringify(toolNames(r2c.trace)));

  // ---- Item 6：结构化追踪 ----
  const noConfig = await recordAgentRun({
    user_id: null, route: 'agent-loop', rounds: 6, tool_calls: ['write_plan'], latency_ms: 100, tokens: 0, critic_passed: true, planner_used: 'deterministic', finished: true,
  });
  check('追踪：Supabase 未配置时静默跳过不报错', noConfig.recorded === false && noConfig.reason === 'supabase-not-configured', JSON.stringify(noConfig));
} finally {
  globalThis.fetch = realFetch;
}

console.log(failures === 0 ? 'B3 SMOKE OK' : `B3 SMOKE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
