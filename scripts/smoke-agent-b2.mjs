// 消费有解 · Batch 2 新功能冒烟：Item 3 投诉材料核对 + Item 7 事实核对
// 用法：node scripts/smoke-agent-b2.mjs
// 不用 Supabase / 真实 LLM：Supabase 未配置时社区检索返回 []；规划器走
// 确定性回落（confirmFacts 开启时才会走到 confirm_facts 那一步）。
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;
delete process.env.LLM_MODEL;

const { default: app } = await import('../server/app.js');
const { default: agentRouter } = await import('../server/routes/agent.js');
const { checkComplaintMaterial, applyCriticFixes } = await import('../server/lib/agent/critic.js');

const stack = app.router.stack;
app.use('/api/agent', agentRouter);
const agentLayer = stack.pop();
stack.splice(stack.length - 1, 0, agentLayer);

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

const GYM = '楼下健身房让我办了卡，充了3000块，现在不给退';

try {
  // ---- Item 3：critic 单元核对 ----
  const goodCtx = { extracted: { amounts: ['3000元'], dates: ['2026年1月'], merchantClaims: ['现在不给退'] } };
  const goodLaws = [{ lawShort: '消法', articleNo: '第二十六条' }];
  const goodFields = {
    time: '2026年1月',
    amount: '3000元',
    facts: ['涉及金额：3000元', '商家说法：“现在不给退”'],
    laws: ['《消法》第二十六条'],
    evidence: ['合同'],
  };
  const good = checkComplaintMaterial({ ctx: goodCtx, laws: goodLaws, complaintMaterial: { fields: goodFields } });
  check('critic：对得上的材料核对通过', good.passed === true && good.issues.length === 0, JSON.stringify(good));

  const badFields = {
    ...goodFields,
    amount: '5000元',
    time: '2025年12月',
    laws: ['《消法》第二十六条', '《消法》第九十九条'],
    facts: ['涉及金额：5000元', '商家说法：“现在不给退”'],
  };
  const bad = checkComplaintMaterial({ ctx: goodCtx, laws: goodLaws, complaintMaterial: { fields: badFields } });
  check('critic：金额/日期/法条对不上都报出来', bad.passed === false && bad.issues.length >= 3, JSON.stringify(bad.issues));
  const fixed = applyCriticFixes(badFields, bad.issues, goodCtx);
  check('critic：修正后金额回到已确认值', fixed.amount === '3000元', JSON.stringify(fixed.amount));
  check('critic：修正后日期回到已确认值', fixed.time === '2026年1月', JSON.stringify(fixed.time));
  check('critic：修正后删掉未核对的法条', JSON.stringify(fixed.laws) === JSON.stringify(['《消法》第二十六条']), JSON.stringify(fixed.laws));
  check('critic：修正后删掉含错金额的事实行', !fixed.facts.some((f) => f.includes('5000元')), JSON.stringify(fixed.facts));
  const recheck = checkComplaintMaterial({ ctx: goodCtx, laws: goodLaws, complaintMaterial: { fields: fixed } });
  check('critic：修正后重新核对通过', recheck.passed === true, JSON.stringify(recheck));

  // ---- Item 3：走 /api/agent，响应里带 critic 且 trace 里有 critic_check ----
  const full = await postAgent({ question: GYM });
  check('接口：完整问题返回 200', full.status === 200, `status=${full.status}`);
  check('接口：critic 通过（规则生成的材料本来就对得上）', full.json.critic?.passed === true, JSON.stringify(full.json.critic));
  check('接口：trace 里有 critic_check（在 finish 之前）', toolNames(full.json.trace).includes('critic_check') && toolNames(full.json.trace).indexOf('critic_check') < toolNames(full.json.trace).indexOf('finish'), JSON.stringify(toolNames(full.json.trace)));

  // ---- Item 7：事实核对 ----
  // confirmFacts 开启 + 事实够 → 暂停，返回 needsFactConfirm + 事实清单。
  const confirm = await postAgent({ question: GYM, confirmFacts: true });
  check('核对：开启后返回 200', confirm.status === 200, `status=${confirm.status}`);
  check('核对：needsFactConfirm=true', confirm.json.needsFactConfirm === true, JSON.stringify(confirm.json.needsFactConfirm));
  check('核对：factsToConfirm 非空且带标签', Array.isArray(confirm.json.factsToConfirm) && confirm.json.factsToConfirm.length > 0 && confirm.json.factsToConfirm.every((f) => ['确定事实', '用户陈述', 'AI推断'].includes(f.label)), JSON.stringify(confirm.json.factsToConfirm));
  check('核对：事实里有 3000元', JSON.stringify(confirm.json.factsToConfirm).includes('3000元'), JSON.stringify(confirm.json.factsToConfirm));
  check('核对：trace 里有 confirm_facts', toolNames(confirm.json.trace).includes('confirm_facts'), JSON.stringify(toolNames(confirm.json.trace)));
  check('核对：trace 里没有 generate_complaint_material（暂停在备材料之前）', !toolNames(confirm.json.trace).includes('generate_complaint_material'), JSON.stringify(toolNames(confirm.json.trace)));

  // 用户确认（改金额 3000→5000）后继续 → 出完整诊断，金额按改过的来。
  const editedFacts = (confirm.json.factsToConfirm || []).map((f) =>
    f.text.includes('3000元') ? { ...f, text: f.text.replace('3000元', '5000元') } : f,
  );
  const continued = await postAgent({
    question: GYM,
    history: [{ role: 'user', content: GYM }],
    confirmedFacts: editedFacts,
  });
  check('核对后继续：返回 200', continued.status === 200, `status=${continued.status}`);
  check('核对后继续：出完整诊断（不再暂停）', continued.json.needsFactConfirm !== true && continued.json.needsMoreInfo !== true);
  check('核对后继续：金额按改过的 5000元 来', continued.json.extracted?.amounts?.[0] === '5000元', JSON.stringify(continued.json.extracted?.amounts));
  check('核对后继续：plan.facts 里是改过的 5000元', JSON.stringify(continued.json.plan?.facts).includes('5000元'), JSON.stringify(continued.json.plan?.facts));
  check('核对后继续：投诉材料金额也是 5000元', continued.json.plan?.complaintMaterial?.fields?.amount === '5000元', JSON.stringify(continued.json.plan?.complaintMaterial?.fields?.amount));
  check('核对后继续：trace 里不再有 confirm_facts', !toolNames(continued.json.trace).includes('confirm_facts'), JSON.stringify(toolNames(continued.json.trace)));

  // 默认不开核对：不带 confirmFacts 时走老路，不暂停核对。
  const noConfirm = await postAgent({ question: GYM });
  check('默认不开核对：不暂停核对', noConfirm.json.needsFactConfirm !== true && !toolNames(noConfirm.json.trace).includes('confirm_facts'));

  // 事实不够时即使开启也不核对（薄问题先追问）。
  const thinConfirm = await postAgent({ question: '你好', confirmFacts: true });
  check('事实不够时不核对：薄问题仍先追问', thinConfirm.json.needsMoreInfo === true && thinConfirm.json.needsFactConfirm !== true, JSON.stringify(toolNames(thinConfirm.json.trace)));
} finally {
  await new Promise((resolve) => server.close(resolve));
  const idx = app.router.stack.findIndex((l) => String(l.regexp).includes('api\\/agent'));
  if (idx !== -1) app.router.stack.splice(idx, 1);
}

console.log(failures === 0 ? 'B2 SMOKE OK' : `B2 SMOKE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
