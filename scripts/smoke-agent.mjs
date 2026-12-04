// 消费有解 · /api/agent 本地冒烟脚本（第 8 项：agent 编排层）
// 用法：node scripts/smoke-agent.mjs
// 不用 Supabase / LLM 环境变量也能跑：先清掉相关变量再 import app，
// 此时门禁走开发回落（放行），规划器走确定性回落，communityMatches 为 []；
// AI 免费（收费代码已全部移除）：响应里没有 usage/次数字段，不扣费。
// agent 路由只在脚本里临时挂载（app.use），测完即从路由栈里删掉；不改 server/app.js。
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;
delete process.env.LLM_MODEL;

const { default: app } = await import('../server/app.js');
const { default: agentRouter } = await import('../server/routes/agent.js');

// 临时挂载：app.js 结尾已有 404 兜底中间件，直接 app.use 会排在它后面、
// 永远到不了；所以把挂载层插到 404 层之前，测完按 regexp 从路由栈里删掉。
const stack = app.router.stack;
app.use('/api/agent', agentRouter);
const agentLayer = stack.pop();
stack.splice(stack.length - 1, 0, agentLayer); // 插到最后一层（404 兜底）之前

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

async function postAgent(body, headers = {}) {
  const res = await fetch(`${base}/api/agent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

function toolNames(trace) {
  return (trace || []).map((t) => t.tool);
}

try {
  // 1. 无 token + 薄问题 → thin-info 路由直接追问（Batch A：不再走循环问 ask_user），
  //    needsMoreInfo + 3 条追问，trace 只有路由这一步（0 轮规划器调用），不扣次数
  const thin = await postAgent({ question: '你好' });
  check('无 token 薄问题返回 200', thin.status === 200, `status=${thin.status}`);
  check('薄问题 agentMode=true', thin.json.agentMode === true);
  check('薄问题 route=thin-info（直接追问，不走循环）', thin.json.route === 'thin-info', JSON.stringify(thin.json.route));
  check('薄问题 needsMoreInfo=true', thin.json.needsMoreInfo === true);
  check('薄问题 trace 只有路由一步（不是 ask_user）', JSON.stringify(toolNames(thin.json.trace)) === JSON.stringify(['route']), JSON.stringify(toolNames(thin.json.trace)));
  check('薄问题 questions 有 2-3 条', Array.isArray(thin.json.questions) && thin.json.questions.length >= 2 && thin.json.questions.length <= 3, JSON.stringify(thin.json.questions));
  check('薄问题无 usage 字段（收费已移除）', thin.json.usage === undefined, JSON.stringify(thin.json.usage));

  // 2. 无 token + 完整问题 → trace 依次有三检索 + 完整诊断，不扣次数
  const full = await postAgent({ question: '楼下健身房让我办了卡，充了3000块，现在不给退' });
  check('无 token 完整问题返回 200', full.status === 200, `status=${full.status}`);
  check('完整问题 agentMode=true', full.json.agentMode === true);
  check('完整问题 needsMoreInfo 不为 true', full.json.needsMoreInfo !== true);
  const fullTools = toolNames(full.json.trace);
  const iCases = fullTools.indexOf('search_official_cases');
  const iLaws = fullTools.indexOf('search_laws');
  const iPosts = fullTools.indexOf('search_community_posts');
  const iMaterial = fullTools.indexOf('generate_complaint_material');
  const iFinish = fullTools.indexOf('finish');
  check('完整问题 trace 依次有 案例→法条→社区→材料→finish', iCases !== -1 && iCases < iLaws && iLaws < iPosts && iPosts < iMaterial && iMaterial < iFinish, JSON.stringify(fullTools));
  check('完整问题 trace 首步是列清单 write_plan', fullTools[0] === 'write_plan', JSON.stringify(fullTools));
  check('完整问题 agentPlan 有 6 步且全部打勾', Array.isArray(full.json.agentPlan?.items) && full.json.agentPlan.items.length === 6 && full.json.agentPlan.items.every((i) => i.done === true), JSON.stringify(full.json.agentPlan));
  check('完整问题 route=agent-loop', full.json.route === 'agent-loop', JSON.stringify(full.json.route));
  check('完整问题 trace 每步都有 thought', (full.json.trace || []).every((t) => typeof t.thought === 'string' && t.thought.length > 0));
  check('完整问题 trace observation ≤200 字', (full.json.trace || []).every((t) => String(t.observation || '').length <= 200));
  check('完整问题有相似案例', Array.isArray(full.json.similarCases) && full.json.similarCases.length > 0, `cases=${full.json.similarCases?.length}`);
  check('完整问题有法条', Array.isArray(full.json.laws) && full.json.laws.length > 0, `laws=${full.json.laws?.length}`);
  check('完整问题 plan.complaintMaterial.fields 齐全', Boolean(full.json.plan?.complaintMaterial?.fields?.amount), JSON.stringify(full.json.plan?.complaintMaterial?.fields));
  check('完整问题 communityMatches=[]（未配置 Supabase）', Array.isArray(full.json.communityMatches) && full.json.communityMatches.length === 0);
  check('完整问题无 usage 字段（收费已移除）', full.json.usage === undefined, JSON.stringify(full.json.usage));
  check('完整问题 extracted 金额含 3000元', (full.json.extracted?.amounts || []).includes('3000元'), JSON.stringify(full.json.extracted?.amounts));
  check('完整问题 planner 走确定性回落（LLM 未配置）', full.json.agent?.plannerUsed === 'deterministic', JSON.stringify(full.json.agent));

  // 3. 多轮第二轮：history 里用户说过的话参与抽取，接着问能出完整诊断
  const multi = await postAgent({
    question: '健身房不给退怎么办',
    history: [
      { role: 'user', content: '我在健身房充了3000块' },
      { role: 'assistant', content: '请问是哪家店？' },
      { role: 'user', content: '2026年1月办的卡' },
    ],
  });
  check('多轮第二轮返回 200', multi.status === 200, `status=${multi.status}`);
  check('多轮第二轮出完整诊断（非 needsMoreInfo）', multi.json.needsMoreInfo !== true);
  check('多轮 history 金额被抽取', (multi.json.extracted?.amounts || []).includes('3000元'), JSON.stringify(multi.json.extracted?.amounts));
  check('多轮第二轮 trace 先列清单再查案例', toolNames(multi.json.trace)[0] === 'write_plan' && toolNames(multi.json.trace)[1] === 'search_official_cases', JSON.stringify(toolNames(multi.json.trace)));

  // 4. 拍照场景：商品瑕疵且金额已知 → trace 里有 request_photo，且 finish 时带 photoPrompt
  // （金额未知时确定性回落会先 ask_user 追问金额，见 planner.js 顺序。）
  const photo = await postAgent({ question: '刚买的手机花3000块，屏幕有竖线，商家不给换' });
  check('拍照场景返回 200', photo.status === 200, `status=${photo.status}`);
  check('拍照场景 trace 里有 request_photo', toolNames(photo.json.trace).includes('request_photo'), JSON.stringify(toolNames(photo.json.trace)));
  check('拍照场景 finish 带 photoPrompt', typeof photo.json.photoPrompt === 'string' && photo.json.photoPrompt.length > 0);

  // 5. 空问题 → 400
  const empty = await postAgent({ question: '' });
  check('空问题返回 400', empty.status === 400, `status=${empty.status}`);

  // 6. 与 /api/analyze 同一问题：focus 与首案例一致（循环没改检索本身）
  const analyzeRes = await fetch(`${base}/api/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: '楼下健身房让我办了卡，充了3000块，现在不给退' }),
  });
  const analyzeJson = await analyzeRes.json();
  check('与 /api/analyze 首案例一致', full.json.similarCases?.[0]?.id === analyzeJson.similarCases?.[0]?.id, `agent=${full.json.similarCases?.[0]?.id} analyze=${analyzeJson.similarCases?.[0]?.id}`);
  // 7. 用户纠正：history 说 3000，本次纠正为 5000 → 以最新说的 5000 为准
  const correct = await postAgent({
    question: '不对，实际充了5000块',
    history: [{ role: 'user', content: '我在健身房充了3000块，现在不给退' }],
  });
  check('用户纠正返回 200', correct.status === 200, `status=${correct.status}`);
  check('用户纠正金额后以最新为准（amounts[0]=5000元）', correct.json.extracted?.amounts?.[0] === '5000元', JSON.stringify(correct.json.extracted?.amounts));
  check('用户纠正后仍出完整诊断', correct.json.needsMoreInfo !== true);

  // 8. 无相似案例：有金额但无任何可匹配内容 → 诚实说没找到，不编案例、不崩
  // （注：任何有实质纠纷描述的问题几乎总能匹配到案例；只有无意义文本才会走到这条分支。）
  const nomatch = await postAgent({ question: '呜呜呜呜花了9999元啊啊啊啊' });
  check('无相似案例返回 200', nomatch.status === 200, `status=${nomatch.status}`);
  check('无相似案例 similarCases 为空', Array.isArray(nomatch.json.similarCases) && nomatch.json.similarCases.length === 0, JSON.stringify(nomatch.json.similarCases));
  check('无相似案例 summary 如实说明未找到', typeof nomatch.json.summary === 'string' && nomatch.json.summary.includes('未在资料库中找到'), nomatch.json.summary);
  check('无相似案例 summary 不再让人补充已给过的金额', typeof nomatch.json.summary === 'string' && !nomatch.json.summary.includes('请补充购买渠道、金额'), nomatch.json.summary);
  check('无相似案例仍给通用应对步骤', Array.isArray(nomatch.json.solutions) && nomatch.json.solutions.length > 0);
} finally {
  await new Promise((resolve) => server.close(resolve));
  // 测完即删：把临时挂载的 agent 路由层从路由栈里删掉。
  const idx = app.router.stack.findIndex((l) => String(l.regexp).includes('api\\/agent'));
  if (idx !== -1) app.router.stack.splice(idx, 1);
}

console.log(failures === 0 ? 'SMOKE OK' : `SMOKE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
