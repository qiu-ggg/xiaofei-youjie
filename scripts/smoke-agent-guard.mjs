// 消费有解 · agent 规划器护栏冒烟脚本（Job 2）
// 用法：node scripts/smoke-agent-guard.mjs
// 目的：LLM 规划器偶尔会跳步（没查案例就 finish/查法条/备材料）或重复调
// 已调过的工具，或在材料备好后还追问。本脚本把全局 fetch 桩掉，让
// “LLM”每次都返回坏决定，断言循环仍走出正确顺序、不重复、不空 trace。
// 不用 Supabase / 真实 LLM：Supabase 未配置时社区检索返回 []。
// Batch A 之后确定性规划器是默认、LLM 只在升级时被咨询；本脚本测的正是
// LLM 规划器的坏决定如何被护栏纠正，所以全程用 LLM_PLANNER=llm-first
// 恢复旧行为（只改测试，不改产品）。
process.env.LLM_PLANNER = 'llm-first';
process.env.LLM_API_KEY = 'dummy-key';
process.env.LLM_BASE_URL = 'https://dummy.example/v1';
process.env.LLM_MODEL = 'dummy-model';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;

const { buildQueryContext } = await import('../server/lib/retrieval.js');
const { createAgentState, modelConfig, runAgentLoop } = await import('../server/lib/agent/planner.js');

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

// ---- fetch 桩：只拦截规划器的 /chat/completions 调用 ----
// stubDecisions 为函数 (step) => { nextTool, reasoning }，每次规划都调它。
let stubDecisions = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (typeof url === 'string' && url.includes('/chat/completions') && stubDecisions) {
    const decision = stubDecisions();
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ ...decision, args: {} }) } }],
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
  // 1. LLM 第 1 步就说 finish → 必须先列清单再查案例，trace 不能只有 finish
  stubDecisions = () => ({ nextTool: 'finish', reasoning: '信息够了，直接出诊断。' });
  const r1 = await runAgentLoop(makeState(GYM), modelConfig());
  check('finish-first 被纠正：trace 首步是列清单', toolNames(r1.trace)[0] === 'write_plan', JSON.stringify(toolNames(r1.trace)));
  check('finish-first 被纠正：清单后先查案例', toolNames(r1.trace)[1] === 'search_official_cases', JSON.stringify(toolNames(r1.trace)));
  check('finish-first 仍能正常结束', r1.finished === true && r1.paused === false);

  // 2. LLM 第 1 步说查法条 → 必须先列清单再查案例
  let step2 = 0;
  stubDecisions = () => {
    step2 += 1;
    return step2 === 1
      ? { nextTool: 'search_laws', reasoning: '先看法条。' }
      : { nextTool: 'finish', reasoning: '够了。' };
  };
  const r2 = await runAgentLoop(makeState(GYM), modelConfig());
  check('laws-first 被纠正：trace 首步是列清单', toolNames(r2.trace)[0] === 'write_plan', JSON.stringify(toolNames(r2.trace)));
  check('laws-first 被纠正：清单后先查案例', toolNames(r2.trace)[1] === 'search_official_cases', JSON.stringify(toolNames(r2.trace)));

  // 3. LLM 每次都说查案例 → 绝不重复调，确定性回落接管后续步骤
  stubDecisions = () => ({ nextTool: 'search_official_cases', reasoning: '再查一次案例。' });
  const r3 = await runAgentLoop(makeState(GYM), modelConfig());
  const names3 = toolNames(r3.trace);
  const dupes = names3.filter((n, i) => names3.indexOf(n) !== i && n !== 'finish');
  check('重复查案例被拦截：trace 无重复工具', dupes.length === 0, JSON.stringify(names3));
  check('重复查案例后仍走完 清单→案例→法条→社区→材料→finish', JSON.stringify(names3) === JSON.stringify(['write_plan', 'search_official_cases', 'search_laws', 'search_community_posts', 'generate_complaint_material', 'finish']), JSON.stringify(names3));

  // 4. LLM 在材料备好后还说追问 → 直接 finish，不暂停
  const seq4 = ['search_official_cases', 'search_laws', 'search_community_posts', 'generate_complaint_material', 'ask_user'];
  let i4 = 0;
  stubDecisions = () => ({ nextTool: seq4[Math.min(i4++, seq4.length - 1)], reasoning: '下一步。' });
  const r4 = await runAgentLoop(makeState(GYM), modelConfig());
  check('材料备好后追问被纠正：循环正常结束不暂停', r4.finished === true && r4.paused === false, JSON.stringify(toolNames(r4.trace)));
  check('材料备好后追问被纠正：trace 以 finish 收尾', toolNames(r4.trace).at(-1) === 'finish', JSON.stringify(toolNames(r4.trace)));

  // 5. 对照：LLM 给出理想顺序时，护栏不干预，plannerUsed=llm
  const seq5 = ['write_plan', 'search_official_cases', 'search_laws', 'search_community_posts', 'generate_complaint_material', 'finish'];
  let i5 = 0;
  stubDecisions = () => ({ nextTool: seq5[Math.min(i5++, seq5.length - 1)], reasoning: '按顺序来。' });
  const r5 = await runAgentLoop(makeState(GYM), modelConfig());
  check('理想顺序不受护栏干扰', JSON.stringify(toolNames(r5.trace)) === JSON.stringify(seq5), JSON.stringify(toolNames(r5.trace)));
  check('理想顺序 plannerUsed=llm', r5.plannerUsed === 'llm', r5.plannerUsed);
} finally {
  globalThis.fetch = realFetch;
}

console.log(failures === 0 ? 'GUARD SMOKE OK' : `GUARD SMOKE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
