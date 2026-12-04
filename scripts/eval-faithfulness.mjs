#!/usr/bin/env node
/**
 * 消费有解 · Claim 级 faithfulness 评测（2026-11-28，Batch D · Item 6）
 *
 * RAGAS 2-call 模式（中文 prompts，temperature 0，结构化 JSON 输出）：
 *   Call 1（陈述拆分）：把 agent 摘要拆成原子事实陈述。
 *   Call 2（NLI 判定）：逐条判定每条陈述是否被检索到的案例文本支撑
 *                        （supported / not-supported）。
 *   score = 支持数 / 总陈述数；报告列出每条不支持的陈述。
 *
 * 打分范围（排除规则 —— 关键，防误报）：
 *   只给事实类陈述打分：金额、日期、法条号/法条名、案例结果、归属的
 *   权利、案例标题/争议焦点、用户情况的分类。以下一律排除，不计入
 *   分母：
 *     - 通用建议步骤（"可以先协商，再投诉"、"保留好证据"、"要求书面依据"）——
 *       案例文本里没有对应的支撑句，打分会误报；
 *     - 免责/元陈述（"处理结果只能参考"、"差异见下方"、"下面仍给了通用步骤"）；
 *     - 未提供信息的表述（"未在资料库中找到相似案例"、"请补充…"）——
 *       这是对检索结果的描述，不是事实主张。
 *   摘要里没有任何事实陈述的题（如 thin-info 追问题）记为 unscored，
 *   不计入平均分，单独计数。
 *
 * 法条正确性仍以 deterministic 的 HAB 法条 ID 重合为准；这里的裁判只查
 * "对照检索到的案例文本，这句话站不站得住"。
 *
 * LLM 接入：
 *   - 优先用环境变量 LLM_API_KEY（设置时直接 fetch api.deepseek.com）。
 *   - 否则 spawn scripts/deepseek_chat.py（Python helper，经
 *     custom.deepseek connector 的 surrogate 换取真实 key；key 永不出现
 *     在代码/参数/环境变量/日志里，prompt 只走 stdin）。
 *   - 两者都没有时直接退出并报 "no LLM access"，绝不编一个假分数。
 *   - JSON 解析失败时重试该调用一次；仍失败则该题记 unscored。
 *
 * 被测对象说明（诚实标注）：
 *   进程内 app 从 process.env 读模型配置，而 Node fetch 无法使用
 *   surrogate；因此默认（无 LLM_API_KEY）跑出的摘要是 DETERMINISTIC
 *   摘要，本评测默认测的是确定性摘要的 groundedness。只有在传入真实
 *   LLM_API_KEY 的环境变量运行时，才测到完整 LLM-rewrite 路径的摘要。
 *   报告头部会如实标注本次跑的是哪一种。
 *
 * 用法（在 improved-source/ 下）：
 *   node scripts/eval-faithfulness.mjs [--model deepseek-chat]
 *
 * 输出：stdout 汇总 + work/agent-faithfulness-eval-20261128.md（完整报告）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
// 注意：这里故意不删除 LLM_API_KEY（与 HAB 脚本不同）。若环境变量里有真实
// key，被测 app 会走完整 LLM-rewrite 路径，裁判调用也直接 fetch；没有时
// app 走确定性回落，裁判调用走 scripts/deepseek_chat.py helper。
const ENV_KEY = process.env.LLM_API_KEY || '';
const USE_ENV_KEY = Boolean(ENV_KEY);

const { default: app } = await import('../server/app.js');
const { default: agentRouter } = await import('../server/routes/agent.js');
const { cases } = await import('../server/lib/retrieval.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const TEST_SET = path.join(ROOT, 'kb', 'eval', 'rag-test-set.jsonl');
const REPORT = path.join(ROOT, '..', 'work', 'agent-faithfulness-eval-20261128.md');
const HELPER = path.join(HERE, 'deepseek_chat.py');

const args = process.argv.slice(2);
const modelIdx = args.indexOf('--model');
const MODEL = modelIdx >= 0 && args[modelIdx + 1] ? args[modelIdx + 1] : 'deepseek-chat';

const caseById = new Map(cases.map((c) => [c.id, c]));

function groundingText(similarCases) {
  return (similarCases || [])
    .map((c) => caseById.get(c.id))
    .filter(Boolean)
    .map((c) => [
      `案例 ${c.id}：`,
      `标题：${c.title}`,
      `事实：${c.facts}`,
      `争议焦点：${c.disputeFocus}`,
      `处理结果：${c.outcome}`,
    ].join('\n'))
    .join('\n\n');
}

async function chatViaEnvKey(messages, maxTokens) {
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ENV_KEY}` },
    body: JSON.stringify({ model: MODEL, messages, max_tokens: maxTokens, temperature: 0 }),
  });
  if (!res.ok) throw new Error(`DeepSeek API HTTP ${res.status}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

function chatViaHelper(messages, maxTokens) {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [HELPER], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => reject(new Error(`无法启动 deepseek_chat.py: ${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`deepseek_chat.py 退出码 ${code}: ${err.trim() || out.trim()}`));
      let data;
      try { data = JSON.parse(out); } catch { return reject(new Error(`deepseek_chat.py 返回非 JSON: ${out.slice(0, 200)}`)); }
      if (data.error) return reject(new Error(data.error));
      resolve(data?.choices?.[0]?.message?.content ?? '');
    });
    child.stdin.write(JSON.stringify({ model: MODEL, messages, max_tokens: maxTokens, temperature: 0 }));
    child.stdin.end();
  });
}

async function chat(messages, maxTokens) {
  return USE_ENV_KEY ? chatViaEnvKey(messages, maxTokens) : chatViaHelper(messages, maxTokens);
}

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in reply');
  return JSON.parse(text.slice(start, end + 1));
}

// Call 1：拆成原子事实陈述（只保留事实类，排除通用建议/免责/元陈述）。
const SPLIT_SYSTEM = `你是一个事实陈述拆分器。把给定的"摘要"拆成若干条原子事实陈述，每条只含一个可验证的事实。

只保留事实类陈述：金额、日期、法条号或法条名、案例的处理结果、归属的权利、案例标题或争议焦点、用户情况属于哪一类纠纷。
一律排除、不输出：通用建议步骤（如"可以先协商，再投诉""保留好证据""要求书面依据"）；免责或元陈述（如"处理结果只能参考""差异见下方""下面仍给了通用步骤"）；未提供信息的表述（如"未找到相似案例""请补充购买渠道"）。
如果摘要里没有任何事实类陈述，返回空数组。

只返回 JSON，不要返回其他内容，格式：{"statements": ["陈述1", "陈述2"]}`;

// Call 2：逐条 NLI 判定（supported / not-supported）。
const NLI_SYSTEM = `你是一个事实核查员。根据给定的"依据文本"（检索到的真实案例原文）和"用户提问"，逐条判定每条陈述是否得到支撑。

判定规则：
- supported：陈述的内容在依据文本或用户提问中能直接找到，或由其直接推出。
- not-supported：依据文本中没有该内容、与依据文本矛盾，或陈述把案例的事实说成了用户的事实（反之亦然）。
- 只判断事实是否被支撑，不判断建议好不好、法条引得对不对（法条正确性另有确定性检查）。
- 每条陈述都要给判定，并用一句话说明理由。

只返回 JSON，不要返回其他内容，格式：{"verdicts": [{"statement": "陈述原文", "verdict": "supported", "reason": "理由"}, {"statement": "陈述原文", "verdict": "not-supported", "reason": "理由"}]}`;

async function callWithRetry(messages, maxTokens, label) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await chat(messages, maxTokens);
      return extractJson(raw);
    } catch (e) {
      if (attempt === 2) throw new Error(`${label} 解析/调用失败（已重试 1 次）: ${e.message}`);
    }
  }
  throw new Error(`${label} 未知失败`);
}

async function main() {
  // 启动前探针：确认 LLM 通路可用；不可用时明确退出，绝不编分数。
  try {
    const probe = await chat(
      [{ role: 'user', content: '只回一个词：OK' }],
      16,
    );
    if (!probe || !probe.trim()) throw new Error('empty probe reply');
  } catch (e) {
    console.error(`\nno LLM access: 无法调用 DeepSeek（${USE_ENV_KEY ? '环境变量 LLM_API_KEY' : 'scripts/deepseek_chat.py helper'}）：${e.message}`);
    console.error('本评测需要 LLM 做陈述拆分与 NLI 判定；未配置 LLM 时无法评分，已退出，未生成假分数。');
    process.exit(2);
  }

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

  const rows = [];
  try {
    for (const q of questions) {
      const res = await fetch(`${base}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q.question }),
      });
      const json = await res.json();
      const summary = String(json.summary || '');
      const grounding = groundingText(json.similarCases || []);
      let row = { id: q.id, summaryLen: summary.length, scored: false, score: null, total: 0, supported: 0, unsupported: [], note: '' };
      try {
        if (!grounding.trim()) {
          row.note = '无检索案例作依据，未评分';
        } else {
          const split = await callWithRetry(
            [{ role: 'system', content: SPLIT_SYSTEM }, { role: 'user', content: `摘要：\n${summary}` }],
            1024,
            '陈述拆分',
          );
          const statements = Array.isArray(split.statements)
            ? split.statements.map((s) => String(s).trim()).filter(Boolean) : [];
          if (statements.length === 0) {
            row.note = '摘要无事实类陈述（仅建议/追问），未评分';
          } else {
            const judged = await callWithRetry(
              [
                { role: 'system', content: NLI_SYSTEM },
                { role: 'user', content: `用户提问：\n${q.question}\n\n依据文本：\n${grounding}\n\n待判定陈述：\n${JSON.stringify(statements, null, 2)}` },
              ],
              2048,
              'NLI 判定',
            );
            const verdicts = Array.isArray(judged.verdicts) ? judged.verdicts : [];
            if (verdicts.length === 0) throw new Error('NLI 判定返回空 verdicts');
            const supported = verdicts.filter((v) => v.verdict === 'supported').length;
            row = {
              ...row,
              scored: true,
              total: verdicts.length,
              supported,
              score: supported / verdicts.length,
              unsupported: verdicts
                .filter((v) => v.verdict !== 'supported')
                .map((v) => ({ statement: v.statement, reason: v.reason || '' })),
            };
          }
        }
      } catch (e) {
        row.note = `LLM 调用失败，未评分：${e.message}`;
      }
      rows.push(row);
      console.log(`${q.id} ${row.scored ? `faithfulness=${row.score.toFixed(2)} (${row.supported}/${row.total})` : `unscored: ${row.note}`} unsupported=${row.unsupported.length}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    const idx = app.router.stack.findIndex((l) => String(l.regexp).includes('api\\/agent'));
    if (idx !== -1) app.router.stack.splice(idx, 1);
  }

  const scored = rows.filter((r) => r.scored);
  const mean = scored.length ? scored.reduce((a, r) => a + r.score, 0) / scored.length : null;
  const totalStatements = scored.reduce((a, r) => a + r.total, 0);
  const totalSupported = scored.reduce((a, r) => a + r.supported, 0);
  const pooled = totalStatements ? totalSupported / totalStatements : null;
  const unsupportedAll = rows.flatMap((r) => r.unsupported.map((u) => ({ id: r.id, ...u })));

  console.log('\n==== Faithfulness 汇总 ====');
  console.log(`题数 ${rows.length}；已评分 ${scored.length} 题；未评分 ${rows.length - scored.length} 题`);
  console.log(`平均分（按题均值）${mean === null ? '-' : mean.toFixed(3)}；合并口径（支持数/总陈述数）${pooled === null ? '-' : pooled.toFixed(3)}（${totalSupported}/${totalStatements}）`);
  console.log(`不支持的陈述共 ${unsupportedAll.length} 条`);

  const modeNote = USE_ENV_KEY
    ? '本次跑的是完整 LLM-rewrite 路径的摘要（传入了真实 LLM_API_KEY）。'
    : '本次跑的是 DETERMINISTIC 摘要（未传 LLM_API_KEY；进程内 app 无法使用 surrogate，故测的是确定性摘要的 groundedness，不是 LLM-rewrite 路径）。';
  const md = `# agent Faithfulness 评测（2026-11-28）

- 时间：2026-11-28；模型：${MODEL}（temperature 0，RAGAS 2-call：陈述拆分 → NLI 判定）。
- 题集：kb/eval/rag-test-set.jsonl，共 ${rows.length} 题；依据文本 = 每题返回的 similarCases 对应的案例原文（标题/事实/争议焦点/处理结果）。
- ${modeNote}
- 打分范围：只给事实类陈述打分（金额、日期、法条号、案例结果、归属的权利、案例标题/争议焦点、用户情况分类）；通用建议步骤、免责/元陈述、未提供信息的表述一律排除。无事实陈述或 LLM 调用失败的题记 unscored，不计入平均分。
- 法条正确性仍以 deterministic 的 HAB 法条 ID 重合为准；本裁判只查"对照检索文本是否站得住"。

## 汇总

| 指标 | 数值 |
|---|---|
| 已评分题数 | ${scored.length} / ${rows.length} |
| 平均分（按题均值） | ${mean === null ? '-' : mean.toFixed(3)} |
| 合并口径（支持数/总陈述数） | ${pooled === null ? '-' : `${pooled.toFixed(3)}（${totalSupported}/${totalStatements}）`} |
| 不支持的陈述 | ${unsupportedAll.length} 条 |

## 逐题

| 题 | 陈述数 | 支持数 | 分数 | 不支持的陈述 |
|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.scored ? r.total : '-'} | ${r.scored ? r.supported : '-'} | ${r.scored ? r.score.toFixed(2) : `未评分：${r.note}`} | ${r.unsupported.length ? r.unsupported.map((u) => u.statement).join('；') : '-'} |`).join('\n')}

## 不支持的陈述清单

${unsupportedAll.length ? unsupportedAll.map((u) => `- **${u.id}**：「${u.statement}」——${u.reason || '（无理由）'}`).join('\n') : '无。'}
`;
  mkdirSync(path.dirname(REPORT), { recursive: true });
  writeFileSync(REPORT, md);
  console.log(`\n报告已写：${REPORT}`);
}

await main();
