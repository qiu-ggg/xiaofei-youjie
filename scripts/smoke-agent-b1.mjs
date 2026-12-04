// 消费有解 · Batch 1 新功能冒烟：Item 1 待办清单 + Item 8 并行调用 + Item 4 路由
// 用法：node scripts/smoke-agent-b1.mjs
// 不用 Supabase / 真实 LLM：Supabase 未配置时社区检索返回 []；规划器调用
// 用 fetch 桩模拟，覆盖三类 LLM 行为：并行决定、非法并行、单工具决定。
// Batch A 之后确定性规划器是默认：Item 8 的 LLM 决定只在 llm-first 下才被
// 咨询，所以并行两组临时设 LLM_PLANNER=llm-first（测完恢复默认）；
// Item 1 与路由段不依赖 LLM，不受影响。
process.env.LLM_API_KEY = 'dummy-key';
process.env.LLM_BASE_URL = 'https://dummy.example/v1';
process.env.LLM_MODEL = 'dummy-model';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;

const { buildQueryContext } = await import('../server/lib/retrieval.js');
const { createAgentState, modelConfig, runAgentLoop } = await import('../server/lib/agent/planner.js');
const { routeQuestion } = await import('../server/lib/agent/router.js');

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

// ---- fetch 桩：只拦截规划器的 /chat/completions 调用 ----
let stubDecisions = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (typeof url === 'string' && url.includes('/chat/completions') && stubDecisions) {
    const decision = stubDecisions();
    return {
      ok: true,
      json: async () => ({
        usage: { total_tokens: 42 },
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

try {
  // ---- Item 1：待办清单 ----
  stubDecisions = null; // 确定性回落
  const r1 = await runAgentLoop(makeState(GYM), { configured: false, model: null });
  check('清单：trace 首步 write_plan', toolNames(r1.trace)[0] === 'write_plan', JSON.stringify(toolNames(r1.trace)));
  check('清单：loop 返回 plan 有 6 项', Array.isArray(r1.plan?.items) && r1.plan.items.length === 6, JSON.stringify(r1.plan));
  check('清单：结束时全部打勾', (r1.plan?.items || []).every((i) => i.done === true), JSON.stringify(r1.plan?.items));
  check('清单：plan 里有“检索官方案例”', (r1.plan?.items || []).some((i) => i.label === '检索官方案例'));

  // ---- Item 8：并行调用（Batch A 之后 LLM 规划器默认不再优先咨询：
  // 确定性优先时 GYM 证据够强、从不升级到 LLM，并行决定测不到；下面两组
  // 用 LLM_PLANNER=llm-first 恢复旧行为，专门测 LLM 规划器的并行决定与校验，
  // 测完恢复默认。）
  process.env.LLM_PLANNER = 'llm-first';
  // LLM 第 1 步列清单，第 2 步并行查案例+社区，第 3 步并行查法条（已查过案例则跳过重复），随后收尾。
  let i8 = 0;
  stubDecisions = () => {
    i8 += 1;
    if (i8 === 1) return { nextTool: 'write_plan', reasoning: '先列清单。' };
    if (i8 === 2) {
      return {
        tool_calls: [
          { tool: 'search_official_cases', args: {} },
          { tool: 'search_community_posts', args: {} },
        ],
        reasoning: '案例和社区帖子可以一起查。',
      };
    }
    if (i8 === 3) return { nextTool: 'search_laws', reasoning: '再查法条。' };
    if (i8 === 4) return { nextTool: 'generate_complaint_material', reasoning: '备材料。' };
    return { nextTool: 'finish', reasoning: '够了。' };
  };
  const r8 = await runAgentLoop(makeState(GYM), modelConfig());
  const names8 = toolNames(r8.trace);
  check('并行：案例与社区在同一轮并行执行', names8.includes('search_official_cases') && names8.includes('search_community_posts'), JSON.stringify(names8));
  check('并行：trace 无重复工具', names8.filter((n, i) => names8.indexOf(n) !== i && n !== 'finish').length === 0, JSON.stringify(names8));
  check('并行：plannerUsed=llm', r8.plannerUsed === 'llm', r8.plannerUsed);
  check('并行：llmTokens 累计 > 0（usage 已统计）', (r8.state.llmTokens || 0) > 0, String(r8.state.llmTokens));

  // 非法并行：把 generate_complaint_material 放进并行批 → 整批作废，走确定性回落。
  let i8b = 0;
  stubDecisions = () => {
    i8b += 1;
    if (i8b === 1) return { nextTool: 'write_plan', reasoning: '先列清单。' };
    return {
      tool_calls: [
        { tool: 'search_official_cases', args: {} },
        { tool: 'generate_complaint_material', args: {} },
      ],
      reasoning: '一起查。',
    };
  };
  const r8b = await runAgentLoop(makeState(GYM), modelConfig());
  const names8b = toolNames(r8b.trace);
  check('非法并行被拦截：整批作废后走确定性顺序', JSON.stringify(names8b) === JSON.stringify(['write_plan', 'search_official_cases', 'search_laws', 'search_community_posts', 'generate_complaint_material', 'finish']), JSON.stringify(names8b));
  check('非法并行后仍正常结束', r8b.finished === true, JSON.stringify(names8b));
  delete process.env.LLM_PLANNER; // 恢复默认（deterministic-first），路由段不再依赖 LLM

  // ---- Item 4：路由 ----
  const simpleCtx = buildQueryContext('健身房退费能找消协吗', '');
  const simpleRoute = routeQuestion(simpleCtx);
  check('路由：简单事实问题走 quick-rag', simpleRoute.route === 'quick-rag', JSON.stringify(simpleRoute));
  const returnCtx = buildQueryContext('网购七天无理由退货怎么算', '');
  const returnRoute = routeQuestion(returnCtx);
  check('路由：短问题分数稍低但焦点法条都对上也走 quick-rag', returnRoute.route === 'quick-rag', JSON.stringify(returnRoute));
  const gymCtx = buildQueryContext(GYM, '');
  const gymRoute = routeQuestion(gymCtx);
  check('路由：有金额的纠纷走 agent-loop', gymRoute.route === 'agent-loop', JSON.stringify(gymRoute));
  const thinCtx = buildQueryContext('你好', '');
  const thinRoute = routeQuestion(thinCtx);
  check('路由：太薄的问题走 thin-info（直接追问）', thinRoute.route === 'thin-info' && thinRoute.reason.includes('直接追问'), JSON.stringify(thinRoute));
  const vagueCtx = buildQueryContext('我买的东西坏了怎么办', '');
  const vagueRoute = routeQuestion(vagueCtx);
  check('路由：无硬事实且前 3 名无实质证据时走 thin-info', vagueRoute.route === 'thin-info' && vagueRoute.reason.includes('直接追问'), JSON.stringify(vagueRoute));
} finally {
  globalThis.fetch = realFetch;
}

console.log(failures === 0 ? 'B1 SMOKE OK' : `B1 SMOKE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
