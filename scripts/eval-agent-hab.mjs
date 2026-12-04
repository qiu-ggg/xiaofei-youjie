#!/usr/bin/env node
/**
 * 消费有解 · agent HAB 评测（2026-11-25）
 *
 * 用法（在 improved-source/ 下，一条命令）：
 *   node scripts/eval-agent-hab.mjs
 *
 * 测的是线上真实代码：起一个本地服务，把 40 道 RAG 测试题
 * （kb/eval/rag-test-set.jsonl，每题由一条真实案例改写）逐条 POST 到
 * /api/agent，按 HAB 三维打分：
 *   Helpfulness（有用）  0.5 有相似案例 + 0.5 有应对步骤且 plan 齐全
 *   Accuracy（准确）     期望案例是否在前 3 名（Recall@3）；
 *                        法条引用准确率 = 期望法条出现在返回法条里的比例
 *   Brevity（简洁）      摘要 ≤600 字得 1，≤1000 字得 0.5，否则 0
 *
 * 另记：路由分布（quick-rag / agent-loop）、平均轮数、平均耗时、
 * critic 通过率。LLM 未配置时走确定性回落（与 smoke 脚本同款环境）。
 *
 * 输出：stdout 汇总 + work/agent-hab-eval-20261125.md（完整报告，含逐题表）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;
delete process.env.LLM_MODEL;

const { default: app } = await import('../server/app.js');
const { default: agentRouter } = await import('../server/routes/agent.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const TEST_SET = path.join(ROOT, 'kb', 'eval', 'rag-test-set.jsonl');
const REPORT = path.join(ROOT, '..', 'work', 'agent-hab-eval-20261125.md');

// Golden baseline（Batch D）：--save-baseline <file> 写按题 JSON 快照；
// --diff <file> 对照基线列出所有变差的题，聚合子分任一下降即报警（exit 1）。
const argv = process.argv.slice(2);
const flagVal = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
};
const SAVE_BASELINE = flagVal('--save-baseline');
const DIFF_BASELINE = flagVal('--diff');

const questions = readFileSync(TEST_SET, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const stack = app.router.stack;
app.use('/api/agent', agentRouter);
const agentLayer = stack.pop();
stack.splice(stack.length - 1, 0, agentLayer);

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

function helpfulness(json) {
  let score = 0;
  if (Array.isArray(json.similarCases) && json.similarCases.length > 0) score += 0.5;
  if (Array.isArray(json.solutions) && json.solutions.length > 0 && json.plan) score += 0.5;
  return score;
}

function brevity(json) {
  const len = String(json.summary || '').length;
  if (len <= 600) return 1;
  if (len <= 1000) return 0.5;
  return 0;
}

const rows = [];
try {
  for (const q of questions) {
    const started = Date.now();
    const res = await fetch(`${base}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q.question }),
    });
    const json = await res.json();
    const latency = Date.now() - started;
    const top3Ids = (json.similarCases || []).slice(0, 3).map((c) => c.id);
    const recall3 = top3Ids.includes(q.expectedCaseId) ? 1 : 0;
    const returnedLawIds = new Set((json.laws || []).map((l) => l.id));
    const expectedLaws = q.expectedLaws || [];
    const lawHit = expectedLaws.length
      ? expectedLaws.filter((id) => returnedLawIds.has(id)).length / expectedLaws.length
      : null;
    const row = {
      id: q.id,
      expectedCaseId: q.expectedCaseId,
      route: json.route || '',
      rounds: (json.trace || []).length,
      latencyMs: latency,
      helpfulness: helpfulness(json),
      recall3,
      lawAccuracy: lawHit,
      brevity: brevity(json),
      summaryLen: String(json.summary || '').length,
      criticPassed: json.critic?.passed ?? null,
      needsMoreInfo: json.needsMoreInfo === true,
      top1: (json.similarCases || [])[0]?.id || '',
    };
    rows.push(row);
    console.log(`${q.id} route=${row.route} rounds=${row.rounds} H=${row.helpfulness} R@3=${row.recall3} law=${row.lawAccuracy === null ? '-' : row.lawAccuracy.toFixed(2)} B=${row.brevity} critic=${row.criticPassed} ${latency}ms`);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  const idx = app.router.stack.findIndex((l) => String(l.regexp).includes('api\\/agent'));
  if (idx !== -1) app.router.stack.splice(idx, 1);
}

const n = rows.length;
const avg = (f) => rows.reduce((a, r) => a + (f(r) || 0), 0) / n;
const lawRows = rows.filter((r) => r.lawAccuracy !== null);
const summary = {
  n,
  helpfulness: avg((r) => r.helpfulness),
  recall3: avg((r) => r.recall3),
  lawAccuracy: lawRows.length ? lawRows.reduce((a, r) => a + r.lawAccuracy, 0) / lawRows.length : null,
  brevity: avg((r) => r.brevity),
  avgRounds: avg((r) => r.rounds),
  avgLatencyMs: Math.round(avg((r) => r.latencyMs)),
  criticPassRate: rows.filter((r) => r.criticPassed === true).length / rows.filter((r) => r.criticPassed !== null).length,
  quickRag: rows.filter((r) => r.route === 'quick-rag').length,
  agentLoop: rows.filter((r) => r.route === 'agent-loop').length,
  needsMoreInfo: rows.filter((r) => r.needsMoreInfo).length,
};

console.log('\n==== HAB 汇总 ====');
console.log(`题数 ${summary.n}；Helpfulness ${summary.helpfulness.toFixed(3)}；Recall@3 ${summary.recall3.toFixed(3)}；法条引用准确率 ${summary.lawAccuracy === null ? '-' : summary.lawAccuracy.toFixed(3)}；Brevity ${summary.brevity.toFixed(3)}`);
console.log(`平均轮数 ${summary.avgRounds.toFixed(2)}；平均耗时 ${summary.avgLatencyMs}ms；critic 通过率 ${Number.isNaN(summary.criticPassRate) ? '-' : summary.criticPassRate.toFixed(3)}`);
console.log(`路由：quick-rag ${summary.quickRag} / agent-loop ${summary.agentLoop}；追问（needsMoreInfo）${summary.needsMoreInfo} 题`);

// ---- Golden baseline：快照 + diff（不改动上面的汇总格式）----
const snapshot = {
  tool: 'hab',
  generatedAt: new Date().toISOString(),
  rows: rows.map((r) => ({
    id: r.id, expectedCaseId: r.expectedCaseId, route: r.route, rounds: r.rounds,
    latencyMs: r.latencyMs, helpfulness: r.helpfulness, recall3: r.recall3,
    lawAccuracy: r.lawAccuracy, brevity: r.brevity, summaryLen: r.summaryLen,
    criticPassed: r.criticPassed, needsMoreInfo: r.needsMoreInfo, top1: r.top1,
  })),
};
let diffSection = '';
if (SAVE_BASELINE) {
  mkdirSync(path.dirname(path.resolve(SAVE_BASELINE)), { recursive: true });
  writeFileSync(path.resolve(SAVE_BASELINE), JSON.stringify(snapshot, null, 2));
  console.log(`\n基线快照已写：${path.resolve(SAVE_BASELINE)}`);
}
if (DIFF_BASELINE) {
  const base = JSON.parse(readFileSync(path.resolve(DIFF_BASELINE), 'utf8'));
  const baseById = new Map((base.rows || []).map((r) => [r.id, r]));
  const worse = [];
  for (const r of snapshot.rows) {
    const b = baseById.get(r.id);
    if (!b) { worse.push({ id: r.id, changes: ['基线中无此题'] }); continue; }
    const changes = [];
    const cmp = (field, label) => {
      if (typeof r[field] === 'number' && typeof b[field] === 'number' && r[field] < b[field]) {
        changes.push(`${label}: ${b[field]} → ${r[field]}`);
      }
    };
    cmp('helpfulness', 'Helpfulness');
    cmp('recall3', 'Recall@3');
    cmp('lawAccuracy', '法条准确率');
    cmp('brevity', 'Brevity');
    if (b.top1 === b.expectedCaseId && r.top1 !== r.expectedCaseId) {
      changes.push(`top1: ${b.top1}（命中期望） → ${r.top1 || '-'}（未命中）`);
    }
    if (changes.length) worse.push({ id: r.id, changes });
  }
  const baseMean = (f) => {
    const vals = (base.rows || []).map((r) => r[f]).filter((v) => typeof v === 'number');
    return vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : null;
  };
  const aggDrops = [];
  for (const [field, label] of [['helpfulness', 'Helpfulness'], ['recall3', 'Recall@3'], ['lawAccuracy', '法条准确率'], ['brevity', 'Brevity']]) {
    const b = baseMean(field);
    const cur = summary[field];
    if (b !== null && cur !== null && cur < b) aggDrops.push(`${label}: ${b.toFixed(3)} → ${cur.toFixed(3)}`);
  }
  console.log('\n==== Baseline diff ====');
  console.log(`对照基线：${path.resolve(DIFF_BASELINE)}`);
  if (worse.length === 0) console.log('变差的题：无');
  else {
    console.log(`变差的题：${worse.length} 题`);
    for (const w of worse) console.log(`- ${w.id}: ${w.changes.join('；')}`);
  }
  if (aggDrops.length === 0) console.log('聚合 verdict：无子分下降，通过');
  else {
    console.log(`聚合 verdict：ALARM——子分下降：${aggDrops.join('；')}`);
    process.exitCode = 1;
  }
  diffSection = `\n## Baseline diff\n\n- 对照基线：${DIFF_BASELINE}\n- 变差的题：${worse.length === 0 ? '无' : `${worse.length} 题`}\n${worse.map((w) => `- ${w.id}：${w.changes.join('；')}`).join('\n')}\n- 聚合 verdict：${aggDrops.length === 0 ? '无子分下降，通过' : `ALARM——子分下降：${aggDrops.join('；')}`}\n`;
}

const md = `# agent HAB 评测（2026-11-25）

- 时间：2026-11-25；环境：本地服务，Supabase / LLM 未配置（确定性回落）。
- 题集：kb/eval/rag-test-set.jsonl，共 ${summary.n} 题（每题由一条真实案例改写）。
- 打分：Helpfulness = 0.5 有相似案例 + 0.5 有应对步骤且 plan 齐全；Accuracy = 期望案例进前 3（Recall@3）+ 法条引用准确率（期望法条出现在返回法条里的比例）；Brevity = 摘要 ≤600 字得 1，≤1000 字得 0.5，否则 0。

## 汇总

| 指标 | 数值 |
|---|---|
| Helpfulness（有用） | ${summary.helpfulness.toFixed(3)} |
| Recall@3（期望案例进前 3） | ${summary.recall3.toFixed(3)} |
| 法条引用准确率 | ${summary.lawAccuracy === null ? '-' : summary.lawAccuracy.toFixed(3)} |
| Brevity（简洁） | ${summary.brevity.toFixed(3)} |
| 平均轮数（trace 步数） | ${summary.avgRounds.toFixed(2)} |
| 平均耗时 | ${summary.avgLatencyMs} ms |
| critic 通过率 | ${Number.isNaN(summary.criticPassRate) ? '-' : summary.criticPassRate.toFixed(3)} |
| 路由 quick-rag / agent-loop | ${summary.quickRag} / ${summary.agentLoop} |
| 追问（needsMoreInfo） | ${summary.needsMoreInfo} 题 |

## 逐题

| 题 | 期望案例 | 路由 | 轮数 | H | R@3 | 法条 | B | 摘要字数 | critic | 首案例 |
|---|---|---|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.expectedCaseId} | ${r.route} | ${r.rounds} | ${r.helpfulness} | ${r.recall3} | ${r.lawAccuracy === null ? '-' : r.lawAccuracy.toFixed(2)} | ${r.brevity} | ${r.summaryLen} | ${r.criticPassed === null ? '-' : r.criticPassed ? '通过' : '未通过'} | ${r.top1 || '-'} |`).join('\n')}
${diffSection}`;
mkdirSync(path.dirname(REPORT), { recursive: true });
writeFileSync(REPORT, md);
console.log(`\n报告已写：${REPORT}`);
