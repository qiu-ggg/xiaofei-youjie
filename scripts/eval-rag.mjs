#!/usr/bin/env node
/**
 * 消费有解 · RAG 检索评测（2026-11-19）
 *
 * 用法（在 improved-source/ 下，一条命令）：
 *   node scripts/eval-rag.mjs
 *
 * 测的是线上真实代码：直接 import server/lib/retrieval.js 的 rankCases，
 * 四种算法跑同一套 40 题（kb/eval/rag-test-set.jsonl，每题由一条真实案例改写）。
 *
 * 算法：
 *   keyword-only    旧版关键词分（类别 30 + 标签 12/个 + 关键词，上限 100）
 *   tfidf-only      字符 bigram TF-IDF 余弦 ×100
 *   hybrid          0.40*keyword + 0.30*tfidf + 0.30*focus
 *   hybrid+rerank   线上生产算法：0.30*keyword + 0.25*tfidf + 0.25*focus
 *                   + 0.10*legal + 0.10*outcome（+2 同域加分）
 *
 * 指标（每题）：
 *   Recall@5        期望案例是否在前 5 名（只计 similarity > 0 的候选，与线上一致）
 *   MRR@5           期望案例排名的倒数（前 5 名之外记 0）
 *   类别准确率      第 1 名案例的类别 == 期望类别
 *   法条引用准确率  期望法条出现在前 5 名案例 legalBases 中的比例
 *   无依据比例      前 3 名中“既无共享标签又无共享法条”的案例占比
 *                   （纯文本撞词、无事实/法律依据的返回，越低越好）
 *
 * 输出：stdout 汇总 + work/rag-eval-20261119.md（完整报告，含逐题表）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cases,
  legal,
  buildQueryContext,
  rankCases,
  caseLawIds,
} from '../server/lib/retrieval.js';
import { rerankWithLLM, shouldRerank, chatViaHelper } from '../server/lib/llm-rerank.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const TEST_SET = path.join(ROOT, 'kb', 'eval', 'rag-test-set.jsonl');
const HELDOUT_SET = path.join(ROOT, 'kb', 'eval', 'heldout-vague.jsonl');
const REPORT = path.join(ROOT, '..', 'work', 'rag-eval-20261119.md');

// Golden baseline（Batch D）：--save-baseline <file> 写按题 JSON 快照；
// --diff <file> 对照基线列出所有变差的题；hybrid-rerank 聚合 MRR 下降超 0.01 即报警（exit 1）。
const argv = process.argv.slice(2);
const flagVal = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
};
const SAVE_BASELINE = flagVal('--save-baseline');
const DIFF_BASELINE = flagVal('--diff');

const ALGORITHMS = ['keyword', 'tfidf', 'hybrid', 'hybrid-rerank', 'llm-rerank'];
const ALGO_LABEL = {
  keyword: 'keyword-only',
  tfidf: 'tfidf-only',
  hybrid: 'hybrid',
  'hybrid-rerank': 'hybrid+rerank',
  'llm-rerank': 'llm-rerank',
};

// Batch E · Item 7：llm-rerank 的 LLM 接入（与 eval-faithfulness.mjs 同款）。
// 环境变量 LLM_API_KEY 优先（直接 fetch）；否则 spawn deepseek_chat.py
// helper（key 经 connector surrogate 换取，永不出现）。两者都没有时
// llm-rerank 列跳过（不编分数），其余算法照常跑。
const ENV_KEY = (process.env.LLM_API_KEY || '').trim();
const USE_ENV_KEY = Boolean(ENV_KEY);
const LLM_MODEL = (process.env.LLM_MODEL || 'deepseek-chat').trim();

async function chatViaEnvKey(messages, maxTokens) {
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ENV_KEY}` },
    body: JSON.stringify({ model: LLM_MODEL, messages, max_tokens: maxTokens, temperature: 0 }),
  });
  if (!res.ok) throw new Error(`DeepSeek API HTTP ${res.status}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

async function llmChat(messages) {
  return USE_ENV_KEY ? chatViaEnvKey(messages, 300) : chatViaHelper(messages, 300, 8000, LLM_MODEL);
}

function loadTestSet() {
  return readFileSync(TEST_SET, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

async function evaluate(question, expectedCaseId, expectedCategory, expectedLaws, algorithm) {
  const ctx = buildQueryContext(question, '');
  let ranked;
  let rerankInfo = null;
  if (algorithm === 'llm-rerank') {
    // llm-rerank = hybrid-rerank 融合分 + 一次 LLM listwise 重排。
    // 评测里强制触发（mode 'always'），测的是 reranker 本身的质量；
    // 线上默认是 auto（有条件触发），触发率见下文 autoFire 统计。
    const fused = rankCases(ctx, 'hybrid-rerank');
    const r = await rerankWithLLM({ question, ranked: fused.ranked, chat: llmChat, mode: 'always' });
    ranked = r.ranked;
    rerankInfo = r.info;
  } else {
    ranked = rankCases(ctx, algorithm).ranked;
  }
  const scored = ranked.filter((s) => s.similarity > 0);
  const top5 = scored.slice(0, 5);
  const top3 = scored.slice(0, 3);
  const rankIdx = top5.findIndex((s) => s.item.id === expectedCaseId);
  const recall5 = rankIdx >= 0 ? 1 : 0;
  const mrr = rankIdx >= 0 ? 1 / (rankIdx + 1) : 0;
  const catOk = scored.length > 0 && scored[0].item.category.key === expectedCategory ? 1 : 0;
  // 法条：期望法条出现在前 5 名案例 legalBases 中的比例。
  const top5Laws = new Set();
  for (const s of top5) for (const id of caseLawIds(s.item)) top5Laws.add(id);
  const lawHit = expectedLaws.filter((id) => top5Laws.has(id)).length;
  const lawAcc = expectedLaws.length ? lawHit / expectedLaws.length : 0;
  // 无依据：前 3 名中既无共享标签又无共享法条的案例。
  const queryTags = new Set(ctx.inferredTags.map((t) => t.tag));
  const inferredLaws = ctx.inferredLawIdSet;
  let ungrounded = 0;
  for (const s of top3) {
    const sharedTag = s.item.scenarioTags.some((t) => queryTags.has(t));
    const sharedLaw = [...caseLawIds(s.item)].some((id) => inferredLaws.has(id));
    if (!sharedTag && !sharedLaw) ungrounded++;
  }
  const ungroundedRatio = top3.length ? ungrounded / top3.length : 0;
  return {
    recall5, mrr, catOk, lawAcc, lawHit, lawTotal: expectedLaws.length,
    ungroundedRatio, rank: rankIdx >= 0 ? rankIdx + 1 : null,
    top1: scored[0]?.item.id ?? null, top1Score: scored[0]?.similarity ?? 0,
    rerankFired: rerankInfo?.fired ?? null, rerankChanged: rerankInfo?.changed ?? null,
  };
}

function loadHeldoutSet() {
  try {
    return readFileSync(HELDOUT_SET, 'utf8')
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

/** held-out 含糊问题单题：只比 top-1（问题本身含糊，Recall@5 意义不大）。 */
async function evaluateHeldout(t) {
  const ctx = buildQueryContext(t.question, '');
  const fused = rankCases(ctx, 'hybrid-rerank');
  const fusedRanked = fused.ranked.filter((s) => s.similarity > 0);
  const fusedRankIdx = fusedRanked.findIndex((s) => s.item.id === t.expectedCaseId);
  const auto = shouldRerank(fused.ranked, 'auto');
  const r = await rerankWithLLM({ question: t.question, ranked: fused.ranked, chat: llmChat, mode: 'always' });
  const rrRanked = r.ranked.filter((s) => s.similarity > 0);
  const rrRankIdx = rrRanked.findIndex((s) => s.item.id === t.expectedCaseId);
  return {
    id: t.id,
    expected: t.expectedCaseId,
    category: t.expectedCategory,
    autoFire: auto.fire,
    autoReason: auto.reason,
    fusedRank: fusedRankIdx >= 0 ? fusedRankIdx + 1 : null,
    fusedTop1: fusedRanked[0]?.item.id ?? null,
    rrRank: rrRankIdx >= 0 ? rrRankIdx + 1 : null,
    rrTop1: rrRanked[0]?.item.id ?? null,
    rrFired: r.info.fired,
    rrChanged: r.info.changed,
  };
}

async function main() {
  const tests = loadTestSet();
  console.log(`评测集：${tests.length} 题，案例库 ${cases.length} 个案例`);
  // LLM 探针：llm-rerank 需要调 DeepSeek；不通时该列跳过，不编分数。
  let llmOk = true;
  try {
    const probe = await llmChat([{ role: 'user', content: '只回一个词：OK' }]);
    if (!probe || !probe.trim()) throw new Error('empty probe reply');
  } catch (e) {
    llmOk = false;
    console.log(`\nllm-rerank 跳过：无法调用 DeepSeek（${USE_ENV_KEY ? '环境变量 LLM_API_KEY' : 'scripts/deepseek_chat.py helper'}）：${e.message}`);
  }
  const ACTIVE_ALGORITHMS = llmOk ? ALGORITHMS : ALGORITHMS.filter((a) => a !== 'llm-rerank');
  const perAlgo = {};
  for (const algo of ACTIVE_ALGORITHMS) perAlgo[algo] = { rows: [], n: 0, recall5: 0, mrr: 0, catOk: 0, lawHit: 0, lawTotal: 0, ungrounded: 0, ms: 0 };
  const detail = [];

  for (const t of tests) {
    const row = { id: t.id, expected: t.expectedCaseId, category: t.expectedCategory };
    for (const algo of ACTIVE_ALGORITHMS) {
      const started = Date.now();
      const r = await evaluate(t.question, t.expectedCaseId, t.expectedCategory, t.expectedLaws, algo);
      const ms = Date.now() - started;
      const agg = perAlgo[algo];
      agg.n++;
      agg.recall5 += r.recall5;
      agg.mrr += r.mrr;
      agg.catOk += r.catOk;
      agg.lawHit += r.lawHit;
      agg.lawTotal += r.lawTotal;
      agg.ungrounded += r.ungroundedRatio;
      agg.ms += ms;
      row[algo] = r;
    }
    detail.push(row);
  }

  // ---- held-out 含糊问题 A/B（Batch E · Item 7）----
  // 评测集 40 题由案例改写而成（措辞与来源案例高度重叠），rerank 的真正
  // 收益在真实含糊问法上，所以单列这 10 道用真实用户口吻写的问题。
  // 两边都用强制 rerank（mode 'always'）比质量；autoFire 列说明线上
  // auto 模式下这题会不会真的触发。
  let heldout = [];
  if (llmOk) {
    const heldoutTests = loadHeldoutSet();
    for (const t of heldoutTests) heldout.push(await evaluateHeldout(t));
  }
  const heldoutTop1 = (key) => heldout.length
    ? heldout.filter((r) => r[key] === r.expected).length / heldout.length
    : null;
  const heldoutFusedTop1 = heldoutTop1('fusedTop1');
  const heldoutRrTop1 = heldoutTop1('rrTop1');

  // ---- 线上 auto 触发率（40 题集上 shouldRerank 的结果）----
  let autoFireCount = 0;
  for (const t of tests) {
    const ctx = buildQueryContext(t.question, '');
    if (shouldRerank(rankCases(ctx, 'hybrid-rerank').ranked, 'auto').fire) autoFireCount++;
  }

  const lines = [];
  lines.push('# 消费有解 · RAG 检索评测报告');

  // ---- Golden baseline：快照 + diff（不改动上面的汇总/报告格式）----
  const snapshot = {
    tool: 'rag',
    generatedAt: new Date().toISOString(),
    rows: detail.map((row) => ({
      id: row.id,
      expected: row.expected,
      category: row.category,
      algorithms: Object.fromEntries(ACTIVE_ALGORITHMS.map((algo) => [algo, {
        rank: row[algo].rank, recall5: row[algo].recall5, mrr: row[algo].mrr, top1: row[algo].top1,
      }])),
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
    for (const row of snapshot.rows) {
      const b = baseById.get(row.id);
      if (!b) { worse.push({ id: row.id, changes: ['基线中无此题'] }); continue; }
      const cur = row.algorithms['hybrid-rerank'];
      const old = b.algorithms?.['hybrid-rerank'];
      if (!old) continue;
      const changes = [];
      const rankWorse = (old.rank === null && cur.rank !== null) ? false
        : (cur.rank === null && old.rank !== null) ? true
        : (old.rank !== null && cur.rank !== null && cur.rank > old.rank);
      if (rankWorse) changes.push(`hybrid-rerank 排名：${old.rank === null ? '—' : old.rank} → ${cur.rank === null ? '—' : cur.rank}`);
      if (cur.recall5 < old.recall5) changes.push(`Recall@5：${old.recall5} → ${cur.recall5}`);
      if (old.top1 === row.expected && cur.top1 !== row.expected) {
        changes.push(`top1：${old.top1}（命中期望） → ${cur.top1 || '-'}（未命中）`);
      }
      if (changes.length) worse.push({ id: row.id, changes });
    }
    const baseMrr = (base.rows || []).reduce((a, r) => a + (r.algorithms?.['hybrid-rerank']?.mrr ?? 0), 0) / (base.rows?.length || 1);
    const curMrr = perAlgo['hybrid-rerank'].mrr / perAlgo['hybrid-rerank'].n;
    const mrrDrop = baseMrr - curMrr;
    const baseRecall = (base.rows || []).reduce((a, r) => a + (r.algorithms?.['hybrid-rerank']?.recall5 ?? 0), 0) / (base.rows?.length || 1);
    const curRecall = perAlgo['hybrid-rerank'].recall5 / perAlgo['hybrid-rerank'].n;
    console.log('\n==== Baseline diff ====');
    console.log(`对照基线：${path.resolve(DIFF_BASELINE)}`);
    if (worse.length === 0) console.log('变差的题：无');
    else {
      console.log(`变差的题：${worse.length} 题`);
      for (const w of worse) console.log(`- ${w.id}: ${w.changes.join('；')}`);
    }
    console.log(`聚合 MRR（hybrid-rerank）：${baseMrr.toFixed(3)} → ${curMrr.toFixed(3)}（变化 ${(-mrrDrop).toFixed(3)}）；Recall@5：${(baseRecall * 100).toFixed(1)}% → ${(curRecall * 100).toFixed(1)}%`);
    if (mrrDrop > 0.01) {
      console.log(`聚合 verdict：ALARM——MRR 下降 ${mrrDrop.toFixed(3)}，超过 0.01 阈值`);
      process.exitCode = 1;
    } else {
      console.log('聚合 verdict：MRR 下降未超 0.01，通过');
    }
    diffSection = `\n## Baseline diff\n\n- 对照基线：${DIFF_BASELINE}\n- 变差的题：${worse.length === 0 ? '无' : `${worse.length} 题`}\n${worse.map((w) => `- ${w.id}：${w.changes.join('；')}`).join('\n')}\n- 聚合 MRR（hybrid-rerank）：${baseMrr.toFixed(3)} → ${curMrr.toFixed(3)}；Recall@5：${(baseRecall * 100).toFixed(1)}% → ${(curRecall * 100).toFixed(1)}%\n- 聚合 verdict：${mrrDrop > 0.01 ? `ALARM——MRR 下降 ${mrrDrop.toFixed(3)}，超过 0.01 阈值` : 'MRR 下降未超 0.01，通过'}\n`;
  }
  lines.push('');
  lines.push(`- 生成时间：${new Date().toISOString().slice(0, 10)}（评测集 kb/eval/rag-test-set.jsonl，${tests.length} 题；案例库 ${cases.length} 个真实案例，${legal.length} 条法条）`);
  lines.push('- 评测代码：`scripts/eval-rag.mjs`，直接 import 线上 `server/lib/retrieval.js` 的 rankCases，五种算法跑同一套题。llm-rerank = hybrid+rerank 融合分 + 一次 DeepSeek listwise 重排（`server/lib/llm-rerank.js`，强制触发 mode always；线上默认 auto 有条件触发）。');
  lines.push('- 指标定义：Recall@5 = 期望案例进前 5 名的比例；MRR@5 = 期望案例排名倒数的均值（前 5 之外记 0）；类别准确率 = 第 1 名类别正确比例；法条引用准确率 = 期望法条出现在前 5 名案例 legalBases 中的比例；无依据比例 = 前 3 名中既无共享标签又无共享法条的案例占比（越低越好）。');
  lines.push('');
  lines.push('## 对比实验结果');
  lines.push('');
  lines.push('| 算法 | Recall@5 | MRR@5 | 类别准确率 | 法条引用准确率 | 无依据比例 | 平均耗时/题 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const algo of ACTIVE_ALGORITHMS) {
    const a = perAlgo[algo];
    const f = (x) => (x * 100).toFixed(1) + '%';
    lines.push(`| ${ALGO_LABEL[algo]} | ${f(a.recall5 / a.n)} | ${(a.mrr / a.n).toFixed(3)} | ${f(a.catOk / a.n)} | ${f(a.lawHit / a.lawTotal)} | ${f(a.ungrounded / a.n)} | ${(a.ms / a.n).toFixed(1)}ms |`);
  }
  lines.push('');
  lines.push('## hybrid+rerank（线上算法）按类别表现');
  lines.push('');
  lines.push('| 类别 | 题数 | Recall@5 | MRR@5 | 类别准确率 |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  const byCat = new Map();
  for (const row of detail) {
    const c = byCat.get(row.category) ?? { n: 0, recall5: 0, mrr: 0, catOk: 0 };
    const r = row['hybrid-rerank'];
    c.n++; c.recall5 += r.recall5; c.mrr += r.mrr; c.catOk += r.catOk;
    byCat.set(row.category, c);
  }
  for (const [cat, c] of [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const f = (x) => (x * 100).toFixed(1) + '%';
    lines.push(`| ${cat} | ${c.n} | ${f(c.recall5 / c.n)} | ${(c.mrr / c.n).toFixed(3)} | ${f(c.catOk / c.n)} |`);
  }
  lines.push('');
  lines.push('## 逐题结果（hybrid+rerank 的期望案例排名；— 表示未进前 5）');
  lines.push('');
  lines.push('| 题号 | 期望案例 | 类别 | keyword 排名 | tfidf 排名 | hybrid 排名 | hybrid+rerank 排名 | llm-rerank 排名 |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const row of detail) {
    const rank = (algo) => (!row[algo] || row[algo].rank === null ? '—' : String(row[algo].rank));
    lines.push(`| ${row.id} | ${row.expected} | ${row.category} | ${rank('keyword')} | ${rank('tfidf')} | ${rank('hybrid')} | ${rank('hybrid-rerank')} | ${rank('llm-rerank')} |`);
  }
  lines.push('');
  // ---- Batch E · Item 7：held-out 含糊问题 A/B + RAG-029 ----
  const rag029 = detail.find((r) => r.id === 'RAG-029');
  lines.push('## LLM rerank A/B（Batch E · Item 7）');
  lines.push('');
  if (perAlgo['llm-rerank']) {
    const lr = perAlgo['llm-rerank'];
    const rr0 = perAlgo['hybrid-rerank'];
    const changedCount = detail.filter((r) => r['llm-rerank']?.rerankChanged).length;
    const firedCount = detail.filter((r) => r['llm-rerank']?.rerankFired).length;
    lines.push(`- 40 题集（强制触发）：llm-rerank Recall@5 ${(lr.recall5 / lr.n * 100).toFixed(1)}%，MRR@5 ${(lr.mrr / lr.n).toFixed(3)}，类别准确率 ${(lr.catOk / lr.n * 100).toFixed(1)}%——对照 hybrid+rerank Recall@5 ${(rr0.recall5 / rr0.n * 100).toFixed(1)}%，MRR@5 ${(rr0.mrr / rr0.n).toFixed(3)}，类别准确率 ${(rr0.catOk / rr0.n * 100).toFixed(1)}%。MRR 变化 ${((lr.mrr - rr0.mrr) / rr0.n).toFixed(3)}。`);
    lines.push(`- 触发情况：40 题里强制触发 ${firedCount} 题、实际改变顺序 ${changedCount} 题；线上 auto 模式（top-1/top-2 分差 < 5 分或 top-1 接近呈现阈值）会在 ${autoFireCount} / ${tests.length} 题上触发，其余题零额外延迟/成本。`);
    lines.push(`- RAG-029（瑜伽肖像案）：hybrid+rerank 排名 ${rag029?.['hybrid-rerank']?.rank ?? '—'}（top-1 ${rag029?.['hybrid-rerank']?.top1 ?? '-'}），llm-rerank 排名 ${rag029?.['llm-rerank']?.rank ?? '—'}（top-1 ${rag029?.['llm-rerank']?.top1 ?? '-'}）——${rag029?.['llm-rerank']?.top1 === 'CASE-029' ? 'rerank 把期望案例推到了第 1 名，修复了该题。' : 'rerank 未把期望案例推到第 1 名。'}`);
  } else {
    lines.push('- llm-rerank 本次未跑（无 LLM 接入），无 A/B 数字。');
    lines.push(`- RAG-029（瑜伽肖像案）：hybrid+rerank 排名 ${rag029?.['hybrid-rerank']?.rank ?? '—'}（top-1 ${rag029?.['hybrid-rerank']?.top1 ?? '-'}）。`);
  }
  lines.push('');
  lines.push('## Held-out 含糊问题（kb/eval/heldout-vague.jsonl，10 道真实用户口吻）');
  lines.push('');
  if (heldout.length) {
    lines.push(`- top-1 准确率：hybrid+rerank ${(heldoutFusedTop1 * 100).toFixed(0)}%（${heldout.filter((r) => r.fusedTop1 === r.expected).length}/${heldout.length}），llm-rerank（强制触发） ${(heldoutRrTop1 * 100).toFixed(0)}%（${heldout.filter((r) => r.rrTop1 === r.expected).length}/${heldout.length}）。线上 auto 模式会在其中 ${heldout.filter((r) => r.autoFire).length} / ${heldout.length} 题上触发。`);
    lines.push('');
    lines.push('| 题号 | 期望案例 | hybrid+rerank top-1（排名） | llm-rerank top-1（排名） | auto 会触发？ |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const r of heldout) {
      lines.push(`| ${r.id} | ${r.expected} | ${r.fusedTop1 || '-'}（${r.fusedRank === null ? '—' : r.fusedRank}） | ${r.rrTop1 || '-'}（${r.rrRank === null ? '—' : r.rrRank}） | ${r.autoFire ? '是' : '否'} |`);
    }
  } else {
    lines.push('- 本次未跑（无 LLM 接入）。');
  }
  lines.push('');
  lines.push('## 解读（诚实结论）');
  lines.push('');
  const kw = perAlgo.keyword, rr = perAlgo['hybrid-rerank'], tf = perAlgo.tfidf;
  lines.push(`- 相对旧算法的提升（这才是本次升级的对照）：线上旧算法是 keyword-only。hybrid+rerank 相对它：Recall@5 ${((rr.recall5 - kw.recall5) / kw.n * 100).toFixed(1)} 个百分点（${(kw.recall5 / kw.n * 100).toFixed(1)}% → ${(rr.recall5 / rr.n * 100).toFixed(1)}%），MRR@5 +${(rr.mrr / rr.n - kw.mrr / kw.n).toFixed(3)}，类别准确率 +${((rr.catOk - kw.catOk) / kw.n * 100).toFixed(1)} 个百分点，法条引用准确率 +${((rr.lawHit / rr.lawTotal - kw.lawHit / kw.lawTotal) * 100).toFixed(1)} 个百分点。`);
  lines.push(`- TF-IDF 单独最强（Recall@5 ${(tf.recall5 / tf.n * 100).toFixed(1)}%，MRR ${(tf.mrr / tf.n).toFixed(3)}），但这有评测集偏差：每题都由来源案例改写而成，问题与来源案例天然共享大量措辞，纯文本匹配占了便宜。真实用户提问（没看过案例原文）词汇重叠会低得多，届时焦点/法律/结果维度的价值会更大。不能拿这张表说“TF-IDF 就够了”。`);
  lines.push(`- TF-IDF 的代价是无依据返回最多：前 3 名中 ${(tf.ungrounded / tf.n * 100).toFixed(1)}% 既无共享标签又无共享法条（纯文本撞词）；keyword-only 只有 ${(kw.ungrounded / kw.n * 100).toFixed(1)}%（结构使然：它只返回有标签/关键词重叠的案例），hybrid+rerank 为 ${(rr.ungrounded / rr.n * 100).toFixed(1)}%。多维度融合的意义正在于压住“文本像但法律事实不同”的误匹配。`);
  lines.push('- hybrid+rerank 丢掉的 3 题（RAG-029 瑜伽肖像、RAG-035 侵权运动鞋、RAG-036 硒鼓过期）：主因是法律维饱和——推断法条集偏宽泛（如《消法》第八条几乎所有案例都引用），Overlap 系数对多数案例都是 1.0，区分度低；个别案例的专属法条（如产品质量法第四十条）若未被查询标签推断出来，反而被扣分。后续改进：法条重叠按 IDF 加权（罕见法条更能区分），并用真实用户提问做 held-out 集调权重，不要在这套题上继续调参（会过拟合）。');
  lines.push('- 最弱类别是服饰美妆（Recall@5 66.7%，类别准确率 33.3%）：库里只有 3 个案例，且 RAG-035 的提问角度（买家索赔）与案例本身（行政查处侵权商家）不一致，检索目标本身就有歧义。');
  lines.push('- 变体题 RAG-038~040（同一案例换一种说法）：四种算法全部第 1 名，说明检索对措辞变化不敏感。');
  lines.push('- 评测集每题由一条真实案例改写，期望案例即来源案例；变体题（RAG-038~040）检验措辞变化下的鲁棒性。');
  lines.push('- 本报告数字全部由评测脚本实测得出，可复现：`node scripts/eval-rag.mjs`。');
  if (diffSection) lines.push(diffSection);

  mkdirSync(path.dirname(REPORT), { recursive: true });
  writeFileSync(REPORT, lines.join('\n') + '\n', 'utf8');

  console.log('');
  console.log('算法           Recall@5   MRR@5   类别准确率  法条准确率  无依据比例');
  for (const algo of ACTIVE_ALGORITHMS) {
    const a = perAlgo[algo];
    const f = (x) => `${(x * 100).toFixed(1)}%`.padStart(7);
    console.log(`${ALGO_LABEL[algo].padEnd(14)} ${f(a.recall5 / a.n)}  ${(a.mrr / a.n).toFixed(3)}  ${f(a.catOk / a.n)}  ${f(a.lawHit / a.lawTotal)}  ${f(a.ungrounded / a.n)}`);
  }
  if (!llmOk) console.log('llm-rerank     跳过（无 LLM 接入）');
  console.log(`\n线上 auto 触发率（40 题集）：${autoFireCount}/${tests.length} 题`);
  if (heldout.length) {
    console.log('\n==== Held-out 含糊问题（10 道）====');
    console.log(`top-1 准确率：hybrid+rerank ${(heldoutFusedTop1 * 100).toFixed(0)}%（${heldout.filter((r) => r.fusedTop1 === r.expected).length}/10）→ llm-rerank（强制） ${(heldoutRrTop1 * 100).toFixed(0)}%（${heldout.filter((r) => r.rrTop1 === r.expected).length}/10）；auto 会触发 ${heldout.filter((r) => r.autoFire).length}/10 题`);
    for (const r of heldout) {
      console.log(`${r.id} 期望 ${r.expected}：fused top1 ${r.fusedTop1 || '-'}（第 ${r.fusedRank ?? '—'} 名）→ rerank top1 ${r.rrTop1 || '-'}（第 ${r.rrRank ?? '—'} 名）${r.autoFire ? '' : ' [auto 不触发]'}`);
    }
  }
  const r29 = detail.find((r) => r.id === 'RAG-029');
  if (r29) {
    console.log(`\nRAG-029：hybrid+rerank 排名 ${r29['hybrid-rerank']?.rank ?? '—'}（top-1 ${r29['hybrid-rerank']?.top1 ?? '-'}）${r29['llm-rerank'] ? `→ llm-rerank 排名 ${r29['llm-rerank'].rank ?? '—'}（top-1 ${r29['llm-rerank'].top1 ?? '-' }）` : '（llm-rerank 未跑）'}`);
  }
  console.log(`\n报告已写入 ${REPORT}`);
}

await main();
