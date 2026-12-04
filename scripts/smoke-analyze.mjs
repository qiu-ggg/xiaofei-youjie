// 消费有解 · /api/analyze 本地冒烟脚本
// 用法：node scripts/smoke-analyze.mjs
// 不用 Supabase 环境变量也能跑：先清掉 SUPABASE_URL / SUPABASE_ANON_KEY 再 import app，
// 此时门禁走开发回落（放行），communityMatches 为 []；
// AI 免费（收费代码已全部移除）：响应里没有 usage/次数字段，不扣费。
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;
delete process.env.LLM_MODEL;

const { default: app } = await import('../server/app.js');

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

async function postAnalyze(body, headers = {}) {
  const res = await fetch(`${base}/api/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

try {
  // 1. 无 token + 信息太薄 → needsMoreInfo，不扣次数，communityMatches 为 []
  const thin = await postAnalyze({ question: '你好' });
  check('无 token 薄问题返回 200', thin.status === 200, `status=${thin.status}`);
  check('薄问题 needsMoreInfo=true', thin.json.needsMoreInfo === true);
  check('薄问题无 usage 字段（收费已移除）', thin.json.usage === undefined, JSON.stringify(thin.json.usage));
  check('薄问题 communityMatches=[]', Array.isArray(thin.json.communityMatches) && thin.json.communityMatches.length === 0);

  // 2. 无 token + 完整问题 → 完整诊断（开发回落放行），不扣次数
  const full = await postAnalyze({ question: '楼下健身房让我办了卡，充了3000块，现在不给退' });
  check('无 token 完整问题返回 200', full.status === 200, `status=${full.status}`);
  check('完整问题 needsMoreInfo 不为 true', full.json.needsMoreInfo !== true);
  check('完整问题有相似案例', Array.isArray(full.json.similarCases) && full.json.similarCases.length > 0, `cases=${full.json.similarCases?.length}`);
  check('完整问题无 usage 字段（收费已移除）', full.json.usage === undefined, JSON.stringify(full.json.usage));
  check('完整问题 communityMatches=[]', Array.isArray(full.json.communityMatches) && full.json.communityMatches.length === 0);
  check('完整问题 extracted 金额含 3000元', (full.json.extracted?.amounts || []).includes('3000元'), JSON.stringify(full.json.extracted?.amounts));

  // 3. 多轮：history 里用户说过的话参与抽取（金额来自 history）
  const multi = await postAnalyze({
    question: '健身房不给退怎么办',
    history: [
      { role: 'user', content: '我在健身房充了3000块' },
      { role: 'assistant', content: '请问是哪家店？' },
      { role: 'user', content: '2026年1月办的卡' },
    ],
  });
  check('多轮返回 200', multi.status === 200, `status=${multi.status}`);
  check('多轮 history 金额被抽取', (multi.json.extracted?.amounts || []).includes('3000元'), JSON.stringify(multi.json.extracted?.amounts));
  check('多轮 history 日期被抽取', (multi.json.extracted?.dates || []).length > 0, JSON.stringify(multi.json.extracted?.dates));
  check('多轮响应 question 仍为本次问题', multi.json.question === '健身房不给退怎么办');

  // 4. 金额以后出现的那条为准：history 说 1000，本次说 5000 → 展示 5000
  const later = await postAnalyze({
    question: '后来又充了5000块，健身房还是不给退',
    history: [{ role: 'user', content: '我先充了1000块' }],
  });
  check('后出现的金额为准（amounts[0]=5000元）', later.json.extracted?.amounts?.[0] === '5000元', JSON.stringify(later.json.extracted?.amounts));

  // 5. 空问题 → 400（门禁之前先校验问题，与原来一致）
  const empty = await postAnalyze({ question: '' });
  check('空问题返回 400', empty.status === 400, `status=${empty.status}`);

  // 6. history 为空时与原来一致：同一问题两次结果的 focus / 案例一致
  const a = await postAnalyze({ question: '楼下健身房让我办了卡，充了3000块，现在不给退' });
  const b = await postAnalyze({ question: '楼下健身房让我办了卡，充了3000块，现在不给退', history: [] });
  check('history 为空与不传 history 结果一致', a.json.focus === b.json.focus && JSON.stringify(a.json.similarCases?.map((c) => c.id)) === JSON.stringify(b.json.similarCases?.map((c) => c.id)));
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log(failures === 0 ? 'SMOKE OK' : `SMOKE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
