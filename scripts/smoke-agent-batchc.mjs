// 消费有解 · Batch C 直接证明：Item 4 LLM 追问 + Item 5 引用 chips 数据
// 用法：node scripts/smoke-agent-batchc.mjs <baseline|good|garbage-text|garbage-invented>
// 不用 Supabase / 真实 LLM：起一个本地桩 LLM（每调用固定延迟 400ms，
// 用来证明追问调用与 rewrite 并行、主答案延迟不增加），再起本地服务，
// 用笔记本绿线真题调一次完整 /api/agent 诊断。
//   baseline        只量延迟（改动前跑，followUps 字段尚不存在也通过）
//   good            桩返回 3 条 grounded 追问 → 响应须原样带出，source=llm
//   garbage-text    桩返回非 JSON 散文 → 须整体回落确定性 chips，source=deterministic
//   garbage-invented 桩返回能解析、但含编造 CASE-999/金额/日期的 JSON →
//                   须滤掉编造项、用确定性 chips 补满 3 条，不渲染任何编造内容
import http from 'node:http';

const MODE = process.argv[2] || 'good';
if (!['baseline', 'good', 'garbage-text', 'garbage-invented'].includes(MODE)) {
  console.error(`未知模式 ${MODE}`);
  process.exit(2);
}

const STUB_DELAY_MS = 400;
const LAPTOP_Q =
  '今年 7 月买的笔记本，10 月屏幕右侧出现一条绿色竖线。外观没有磕碰也没有进液，送售后检测说是「人为挤压」不给保修，换屏要 4200 元。我该怎么处理？';

// ---- 桩 LLM：按 system 提示词里的标记分流 ----
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let parsed = {};
    try { parsed = JSON.parse(body || '{}'); } catch { parsed = {}; }
    const system = parsed?.messages?.[0]?.content || '';
    let content;
    if (system.includes('生成追问')) {
      if (MODE === 'garbage-text') {
        content = '这是一段散文不是 JSON，还顺带编了一个 CASE-999 案例，说能赔 5000 元，2026年1月1日就能拿到。';
      } else if (MODE === 'garbage-invented') {
        content = JSON.stringify([
          '这个 CASE-999 的案例能赔多少钱',
          '2026年1月1日之前能拿到 5000 元赔偿吗',
          '售后说人为损坏，我该怎么反驳',
        ]);
      } else {
        content = JSON.stringify([
          '售后说人为损坏，我该怎么反驳',
          '需要准备哪些证据',
          '保修期内换屏要自己掏钱吗',
        ]);
      }
    } else if (system.includes('只改写给定的「摘要」')) {
      // 改写护栏：摘要/话术里不能出现 extracted 之外的金额/日期，故不用数字。
      content = JSON.stringify({
        summary:
          '你的情况属于售后保修纠纷。售后说是人为损坏，但外观没有磕碰也没有进液，责任归属要看检测依据。比较接近的案例最后按保修处理了，具体差异见下方案例。AI 生成的法律信息，仅供参考，不构成法律建议。',
        scripts: [
          { scene: '和售后协商', text: '你好，我的笔记本屏幕出现竖线，外观没有磕碰也没有进液，请出示认定人为损坏的检测依据。' },
          { scene: '向平台投诉', text: '你好，我要投诉售后把保修期内的屏幕问题认定为人为损坏，请协助核查检测依据。' },
          { scene: '向12315投诉', text: '你好，我要投诉商家拒绝履行保修义务，相关证据我都留着，请协助处理。' },
        ],
      });
    } else if (system.includes('诊断规划器')) {
      content = JSON.stringify({ nextTool: 'finish', reasoning: '够了。' });
    } else {
      content = JSON.stringify({ nextTool: 'finish', reasoning: '够了。' });
    }
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    }, STUB_DELAY_MS);
  });
});
await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
const stubPort = stub.address().port;

process.env.LLM_API_KEY = 'dummy-key';
process.env.LLM_BASE_URL = `http://127.0.0.1:${stubPort}/v1`;
process.env.LLM_MODEL = 'dummy-model';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;

const { default: app } = await import('../server/app.js');
const { default: agentRouter } = await import('../server/routes/agent.js');
const stack = app.router.stack;
app.use('/api/agent', agentRouter);
const agentLayer = stack.pop();
stack.splice(stack.length - 1, 0, agentLayer);
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

const latencies = [];
let lastJson = null;
try {
  for (let rep = 0; rep < 3; rep += 1) {
    const started = Date.now();
    const res = await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: LAPTOP_Q }),
    });
    const json = await res.json();
    const wall = Date.now() - started;
    latencies.push(wall);
    lastJson = json;
    console.log(`rep${rep + 1}: status=${res.status} wall=${wall}ms elapsedMs=${json.elapsedMs} route=${json.route} summaryModelGenerated=${json.model?.generated}`);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => stub.close(resolve));
  const idx = app.router.stack.findIndex((l) => String(l.regexp).includes('api\\/agent'));
  if (idx !== -1) app.router.stack.splice(idx, 1);
}

const sorted = [...latencies].sort((a, b) => a - b);
const median = sorted[1];
console.log(`\n延迟：3 次 ${latencies.join(' / ')} ms，中位数 ${median}ms（桩 LLM 每调用固定延迟 ${STUB_DELAY_MS}ms；改动前只有 rewrite 一次调用，改动后并行两次调用，中位数不增长即证明零新增延迟）`);

const json = lastJson;
console.log(`\n响应：followUps=${JSON.stringify(json.followUps)} followUpSource=${json.followUpSource} followUpFallbackReason=${json.followUpFallbackReason ?? ''}`);
console.log(`引用数据：similarCases=${JSON.stringify((json.similarCases || []).map((c) => c.id))} laws=${JSON.stringify((json.laws || []).map((l) => `《${l.lawShort}》${l.articleNo}`))}`);

if (MODE === 'baseline') {
  check('基线：诊断成功返回摘要', typeof json.summary === 'string' && json.summary.length > 0);
  console.log(`BASELINE LATENCY MEDIAN: ${median}ms`);
  process.exit(0);
}

// ---- 各模式共用断言 ----
check('诊断成功返回摘要', typeof json.summary === 'string' && json.summary.length > 0);
check('followUps 恰好 3 条', Array.isArray(json.followUps) && json.followUps.length === 3, JSON.stringify(json.followUps));
for (const f of json.followUps || []) {
  check(`追问 ≤30 字：${f.question}`, [...(f.question || '')].length <= 30, `${[...(f.question || '')].length} 字`);
  check(`追问无编造案例编号：${f.question}`, !/CASE-\d+/.test(f.question) || (json.similarCases || []).some((c) => f.question.includes(c.id)));
  check(`追问无编造金额：${f.question}`, !/\d+\s*(元|万|块|¥)/.test(f.question));
  check(`追问无编造日期：${f.question}`, !/\d{4}年|\d{1,2}月\d{1,2}日/.test(f.question));
  check(`追问无 markdown：${f.question}`, !/[*#`>]/.test(f.question));
  check(`追问带 why：${f.question}`, typeof f.why === 'string' && f.why.length > 0);
}
check('追问不重复', new Set((json.followUps || []).map((f) => f.question)).size === (json.followUps || []).length);
// ---- 引用 chips 数据：前端 chips 直接取这两个数组，ID/法条须与响应完全一致 ----
check('引用数据：similarCases 非空', Array.isArray(json.similarCases) && json.similarCases.length > 0);
check('引用数据：laws 非空', Array.isArray(json.laws) && json.laws.length > 0);
check('引用数据：案例 ID 形如 CASE-数字', (json.similarCases || []).every((c) => /^CASE-\d+$/.test(c.id)));
check('引用数据：法条有简称+条号', (json.laws || []).every((l) => l.lawShort && l.articleNo));

if (MODE === 'good') {
  check('好桩：source=llm', json.followUpSource === 'llm', String(json.followUpSource));
  check('好桩：3 条均为 LLM 生成', JSON.stringify((json.followUps || []).map((f) => f.question)) === JSON.stringify(['售后说人为损坏，我该怎么反驳', '需要准备哪些证据', '保修期内换屏要自己掏钱吗']));
}
if (MODE === 'garbage-text') {
  check('垃圾文本桩：source=deterministic', json.followUpSource === 'deterministic', String(json.followUpSource));
  check('垃圾文本桩：记录了回落原因', typeof json.followUpFallbackReason === 'string' && json.followUpFallbackReason.length > 0, String(json.followUpFallbackReason));
  check('垃圾文本桩：回落 chips 含投诉函', (json.followUps || []).some((f) => f.question.includes('12315')));
}
if (MODE === 'garbage-invented') {
  check('编造桩：无 CASE-999', !(json.followUps || []).some((f) => f.question.includes('CASE-999')));
  check('编造桩：无 5000 元/2026年1月1日', !(json.followUps || []).some((f) => /5000|2026年1月1日/.test(f.question)));
  check('编造桩：合法项保留', (json.followUps || []).some((f) => f.question === '售后说人为损坏，我该怎么反驳'));
  check('编造桩：source=llm-partial', json.followUpSource === 'llm-partial', String(json.followUpSource));
}

console.log(failures === 0 ? `\nBATCH-C SMOKE ${MODE.toUpperCase()} OK (median ${median}ms)` : `\nBATCH-C SMOKE ${MODE.toUpperCase()} FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
