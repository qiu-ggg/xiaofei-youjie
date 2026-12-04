// 消费有解 · agent 循环端点 POST /api/agent（第 8 项：agent 编排层）
//
// 与 /api/analyze 同款门禁：Bearer JWT 验登录（401）；AI 免费，不限次数。
// Supabase 未配置时开发回落放行并 console.warn。
// 区别只在诊断之前多了一层 agent 循环（planner.js）：AI 理解问题 → 自主决定
// 调哪些工具 → 看工具返回再决定下一步 → 循环直到能出完整诊断。
// 多轮对话（向用户追问）就是循环里 ask_user 那一步，不另做一套。
// 挂载由总协调做（server/app.js 里 app.use('/api/agent', agentRouter)），本文件不改 app.js。

import express from 'express';
import {
  cases,
  legalByKey,
  legalById,
  buildQueryContext,
  buildLegalSkillSteps,
  rankCases,
  buildInfoGaps,
  buildPlan,
  buildPoints,
  buildDifference,
  buildSolutions,
  buildScripts,
  lawValidity,
  FUSED_WEIGHTS,
  LAW_PICK_LIMIT,
  MIN_SIMILARITY_TO_PRESENT,
} from '../lib/retrieval.js';
import { getSupabaseClient, getUserIdFromRequest, isSupabaseConfigured } from '../supabase.js';
import { createAgentState, modelConfig, runAgentLoop } from '../lib/agent/planner.js';
import { TOOL_MAP } from '../lib/agent/tools.js';
import { routeQuestion } from '../lib/agent/router.js';
import { checkComplaintMaterial, applyCriticFixes, checkRewriteText } from '../lib/agent/critic.js';
import { recordAgentRun } from '../lib/agent/trace.js';
import { rerankWithLLM } from '../lib/llm-rerank.js';

const DISCLAIMER = '仅供参考，不构成法律意见。';

/** LLM 改写摘要与话术：与 analyze.js 的 maybeRewriteWithModel 同款思路（内联一份，不跨文件 import）。
 * Batch F · Item 8：opts.stream=true 时用 stream:true 调模型、手写解析
 * SSE 行并把 token 经 opts.onTextDelta(delta) 转发（只改写摘要/话术这
 * 一段才流 token）；解析/护栏与非流式同一条路（parseRewriteResult）。 */
function parseRewriteResult(text, payload) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    // 流式拼接的文本偶尔带 fence：剥掉再试一次，非流式仍走原样解析。
    const clean = String(text || '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      parsed = JSON.parse(clean);
    } catch {
      throw new Error('模型返回格式不符合要求');
    }
  }
  if (typeof parsed.summary !== 'string' || !Array.isArray(parsed.scripts)) {
    throw new Error('模型返回格式不符合要求');
  }
  const scripts = parsed.scripts
    .filter((s) => s && typeof s.scene === 'string' && typeof s.text === 'string')
    .slice(0, 3);
  if (!scripts.length) throw new Error('模型返回的话术为空');
  // Item 3：rewrite 护栏——改写后的摘要/话术里出现的金额、日期必须在
  // 用户给过的 extracted 里（或在 [请补充…] 占位符里），否则整段改写
  // 作废、回落到确定性摘要/话术（与 LLM 调用失败同一条回落路径，
  // 两个调用方都按 rewrite.generated === false 用确定性文本）。
  const guard = checkRewriteText({
    text: [parsed.summary, ...scripts.map((s) => s.text)].join('\n'),
    extracted: payload.extracted,
  });
  if (!guard.passed) {
    return {
      generated: false,
      summary: null,
      scripts: null,
      error: `改写未通过事实核对：${guard.issues.map((i) => i.message).join('；')}`,
    };
  }
  return { generated: true, summary: parsed.summary, scripts, error: '' };
}

/** 流式改写时从已收到的 JSON 前缀里抠出 summary 字段已解码的前缀。
 * 改写输出是 {"summary": "...", "scripts": [...]} 信封，直接把原始
 * token 发给前端会在气泡里露出 JSON；text-delta 只转发 summary 正文
 * 的字符（转义按 JSON 规则解，半截转义等下一块再算），done 事件里
 * 的完整 JSON 仍带全部字段，前端最终按它渲染。 */
function extractSummaryPrefix(raw) {
  const keyIdx = raw.indexOf('"summary"');
  if (keyIdx === -1) return '';
  let i = keyIdx + '"summary"'.length;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== ':') return '';
  i++;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== '"') return '';
  i++;
  let out = '';
  const escapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      if (i + 1 >= raw.length) break; // 半截转义，等下一块
      const e = raw[i + 1];
      if (e === 'u') {
        if (i + 6 > raw.length) break; // 半截 \uXXXX，等下一块
        const hex = raw.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
      } else if (e in escapes) {
        out += escapes[e];
        i += 2;
      } else break;
    } else if (ch === '"') {
      break; // summary 字符串结束
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

async function maybeRewriteWithModel(config, payload, opts = {}) {
  if (!config.configured) return { generated: false, summary: null, scripts: null, error: '' };
  const onTextDelta = typeof opts.onTextDelta === 'function' ? opts.onTextDelta : null;
  const requestBody = {
    model: config.model,
    temperature: 0.2,
    max_tokens: 1200,
    messages: [
      {
        role: 'system',
        content: `你是「消费有解」的 AI 维权助手，帮普通消费者把纠纷看明白、把钱要回来。你说话亲切、清楚，只用大白话，不用法律黑话。

你的任务：只改写给定的「摘要」和「协商话术」，让它们更通顺、更像人话、更好照着做。只返回 JSON：{"summary": "改写后的摘要", "scripts": [{"scene": "场景名", "text": "改写后的话术"}]}，不要返回其他内容。

必须遵守：
1. 只用给定材料里的事实：用户原话、已给出的金额与日期、商家说法、相似案例、法条。绝不编造法条、案例、金额、日期、处理周期、商家说法或赔偿数额；没有的事实就写"还没确认"，不要猜。
2. 摘要先说清三件事：这是什么纠纷、责任大概率在谁（按给定的争议焦点写，不要下绝对结论）、最像的真实案例最后是怎么处理的。控制在 3–4 句。
3. 如果 infoGaps 里有会影响结论的关键缺失（比如金额、时间、合同、证据），摘要不要急着下结论，先把最重要的一两个问题问出来，再给建议。
4. 话术保持原有的三个场景，场景名原样返回；用用户自己的口吻写，第一人称，客气但坚定；金额、日期、商家原话照给定内容填；给定的占位符（比如 [请补充购买金额]）原样保留，不要编一个数填进去。
5. 事实要分清：确定事实（用户给出的金额、日期）直接用；用户陈述（商家说法、纠纷经过）只转述，不当成已证实的结论；AI推断（纠纷类型、类别）写成"看起来是……"，留给用户核对。
6. 绝不自称律师，也不要说"一定能赢""包赔"这类承诺。摘要最后加一句：AI 生成的法律信息，仅供参考，不构成法律建议。
7. payload 里的 communityMatches 是用户分享（非官方），仅供参考：可以引用其中的经验，但绝不能说成官方案例，也不能把它的结果当成你的处理结果。
8. 争议焦点、纠纷类型是系统根据描述推断的，不是用户原话：摘要里绝不要写"你提到的/你说的/你反映的"来指代它们；要写"根据你的描述，系统推断这可能属于……，请你核对"。只有用户原话里确实出现过的东西（金额、商家名、商品名、商家原话）才能写"你提到的"。`,
      },
      { role: 'user', content: JSON.stringify(payload) },
    ],
  };
  try {
    // 流式改写：stream:true + 手写 SSE 行解析（约 50 行，不引新依赖）。
    // 流中途失败时仍返回 generated:false——调用方用确定性摘要，前端
    // 收到 done 后以完整 JSON 为准，已流出的半截文本会被丢弃。
    if (opts.stream && onTextDelta) {
      const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({ ...requestBody, stream: true }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`模型接口返回 ${response.status}`);
      if (!response.body) throw new Error('模型未返回流式响应');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      // 已转发给前端的 summary 字符数：每块只发新增部分。
      let summaryEmitted = 0;
      const forwardSummaryDelta = () => {
        const summarySoFar = extractSummaryPrefix(fullText);
        if (summarySoFar.length > summaryEmitted) {
          const delta = summarySoFar.slice(summaryEmitted);
          summaryEmitted = summarySoFar.length;
          try {
            onTextDelta(delta);
          } catch {
            /* 转发回调异常不中断流 */
          }
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          let chunk;
          try {
            chunk = JSON.parse(data);
          } catch {
            continue;
          }
          const delta = chunk?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            fullText += delta;
            forwardSummaryDelta();
          }
        }
      }
      buffer += decoder.decode();
      // 尾部残行（无换行结尾的最后一个 data: 行）也处理掉。
      if (buffer.trim().startsWith('data:')) {
        const data = buffer.trim().slice(5).trim();
        if (data && data !== '[DONE]') {
          try {
            const chunk = JSON.parse(data);
            const delta = chunk?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
              fullText += delta;
              forwardSummaryDelta();
            }
          } catch {
            /* 残行解析失败即忽略 */
          }
        }
      }
      if (!fullText.trim()) throw new Error('模型流式返回为空');
      return parseRewriteResult(fullText, payload);
    }
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`模型接口返回 ${response.status}`);
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    return parseRewriteResult(text, payload);
  } catch (error) {
    return { generated: false, summary: null, scripts: null, error: error instanceof Error ? error.message : '模型调用失败' };
  }
}

/* ================= Batch C · Item 4：LLM 生成“还可以继续问” =================
 * 设计（a）与 rewrite 并行：追问调用在 rewrite 调用开始的同时发出，
 * 主答案只等 max(rewrite, followUps)，不加延迟。LLM 未配置时直接跳过、
 * 不发请求。解析严格 + fail-open：任何解析失败、无有效项、含编造内容
 * （不在本次 top 案例里的 CASE 编号、金额、日期、markdown）都回落到
 * 确定性追问，绝不把模型原文本直接当 chip 渲染。 */

function buildDeterministicFollowUps({ infoGaps }) {
  const list = [];
  // 缺失事实里最靠前的一条（仅当它短到能当 chip 时）+ 两条通用行动追问。
  const firstGap = (infoGaps || [])[0];
  if (firstGap && typeof firstGap.question === 'string' && [...firstGap.question.trim()].length <= 30) {
    list.push({ question: firstGap.question.trim(), why: firstGap.why || '补上这一项，诊断会更准。' });
  }
  list.push(
    { question: '帮我写一份给12315的投诉函', why: '按这次诊断直接生成，改改就能用。' },
    { question: '这个情况能赔多少钱', why: '按你的金额和适用法条算个大概区间。' },
    { question: '需要准备哪些证据', why: '对照证据清单一项项准备，缺什么现在就补。' },
  );
  const seen = new Set();
  return list.filter((f) => {
    if (!f.question || seen.has(f.question)) return false;
    seen.add(f.question);
    return true;
  }).slice(0, 3);
}

/** 严格解析追问：只接受 JSON 字符串数组；逐条校验，编造项直接丢弃。 */
function parseFollowUpItems(text, { allowedCaseIds, deterministic }) {
  const clean = String(text || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(clean);
  } catch {
    return { items: [], rejected: 0, parseOk: false, reason: '模型返回不是合法 JSON' };
  }
  if (!Array.isArray(parsed)) {
    return { items: [], rejected: 0, parseOk: false, reason: '模型返回不是 JSON 数组' };
  }
  const detQuestions = new Set((deterministic || []).map((f) => f.question));
  const seen = new Set();
  const items = [];
  let rejected = 0;
  for (const raw of parsed) {
    if (typeof raw !== 'string') { rejected += 1; continue; }
    // 只剥掉模型常加的序号/项目符号，不做其他改写。
    const q = raw.replace(/^\s*(?:\d+[.、．]|[-\u2022·])\s*/, '').trim();
    const len = [...q].length;
    if (!q || len > 30) { rejected += 1; continue; }
    // 含 markdown、链接、编造的案例编号/金额/日期的一律丢弃。
    if (/[*#`>\[\]]/.test(q) || /https?:\/\//i.test(q)) { rejected += 1; continue; }
    const caseIds = q.match(/CASE-\d+/g) || [];
    if (caseIds.some((id) => !allowedCaseIds.has(id))) { rejected += 1; continue; }
    if (/\d+\s*(元|万|块|¥|人民币)/.test(q)) { rejected += 1; continue; }
    if (/\d{4}年|\d{1,2}月\d{1,2}日/.test(q)) { rejected += 1; continue; }
    if (seen.has(q) || detQuestions.has(q)) { rejected += 1; continue; }
    seen.add(q);
    items.push({ question: q, why: '根据这次诊断，你接下来最可能想问的。' });
    if (items.length >= 3) break;
  }
  return { items, rejected, parseOk: true, reason: '' };
}

async function generateFollowUpsWithModel(config, context) {
  const deterministic = context.deterministic;
  if (!config.configured) {
    return { followUps: deterministic, source: 'deterministic', fallbackReason: 'LLM 未配置' };
  }
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.3,
        max_tokens: 200,
        messages: [
          {
            role: 'system',
            content: `你是「消费有解」的 AI 维权助手。一次诊断已经完成，你的任务：根据给定的诊断（标题、争议焦点、最像的案例、适用法条、缺失事实）生成追问——用户接下来最可能问的 3 个问题，也就是“还可以继续问”的 chips。只返回 JSON 字符串数组，例如 ["帮我写一份给12315的投诉函", "这个情况能赔多少钱", "需要准备哪些证据"]，不要返回其他内容。

必须遵守：
1. 每条不超过 30 字，用大白话、第一人称口吻提问（用户问 AI 的语气）。
2. 只能用给定诊断里的事实：纠纷类型、争议焦点、最像案例的标题、缺失事实。绝不编造案例编号、金额、日期、法条号、赔偿数额；没有的事实不要写进追问里。
3. 不要重复给定的确定性追问；不要 markdown、不要编号、不要链接。`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              headline: context.headline,
              focus: context.focus,
              category: context.category?.name,
              topCases: context.topCases,
              laws: context.laws,
              missingFacts: context.missingFacts,
              infoGaps: context.infoGaps,
              deterministicFollowUps: deterministic.map((f) => f.question),
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`模型接口返回 ${response.status}`);
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    const parsed = parseFollowUpItems(text, {
      allowedCaseIds: new Set((context.topCases || []).map((c) => c.id)),
      deterministic,
    });
    if (!parsed.parseOk || parsed.items.length === 0) {
      return {
        followUps: deterministic,
        source: 'deterministic',
        fallbackReason: parsed.parseOk ? '模型追问全部无效，已回落' : `追问解析失败（${parsed.reason}），已回落`,
      };
    }
    if (parsed.items.length < 3) {
      const filled = [...parsed.items];
      for (const f of deterministic) {
        if (filled.length >= 3) break;
        if (!filled.some((x) => x.question === f.question)) filled.push(f);
      }
      return {
        followUps: filled,
        source: 'llm-partial',
        fallbackReason: `模型追问 ${parsed.rejected} 条无效，已用确定性追问补满`,
      };
    }
    return { followUps: parsed.items, source: 'llm', fallbackReason: '' };
  } catch (error) {
    return {
      followUps: deterministic,
      source: 'deterministic',
      fallbackReason: `追问调用失败（${error instanceof Error ? error.message : '模型调用失败'}），已回落`,
    };
  }
}

/* ================= 多轮对话：history 合并（照抄 analyze.js） ================= */

/** 只取 history 里 role='user' 的内容（按原顺序），assistant 的回复不参与检索。 */
function parseHistoryUserContents(body) {
  const history = Array.isArray(body?.history) ? body.history.slice(-20) : [];
  const contents = [];
  for (const turn of history) {
    if (!turn || turn.role !== 'user' || typeof turn.content !== 'string') continue;
    const text = turn.content.trim();
    if (text) contents.push(text.slice(0, 1000));
  }
  return contents;
}

/** 合并问题：本次 question 在前，history 里用户说过的话按原顺序拼在后面。 */
function buildMergedQuestion(question, historyUserContents) {
  if (!historyUserContents.length) return question;
  const merged = `${question}\n${historyUserContents.join('\n')}`;
  if (merged.length <= 4000) return merged;
  return `${question}\n${historyUserContents.join('\n').slice(-(4000 - question.length - 1))}`;
}

/** 金额/日期以后出现的那条为准展示（下游 builders 都取 amounts[0] / dates[0]）。 */
function latestFirst(values, mergedQuestion) {
  return [...values].sort((a, b) => mergedQuestion.lastIndexOf(b) - mergedQuestion.lastIndexOf(a));
}

const router = express.Router();

router.post('/', async (req, res) => {
  const startedAt = Date.now();
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  const categoryKey = typeof req.body?.categoryKey === 'string' ? req.body.categoryKey.trim() : '';
  // Item 7：事实核对——confirmFacts=true 开启核对流程；confirmedFacts 是用户
  // 确认/改过的事实清单（带回后继续循环，不再重复核对）。
  const confirmFacts = req.body?.confirmFacts === true;
  const confirmedFacts = Array.isArray(req.body?.confirmedFacts) ? req.body.confirmedFacts : null;
  if (!question) {
    return res.status(400).json({ error: 'INVALID_QUESTION', message: '请先描述你遇到的问题。' });
  }
  if (question.length > 800) {
    return res.status(400).json({ error: 'INVALID_QUESTION', message: '问题描述请控制在 800 字以内。' });
  }

  // 多轮对话：history 里用户说过的话拼到本次问题后面做抽取和检索。
  const historyUserContents = parseHistoryUserContents(req.body);
  const mergedQuestion = buildMergedQuestion(question, historyUserContents);

  // ---- 门禁：/api/agent 必须登录（Bearer Supabase JWT），与 /api/analyze 同款 ----
  // AI 免费（登录后直接用，不限次数）。
  const supabaseConfigured = isSupabaseConfigured();
  let userId = '';
  if (supabaseConfigured) {
    userId = await getUserIdFromRequest(req);
    if (!userId) {
      return res.status(401).json({ error: 'NOT_LOGGED_IN', message: '请先登录再使用 AI 诊断' });
    }
  } else {
    console.warn('[agent] Supabase 未配置，开发回落：/api/agent 门禁放行（生产环境 Supabase 已配置、门禁生效）。');
  }

  // ---- Batch F · Item 8：SSE milestones-first（Vercel AI SDK 事件分类，不引 SDK）----
  // 主信号：Accept: text/event-stream（前端 SSE 请求就这么发）；?format=sse
  // 也接受。?format=json 显式优先于 Accept——脚本/评测（smoke-agent*.mjs、
  // eval-agent-hab.mjs）不带 SSE 信号，默认仍走单次 JSON，行为不变。
  // 门禁已在上面查完：401 仍是 401 JSON，绝不在 SSE 流里发 401。
  const acceptHeader = String(req.headers.accept || '');
  const formatParam = typeof req.query?.format === 'string' ? req.query.format : '';
  const wantsSse =
    formatParam !== 'json' && (formatParam === 'sse' || acceptHeader.includes('text/event-stream'));
  let sseActive = false;
  let keepAliveTimer = null;
  const sseWrite = (event, data) => {
    if (!sseActive) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      /* 客户端已断开时写失败即忽略 */
    }
  };
  if (wantsSse) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    sseActive = true;
    // keep-alive：每 15s 发一条 SSE 注释，防代理杀空闲连接。
    keepAliveTimer = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        /* 忽略 */
      }
    }, 15000);
    req.on('close', () => {
      if (keepAliveTimer) clearInterval(keepAliveTimer);
    });
  }
  const finishSse = () => {
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
    if (sseActive) res.end();
  };
  // done 事件带的 JSON 与今天的单次 JSON 响应形状完全一致，前端复用同一渲染。
  const sendFinal = (payload) => {
    if (wantsSse) {
      sseWrite('done', payload);
      finishSse();
      return;
    }
    return res.json(payload);
  };
  const sendPaused = (payload, kind, extra = {}) => {
    if (wantsSse) sseWrite('paused', { kind, ...extra });
    return sendFinal(payload);
  };
  /** trace 单步 → 人话 step 事件标签（planner 回调与 quick-rag/thin-info 共用）。 */
  const stepLabelFor = (traceStep) => {
    switch (traceStep.tool) {
      case 'route':
        return '已识别问题类型，直接走快捷路径';
      case 'write_plan':
        return '已列出待办清单';
      case 'search_official_cases': {
        const top1 = state.top?.[0];
        return top1
          ? `已找到相似案例：${top1.item.title}（相似度 ${top1.similarity} 分）`
          : '已检索官方案例';
      }
      case 'search_laws':
        return state.laws?.length ? `已找到 ${state.laws.length} 条适用法条` : '已查找适用法条';
      case 'search_community_posts':
        return '已检索用户分享';
      case 'generate_complaint_material':
        return '已备好投诉材料';
      case 'request_photo':
        return '已请你拍照补充';
      case 'ask_user':
        return '还需要再问你几句';
      case 'confirm_facts':
        return '请你核对一下事实';
      case 'critic_check':
        return '已核对投诉材料';
      case 'finish':
        return '已收集足够信息，正在整理诊断';
      default:
        return traceStep.observation || traceStep.thought || '正在处理';
    }
  };
  const emitStepEvent = (traceStep) => {
    if (!traceStep) return;
    sseWrite('step', {
      label: stepLabelFor(traceStep),
      tool: traceStep.tool,
      step: traceStep.step,
      observation: traceStep.observation || '',
    });
  };
  // planner 每轮完成后的回调：本轮新增的 trace 步逐条转成 step 事件。
  const onStep = ({ steps }) => {
    for (const s of steps || []) emitStepEvent(s);
  };

  // 查询上下文 + agent 循环（planner.js）。循环里调的工具会把结果写进 state。
  const ctx = buildQueryContext(mergedQuestion, categoryKey || '');
  ctx.extracted = {
    ...ctx.extracted,
    amounts: latestFirst(ctx.extracted.amounts, mergedQuestion),
    dates: latestFirst(ctx.extracted.dates, mergedQuestion),
  };
  const { category, focus, focusKeywords, extracted } = ctx;
  const model = modelConfig();
  const state = createAgentState({ mergedQuestion, question, ctx, categoryKey });
  state.requireFactConfirm = confirmFacts;
  if (confirmedFacts) {
    // 用户核对后改过的事实：金额/日期以核对版为准，再跑检索和材料。
    const confirmedAmounts = [];
    const confirmedDates = [];
    for (const f of confirmedFacts) {
      if (!f || typeof f.text !== 'string' || f.label !== '确定事实') continue;
      const amountMatch = f.text.match(/涉及金额：(.+)/);
      if (amountMatch) confirmedAmounts.push(amountMatch[1].trim());
      const dateMatch = f.text.match(/购买\/发生时间：(.+)/);
      if (dateMatch) confirmedDates.push(dateMatch[1].trim());
    }
    if (confirmedAmounts.length) ctx.extracted.amounts = confirmedAmounts;
    if (confirmedDates.length) ctx.extracted.dates = confirmedDates;
    state.factsConfirmed = true;
    state.confirmedFacts = confirmedFacts;
  }

  // Item 4 + Item 1：路由——简单事实问题（无硬事实 + top-1 分够高）直接查案例+法条，
  // 信息太薄（无硬事实 + 检索无实质证据）直接追问 3 个基础问题，
  // 都不走 5 轮规划循环；其余走 runAgentLoop。
  const route = routeQuestion(ctx);
  let loop;
  if (route.route === 'quick-rag') {
    emitStepEvent({ step: 1, tool: 'route', thought: route.reason, observation: '简单事实问题，直接查案例和法条作答。' });
    const trace = [
      {
        step: 1,
        thought: route.reason,
        tool: 'route',
        args: {},
        observation: '简单事实问题，直接查案例和法条作答。',
      },
    ];
    const casesResult = await TOOL_MAP.get('search_official_cases').run(state, {});
    state.called.push('search_official_cases');
    trace.push({
      step: 2,
      thought: '直接检索最相似的官方案例。',
      tool: 'search_official_cases',
      args: {},
      observation: String(casesResult?.summary || '').slice(0, 200),
    });
    emitStepEvent(trace[trace.length - 1]);
    const lawsResult = await TOOL_MAP.get('search_laws').run(state, {});
    state.called.push('search_laws');
    trace.push({
      step: 3,
      thought: '从相似案例取适用法条。',
      tool: 'search_laws',
      args: {},
      observation: String(lawsResult?.summary || '').slice(0, 200),
    });
    emitStepEvent(trace[trace.length - 1]);
    loop = { finished: true, paused: false, pauseKind: null, trace, plannerUsed: 'router', plan: null, state };
  } else if (route.route === 'thin-info') {
    // Item 1：信息太薄（无硬事实 + 检索无实质证据）时不跑 runAgentLoop——
    // 循环查完也只会 ask_user 暂停、问同样 3 个问题，这里直接合成一次
    // ask_user 暂停，下面的 paused 分支原样返回追问响应（summary /
    // questions 与循环跑出的逐字一致）；trace 只有路由这一步，0 轮规划器调用。
    loop = {
      finished: false,
      paused: true,
      pauseKind: 'ask_user',
      trace: [
        {
          step: 1,
          thought: route.reason,
          tool: 'route',
          args: {},
          observation: '信息太薄，直接追问关键事实，不走规划循环。',
        },
      ],
      plannerUsed: 'router',
      plan: null,
      state,
    };
    emitStepEvent(loop.trace[0]);
  } else {
    loop = await runAgentLoop(state, model, { onStep });
  }
  const { trace } = loop;

  // Item 6：结构化追踪——每次运行记进 agent_runs（未配置 Supabase 时静默
  // 跳过；fire-and-forget，写失败也不影响响应）。
  const trackRun = (criticPassed) => {
    void recordAgentRun({
      user_id: userId || null,
      route: route.route,
      rounds: trace.length,
      tool_calls: trace.map((t) => t.tool),
      latency_ms: Date.now() - startedAt,
      tokens: state.llmTokens || 0,
      critic_passed: criticPassed ?? null,
      planner_used: loop.plannerUsed,
      finished: !loop.paused,
    });
  };

  const channels = [
    { name: '商家/品牌官方客服', level: '首选', desc: '先与销售方或品牌官方沟通，要求书面处理依据；保留工单号与沟通记录。' },
    { name: '12315 平台', level: '推荐', desc: '市场监管部门的投诉举报渠道，可在线提交投诉并附证据。' },
    { name: '消费者协会', level: '备选', desc: '可申请消费纠纷调解，适合需要第三方介入但暂不走诉讼的情况。' },
    { name: '人民法院', level: '最后', desc: '调解不成时可考虑诉讼；是否起诉请结合争议金额与证据情况自行判断。' },
  ];

  // ---- ask_user / confirm_facts 被选中：立即返回，暂停循环 ----
  // 用户回答/确认后前端带着 history（+ confirmedFacts）再调一次。
  if (loop.paused) {
    if (loop.pauseKind === 'confirm_facts') {
      trackRun(null);
      const payload = {
        agentMode: true,
        route: route.route,
        agent: { plannerUsed: loop.plannerUsed, steps: trace.length, route: route.route },
        agentPlan: loop.plan || null,
        needsFactConfirm: true,
        factsToConfirm: state.factsToConfirm || [],
        question,
        headline: '先核对一下事实',
        focus,
        focusKeywords,
        category: category.category,
        categorySource: category.source,
        suggestedCategory: category.suggestedCategory,
        extracted,
        summary:
          '事实都整理好了，你先看一眼对不对：金额、时间、商家说法有没有记错？确认无误我就继续出诊断；改了也行，改完按你改的来。',
        summaryModelGenerated: false,
        trace,
        questions: [],
        communityMatches: state.communityMatches || [],
        model: { configured: model.configured, model: model.configured ? model.model : null, generated: false, error: '' },
        elapsedMs: Date.now() - startedAt,
        disclaimer: DISCLAIMER,
      };
      return sendPaused(payload, 'confirm_facts', { facts: state.factsToConfirm || [] });
    }
    // 追问要和摘要问的是同一回事：信息太薄（连金额、时间、商家说法都
    // 没有）时问最基础的三句，和摘要完全一致；已有硬事实时才用循环里
    // buildInfoGaps 算出的追问，摘要也不再重复问已经给过的事实。
    const hasHardFacts =
      extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0;
    const basicQuestions = [
      { question: '你是在哪家店消费的？', why: '要知道找谁负责。' },
      { question: '发生了什么事？', why: '事情经过决定这是什么纠纷。' },
      { question: '一共花了多少钱，什么时候的事？', why: '金额和时间决定能要回多少、走哪条路。' },
    ];
    const askQuestions = hasHardFacts
      ? (state.questions?.length ? state.questions : basicQuestions)
      : basicQuestions;
    const askSummary = hasHardFacts
      ? '还差这几句就能下结论，点一下填好发给我：'
      : '先告诉我三句，我就能帮你断：哪家店、发生了什么、一共花了多少钱？比如"楼下健身房让我办了卡，充了3000块，现在不给退"。';
    trackRun(null);
    const payload = {
      agentMode: true,
      route: route.route,
      agent: { plannerUsed: loop.plannerUsed, steps: trace.length, route: route.route },
      agentPlan: loop.plan || null,
      needsMoreInfo: true,
      question,
      headline: '先说清楚发生了什么',
      focus,
      focusKeywords,
      category: category.category,
      categorySource: category.source,
      suggestedCategory: category.suggestedCategory,
      extracted,
      summary: askSummary,
      summaryModelGenerated: false,
      trace,
      questions: askQuestions,
      communityMatches: state.communityMatches || [],
      model: { configured: model.configured, model: model.configured ? model.model : null, generated: false, error: '' },
      elapsedMs: Date.now() - startedAt,
      disclaimer: DISCLAIMER,
    };
    return sendPaused(payload, 'ask_user', { questions: askQuestions });
  }

  // 相似案例：优先用循环里 search_official_cases 的结果，没调过则现算。
  let top = state.top && state.top.length ? state.top : null;
  let matched = state.matched || [];
  let metadataFilter = state.metadataFilter || null;
  let fullRanked = state.ranked || null;
  if (!top) {
    const result = rankCases(ctx, 'hybrid-rerank');
    fullRanked = result.ranked;
    matched = result.ranked.filter((s) => s.similarity > 0);
    metadataFilter = result.metadataFilter;
    top = matched.slice(0, 3);
  }
  // Batch E · Item 7：LLM listwise rerank（有条件触发，fail-open）。
  // 在 rankCases 结果变成最终 top-3 之前重排前 10 名：只在 top-1/top-2
  // 分差小或 top-1 接近呈现阈值时才调一次 LLM；未触发/失败时 top 保
  // 持融合顺序。法条、摘要、方案都在下面按重排后的 top 算，所以必须
  // 发生在这里、similarCases 映射之前。
  const rerank = await rerankWithLLM({ question: mergedQuestion, ranked: fullRanked || matched, model });
  const preRerankTopIds = top.map((s) => s.item.id);
  if (rerank.info.fired) {
    matched = rerank.ranked.filter((s) => s.similarity > 0);
    top = matched.slice(0, 3);
    emitStepEvent({ step: 0, tool: 'llm_rerank', thought: '', observation: '已用模型重排相似案例。' });
  }
  // rerank 换了 top-3 成员时，循环里按旧 top-3 算出的法条已过期，重算。
  const lawsStale = top.some((s) => !preRerankTopIds.includes(s.item.id));
  const similarCases = top.map((s) => ({
    id: s.item.id,
    title: s.item.title,
    similarity: s.similarity,
    fusedScore: s.similarity,
    llmRelevance: s.llmRelevance ?? null,
    blendedScore: s.blendedScore ?? null,
    scoreBreakdown: s.scoreBreakdown,
    dimensions: s.dimensions,
    regionBonus: s.regionBonus,
    points: buildPoints(s),
    difference: buildDifference(s, category.category),
    result: s.item.outcome,
    category: s.item.category.name,
    disputeFocus: s.item.disputeFocus,
    source: {
      sourceOrg: s.item.sourceOrg,
      sourceType: s.item.sourceType,
      region: s.item.region,
      publishedAt: s.item.publishedAt,
      sourceUrl: s.item.sourceUrl,
    },
    link: `/cases/${s.item.id}`,
  }));

  // 适用法条：优先用循环里 search_laws 的结果，没调过则现算（与 analyze.js 同款）。
  // rerank 换了 top-3 成员时（lawsStale）旧法条过期，同样现算。
  let laws = !lawsStale && state.laws && state.laws.length ? state.laws : null;
  let planLaws = state.planLaws || [];
  if (!laws) {
    laws = [];
    planLaws = [];
    const seenLawIds = new Set();
    for (const s of top) {
      for (const base of s.item.legalBases) {
        const law = legalByKey.get(`${base.law}__${base.article}`);
        if (!law || seenLawIds.has(law.id)) continue;
        seenLawIds.add(law.id);
        planLaws.push(law);
        laws.push({
          id: law.id,
          lawName: law.lawName,
          lawShort: law.lawShort,
          articleNo: law.articleNo,
          articleTitle: law.articleTitle,
          summary: law.summary,
          quote: law.quote,
          apply: `与相似案例「${s.item.title}」的争议焦点相关：${s.item.disputeFocus}`,
          validity: lawValidity(law),
        });
        if (laws.length >= LAW_PICK_LIMIT) break;
      }
      if (laws.length >= LAW_PICK_LIMIT) break;
    }
  }
  // 新技能（去哪投诉）：用户问去哪投诉时，把《消法》第三十九条（争议解决
  // 途径：协商、调解、投诉、仲裁、诉讼）补进法条列表——该条真实存在于法条库，
  // 且问题本身就是问它。只补这一条（法条最多 8 + 1 条）。
  if (/去哪投诉|找谁投诉|投诉渠道|向谁投诉|怎么投诉|投诉最管用|12315|消协/.test(mergedQuestion)) {
    const channelLaw = legalById.get('LAW-CL-039');
    if (channelLaw && !laws.some((l) => l.id === 'LAW-CL-039')) {
      laws.push({
        id: channelLaw.id,
        lawName: channelLaw.lawName,
        lawShort: channelLaw.lawShort,
        articleNo: channelLaw.articleNo,
        articleTitle: channelLaw.articleTitle,
        summary: channelLaw.summary,
        quote: channelLaw.quote,
        apply: '你问的是去哪投诉：该条列出协商和解、请求调解、向有关行政部门投诉、仲裁、诉讼五种途径。',
        validity: lawValidity(channelLaw),
      });
    }
  }
  const lawsNote = laws.length
    ? ''
    : '资料库中与本次相似案例关联的法条未能对上，请以法条库检索为准。';
  const validityWarnings = laws
    .filter((l) => l.validity.status !== '有效')
    .map((l) => ({ lawId: l.id, lawName: l.lawName, articleNo: l.articleNo, status: l.validity.status, note: l.validity.note }));
  const lawsValidity = {
    verified: laws.filter((l) => l.validity.status === '有效').length,
    pending: laws.filter((l) => l.validity.status !== '有效').length,
    total: laws.length,
  };

  // 没找到相似案例时如实说：用户已经给了关键事实（金额/日期/商家说法）时，
  // 不要再让人“补充”已经给过的信息，改指通用渠道；确实太薄时才请补充。
  // 第一名相似度太低时（低于 MIN_SIMILARITY_TO_PRESENT）只是噪声，不把它
  // 说成“最接近”：比如照片与诉求对不上时随手撞上的案例只有 0.8 分，说它
  // “最接近”会误导用户以为那就是答案。候选列表照常返回（带分数可见）。
  const hasSubstance =
    extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0;
  const hasGoodMatch = top.length > 0 && top[0].similarity >= MIN_SIMILARITY_TO_PRESENT;
  const summary = hasGoodMatch
    ? `你的情况属于「${focus}」。资料库里比较接近的一个案例是「${top[0].item.title}」（相似度 ${top[0].similarity} 分）：该案例的争议焦点是「${top[0].item.disputeFocus}」，处理结果是「${top[0].item.outcome}」。它和你的情况不完全一样，差异见下方各案例的“关键差异”，处理结果只能参考。`
    : hasSubstance
      ? '本次检索未在资料库中找到足够相似的案例：你描述的情况已有关键事实，但库里的案例都不太像。下面仍给了通用应对步骤和投诉渠道；也可以补充商品类型、购买渠道或商家原话后重新分析。'
      : '本次检索未在资料库中找到相似案例。请补充购买渠道、金额、时间以及商家原话后重新分析。';
  // 标题说的是用户自己的纠纷，不是相似案例的标题：以前直接拿最像的
  // 案例标题当标题，商品对不上时（笔记本的问题顶着干衣机案例的标题）
  // 用户根本看不懂这条回复想干啥。相似案例只在摘要和案例区里引用。
  const headline =
    focus && focus !== '未明确，需补充信息'
      ? `${category.category.name} · ${focus}`
      : '消费纠纷诊断';

  const solutions = buildSolutions(extracted, focus);
  // 新法律技能（霸王条款 / 维权时效）：确定性算出的步骤直接追加进应对步骤，
  // 前端按 solutions 列表渲染，无需改视图；只在命中时才多出步骤（4 步 → 5–6 步）。
  const legalSkillSteps = buildLegalSkillSteps(ctx);
  legalSkillSteps.forEach((s) => solutions.push({ step: solutions.length + 1, ...s }));
  const scripts = buildScripts(extracted, focus).map((s) => ({ ...s, modelGenerated: false }));

  const risks = [
    '相似案例的处理结果不等于你的结果，最终取决于你的实际证据与商家、平台、监管部门的认定。',
    '不要轻信商家“只能这样处理”的口头说法，要求书面依据。',
  ];
  if (extracted.missing.length) {
    risks.push(`你未提供${extracted.missing.join('、')}，补充后匹配会更准确，也更利于举证。`);
  }
  if (focus === '未明确，需补充信息') {
    risks.push('争议焦点暂不明确：请补充购买渠道、金额、时间以及商家原话，否则检索只能按已有信息匹配。');
  }

  const infoGaps = buildInfoGaps(ctx);
  const plan = buildPlan(ctx, top, planLaws, solutions, scripts);
  // Item 7：用户核对过的事实清单，替换 plan 里的事实（投诉材料字段同步改）。
  if (confirmedFacts) {
    plan.facts = confirmedFacts
      .filter((f) => f && typeof f.text === 'string' && f.text.trim())
      .map((f) => ({
        text: f.text.slice(0, 500),
        label: ['确定事实', '用户陈述', 'AI推断'].includes(f.label) ? f.label : '用户陈述',
        basis: '用户已核对',
      }));
    if (plan.complaintMaterial?.fields) {
      plan.complaintMaterial.fields.facts = plan.facts
        .filter((f) => f.label !== 'AI推断')
        .map((f) => f.text);
    }
  }
  // Item 3：投诉材料核对（critic）——出诊断前核对金额/日期/法条，错了就改一次再核。
  let critic = checkComplaintMaterial({ ctx, laws, complaintMaterial: plan.complaintMaterial });
  let criticRetried = false;
  if (!critic.passed) {
    plan.complaintMaterial.fields = applyCriticFixes(plan.complaintMaterial.fields, critic.issues, ctx);
    criticRetried = true;
    critic = checkComplaintMaterial({ ctx, laws, complaintMaterial: plan.complaintMaterial });
  }
  const criticStep = {
    step: 0,
    thought: '出诊断前，先核对投诉材料里的金额、日期、法条是不是都对得上本轮的事实和检索结果。',
    tool: 'critic_check',
    args: {},
    observation: critic.passed
      ? '核对通过：金额、日期、法条都与本轮事实一致。'
      : `核对发现 ${critic.issues.length} 处不一致，已修正一次；修正后仍有问题，已如实标注。`,
  };
  emitStepEvent(criticStep);
  // 核对发生在出诊断之前：插到 finish 那一步前面，trace 读起来才顺。
  const finishIdx = trace.map((t) => t.tool).lastIndexOf('finish');
  if (finishIdx >= 0) trace.splice(finishIdx, 0, criticStep);
  else trace.push(criticStep);
  trace.forEach((t, i) => {
    t.step = i + 1;
  });
  const communityMatches = state.communityMatches || [];

  const topCase = top[0]?.item ?? null;
  // Batch C · Item 4（a）并行：追问调用与 rewrite 调用同时发出，主答案
  // 只等两者中较慢的那个，不加延迟；追问内部已 fail-open，绝不拖垮主答案。
  const deterministicFollowUps = buildDeterministicFollowUps({ infoGaps });
  const followUpsPromise = generateFollowUpsWithModel(model, {
    headline,
    focus,
    category: category.category,
    topCases: similarCases.map((c) => ({ id: c.id, title: c.title, similarity: c.similarity })),
    laws: laws.map((l) => ({ id: l.id, lawName: l.lawName, articleNo: l.articleNo })),
    missingFacts: extracted.missing,
    infoGaps: infoGaps.map((g) => ({ question: g.question, why: g.why })),
    deterministic: deterministicFollowUps,
  });
  const rewrite = await maybeRewriteWithModel(model, {
    question: mergedQuestion,
    focus,
    summary,
    scripts: scripts.map(({ scene, text }) => ({ scene, text })),
    similarCases: similarCases.map((c) => ({ id: c.id, title: c.title, similarity: c.similarity })),
    laws: laws.map((l) => ({ id: l.id, lawName: l.lawName, articleNo: l.articleNo })),
    infoGaps: infoGaps.map((g) => ({ question: g.question, why: g.why })),
    facts: plan.facts,
    extracted: { amounts: extracted.amounts, dates: extracted.dates, merchantClaims: extracted.merchantClaims },
    communityMatches,
    communityMatchesNote: '以上为用户分享（非官方），仅供参考：可以引用其中的经验，但绝不能说成官方案例。',
  },
  // Batch F · Item 8：SSE 模式下才流式改写——token 经 text-delta 事件
  // 实时转发；LLM 未配置时 maybeRewrite 直接返回 generated:false，不发
  // text-delta，done 里仍是确定性摘要，前端按完整 JSON 渲染。
  wantsSse ? { stream: true, onTextDelta: (delta) => sseWrite('text-delta', { delta }) } : {});
  const followUpsResult = await followUpsPromise;
  let finalSummary = summary;
  let finalScripts = scripts;
  let summaryModelGenerated = false;
  if (rewrite.generated) {
    finalSummary = rewrite.summary;
    summaryModelGenerated = true;
    finalScripts = rewrite.scripts.map((s) => ({ ...s, modelGenerated: true }));
  }

  trackRun(critic.passed);

  const payload = {
    agentMode: true,
    route: route.route,
    trace,
    agent: { plannerUsed: loop.plannerUsed, steps: trace.length, route: route.route },
    agentPlan: loop.plan || null,
    critic: { passed: critic.passed, issues: critic.issues, retried: criticRetried },
    photoPrompt: state.photoPrompt || null,
    question,
    headline,
    focus,
    focusKeywords,
    category: category.category,
    categorySource: category.source,
    suggestedCategory: category.suggestedCategory,
    extracted,
    summary: finalSummary,
    summaryModelGenerated,
    similarCases,
    laws,
    lawsNote,
    lawsValidity,
    validityWarnings,
    solutions,
    scripts: finalScripts,
    risks,
    evidenceList: topCase ? [...topCase.evidenceList] : [],
    evidenceSourceCaseId: topCase ? topCase.id : null,
    infoGaps,
    plan,
    channels,
    retrieval: {
      candidates: cases.length,
      matched: matched.length,
      returned: similarCases.length,
      algorithm: 'hybrid-rerank',
      weights: FUSED_WEIGHTS,
      metadataFilter: metadataFilter || null,
      dimensions: ['text', 'focus', 'legal', 'outcome', 'keyword'],
      llmRerank: rerank.info,
    },
    model: {
      configured: model.configured,
      model: model.configured ? model.model : null,
      generated: rewrite.generated,
      error: rewrite.generated ? '' : rewrite.error,
    },
    elapsedMs: Date.now() - startedAt,
    disclaimer: DISCLAIMER,
    communityMatches,
    // Batch C · Item 4：LLM 追问（并行生成，失败已回落确定性追问）。
    followUps: followUpsResult.followUps,
    followUpSource: followUpsResult.source,
    followUpFallbackReason: followUpsResult.fallbackReason,
  };
  return sendFinal(payload);
});

export default router;
