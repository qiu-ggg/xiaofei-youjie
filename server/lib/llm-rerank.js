/**
 * 消费有解 · LLM listwise rerank（Batch E · Item 7，2026-11-28）
 *
 * 在 rankCases('hybrid-rerank') 的融合分之后加第二阶段：取前 10 名，
 * 用一次 DeepSeek 调用做 listwise 重排（llama-index LLMRerank 的中文
 * choice-select 模式：每条写成“案例 N：标题 + 事实 + 争议焦点”，要求
 * 返回“案例 N，相关度 1–10”的顺序），再与融合分混合。
 *
 * == 关键约束 ==
 * - rankCases 是同步纯函数，本模块不碰它：rerankWithLLM 是独立的异步
 *   函数，只接收已排好的 ranked 数组、返回重排后的新数组。
 * - 有条件触发（默认 auto）：只在 top-1/top-2 融合分差距小（< 5 分）
 *   或 top-1 相似度接近 MIN_SIMILARITY_TO_PRESENT（<= 4 + 5 = 9 分）
 *   时才调 LLM；分差拉开的 clear-cut 问题零额外延迟、零额外成本。
 * - 环境开关 LLM_RERANK：off = 永不触发；always = 每次都触发（测试用）；
 *   其他/未设置 = auto（默认）。
 * - Fail-open：LLM 未配置、解析失败、编号越界、API 错误、超时（8s）
 *   一律返回原融合顺序不变，只在 info 里记原因；绝不向用户报错、
 *   绝不返回空列表。返回的每个编号都校验在发出的 N 条之内，否则整单
 *   作废（不做部分采纳）。
 *
 * == 混合方式（简单加权，有文档记录） ==
 *   blended = 0.7 × 融合分 + 0.3 × (LLM 相关度 × 10)
 *   LLM 相关度 1–10 先换算到 0–100 尺度再混合。LLM 占 3 成：相关度
 *   相差满格（9 分）时最多带来 27 分摆动——足以在分差接近时翻转顺序，
 *   但融合分领先 27 分以上的候选 LLM 无法翻转。只重排前 10 名，
 *   10 名之后的候选保持融合顺序。没有进 LLM 返回名单的候选（解析
 *   允许个别遗漏）按 blended = 融合分处理，不加分也不扣分。
 *
 * == LLM 接入 ==
 * - 服务端（agent.js / analyze.js）：优先用传入的 model 配置
 *   （LLM_API_KEY + LLM_BASE_URL + LLM_MODEL，走 fetch）；三者缺任一
 *   时，若显式设置 LLM_RERANK_USE_HELPER=1 才 spawn
 *   scripts/deepseek_chat.py（开发/评测用 helper，key 经 connector
 *   surrogate 换取，永不出现在参数/日志里）；否则直接跳过。
 *   生产环境（ModelScope）没有 helper，靠环境变量里的 key。
 * - 评测脚本（eval-rag.mjs）直接注入 chat 函数（环境 key 优先，
 *   否则 helper），与 eval-faithfulness.mjs 同款。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_SIMILARITY_TO_PRESENT } from './retrieval.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.join(HERE, '..', '..', 'scripts', 'deepseek_chat.py');

export const RERANK_TOP_N = 10;
export const RERANK_GAP_THRESHOLD = 5;
export const RERANK_CLOSE_TO_MIN = 5; // top-1 <= MIN_SIMILARITY_TO_PRESENT + 5 即“接近呈现阈值”
export const RERANK_TIMEOUT_MS = 8000;
export const RERANK_FUSED_WEIGHT = 0.7;
export const RERANK_LLM_WEIGHT = 0.3;
export const RERANK_MODEL = 'deepseek-chat';

/** LLM_RERANK 环境开关：off / always / 其他（auto，默认）。 */
export function getRerankMode() {
  const v = (process.env.LLM_RERANK || '').trim().toLowerCase();
  if (v === 'off') return 'off';
  if (v === 'always') return 'always';
  return 'auto';
}

/**
 * 是否触发 rerank。ranked 是 rankCases 返回的已排序数组（融合分降序）。
 * 只看 similarity > 0 的候选；不足 2 条时不触发。
 */
export function shouldRerank(ranked, mode = getRerankMode()) {
  const pool = (ranked || []).filter((s) => s && s.similarity > 0);
  if (mode === 'off') return { fire: false, reason: 'LLM_RERANK=off，已关闭' };
  if (pool.length < 2) return { fire: false, reason: `候选不足（${pool.length} 条）` };
  if (mode === 'always') return { fire: true, reason: 'LLM_RERANK=always，强制触发' };
  const gap = Math.round((pool[0].similarity - pool[1].similarity) * 10) / 10;
  if (gap < RERANK_GAP_THRESHOLD) {
    return { fire: true, reason: `top-1/top-2 融合分差小（${gap} 分 < ${RERANK_GAP_THRESHOLD} 分）` };
  }
  if (pool[0].similarity <= MIN_SIMILARITY_TO_PRESENT + RERANK_CLOSE_TO_MIN) {
    return { fire: true, reason: `top-1 相似度 ${pool[0].similarity} 分，接近呈现阈值 ${MIN_SIMILARITY_TO_PRESENT} 分` };
  }
  return { fire: false, reason: `分差拉开（top-1/top-2 差 ${gap} 分，top-1 ${pool[0].similarity} 分），跳过 rerank` };
}

/** 候选文本截断：事实只取前 120 字，控制一次调用约 2,300 输入 token。 */
function candidateText(s, n) {
  const item = s.item;
  const facts = String(item.facts || '').slice(0, 120);
  return `案例 ${n}：${item.title}\n事实：${facts}\n争议焦点：${item.disputeFocus}`;
}

export function buildRerankMessages(question, candidates) {
  const n = candidates.length;
  const body = candidates.map((s, i) => candidateText(s, i + 1)).join('\n\n');
  return [
    {
      role: 'system',
      content: `你是一个消费纠纷案例排序助手。用户描述了一个消费纠纷，下面有 ${n} 个候选真实案例。你的任务：按每个案例与用户问题的相关程度从高到低排序，只返回 JSON，不要返回其他内容。格式：{"ranking": [{"case": 3, "relevance": 9}, {"case": 1, "relevance": 7}]}。其中 case 是候选案例的编号（1 到 ${n}），relevance 是 1–10 的相关度分数（10 = 与用户问题几乎完全相同，1 = 几乎无关）。判断依据：事实是否相似（商品/服务类型、经过、商家说法）、争议焦点是否相同、处理结果是否可参考。不要编造编号，只用给出的 1–${n}。每个案例都要排进去，不要遗漏。`,
    },
    { role: 'user', content: `用户问题：${question}\n\n候选案例：\n${body}` },
  ];
}

/**
 * 解析 LLM 返回。接受两种形状：JSON {"ranking": [{case, relevance}]}
 * 或逐行“案例 N，相关度 X”文本（模型不守 JSON 时的兜底）。
 * 校验：编号必须全部在 1..n 之内（任一越界 → 整单作废，fail-open）；
 * 去重（保留首次出现）；有效条数 < 5（n=10 时）→ 太不完整，作废。
 */
export function parseRerankReply(text, n) {
  const raw = String(text || '');
  const order = [];
  const seen = new Set();
  const push = (idx, rel) => {
    if (!Number.isInteger(idx) || idx < 1 || idx > n) return { ok: false, reason: `编号 ${idx} 越界（只发了 ${n} 条候选）` };
    const relevance = Number.isInteger(rel) ? Math.min(10, Math.max(1, rel)) : 5;
    if (!seen.has(idx)) {
      seen.add(idx);
      order.push({ index: idx, relevance });
    }
    return { ok: true };
  };

  let parsed = null;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { parsed = null; }
  }
  const list = Array.isArray(parsed?.ranking) ? parsed.ranking : null;
  if (list) {
    for (const entry of list) {
      const idx = entry?.case ?? entry?.index ?? entry?.doc ?? entry?.id;
      const rel = entry?.relevance ?? entry?.score;
      const r = push(Number(idx), Number(rel));
      if (!r.ok) return { ok: false, reason: r.reason, order: [] };
    }
  } else {
    // 兜底：逐行“案例 N，相关度 X” / “Doc: N, Relevance: X”。
    const re = /(?:案例|Doc:?)\s*(\d+)[，,、\s]*(?:相关度|Relevance:?)\s*(\d+)/gi;
    let m;
    let any = false;
    while ((m = re.exec(raw)) !== null) {
      any = true;
      const r = push(Number(m[1]), Number(m[2]));
      if (!r.ok) return { ok: false, reason: r.reason, order: [] };
    }
    if (!any) return { ok: false, reason: '无法解析排序结果（既非 JSON 也无“案例 N，相关度 X”行）', order: [] };
  }
  const minValid = Math.min(n, 5);
  if (order.length < minValid) {
    return { ok: false, reason: `有效排序只有 ${order.length} 条（至少需要 ${minValid} 条）`, order: [] };
  }
  return { ok: true, reason: '', order };
}

/** 加权混合 + 只重排前 N 名；返回新数组（原数组不动）。 */
export function blendReranked(pool, llmOrder) {
  const relByIndex = new Map(llmOrder.map((o) => [o.index, o.relevance]));
  const rescored = pool.map((s, i) => {
    const relevance = relByIndex.get(i + 1);
    const blended = relevance === undefined
      ? s.similarity
      : Math.round((RERANK_FUSED_WEIGHT * s.similarity + RERANK_LLM_WEIGHT * relevance * 10) * 10) / 10;
    return { ...s, llmRelevance: relevance ?? null, blendedScore: blended };
  });
  rescored.sort((a, b) => b.blendedScore - a.blendedScore || b.similarity - a.similarity);
  return rescored;
}

/** 环境 key 直调 DeepSeek（生产路径）。 */
async function chatViaEnvKey(model, messages, maxTokens, timeoutMs) {
  const apiKey = (process.env.LLM_API_KEY || '').trim();
  const baseUrl = (process.env.LLM_BASE_URL || '').trim();
  const modelName = (model?.model || process.env.LLM_MODEL || RERANK_MODEL).trim();
  if (!apiKey || !baseUrl) throw new Error('LLM 未配置（缺 LLM_API_KEY 或 LLM_BASE_URL）');
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: modelName, messages, max_tokens: maxTokens, temperature: 0 }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`DeepSeek API HTTP ${res.status}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

/** deepseek_chat.py helper（开发/评测路径；key 经 surrogate 换取，不落盘）。 */
export function chatViaHelper(messages, maxTokens, timeoutMs = RERANK_TIMEOUT_MS, modelName = RERANK_MODEL) {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [HELPER], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`deepseek_chat.py 超时（${timeoutMs}ms）`));
    }, timeoutMs + 5000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`无法启动 deepseek_chat.py: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`deepseek_chat.py 退出码 ${code}: ${(err.trim() || out.trim()).slice(0, 200)}`));
      let data;
      try { data = JSON.parse(out); } catch { return reject(new Error(`deepseek_chat.py 返回非 JSON: ${out.slice(0, 200)}`)); }
      if (data.error) return reject(new Error(data.error));
      resolve(data?.choices?.[0]?.message?.content ?? '');
    });
    child.stdin.write(JSON.stringify({ model: modelName, messages, max_tokens: maxTokens, temperature: 0 }));
    child.stdin.end();
  });
}

/**
 * 服务端默认 chat：传入的 model 配置有 key 就直调；没有 key 且显式
 * 设置 LLM_RERANK_USE_HELPER=1 时走 helper；否则抛错（上层 fail-open）。
 */
async function defaultChat(model, messages, timeoutMs) {
  const configured = Boolean(model?.configured && model?.apiKey && model?.baseUrl && model?.model);
  if (configured) return chatViaEnvKey(model, messages, 300, timeoutMs);
  if (process.env.LLM_RERANK_USE_HELPER === '1') {
    return chatViaHelper(messages, 300, timeoutMs, model?.model || RERANK_MODEL);
  }
  throw new Error('LLM 未配置（无 LLM_API_KEY，helper 未启用）');
}

/**
 * LLM listwise rerank（fail-open，永不抛错）。
 * @param {object} opts
 * @param {string} opts.question 用户原问题
 * @param {Array} opts.ranked rankCases 返回的已排序数组（融合分降序）
 * @param {object} [opts.model] 路由的 modelConfig() 结果（服务端用）
 * @param {Function} [opts.chat] 注入的 chat(messages)=>text（评测脚本用；优先于 model）
 * @param {string} [opts.mode] 'off' | 'always' | 'auto'（默认读 LLM_RERANK）
 * @param {number} [opts.timeoutMs] 默认 8000
 * @param {number} [opts.topN] 默认 10
 * @returns {Promise<{ranked: Array, info: object}>} ranked 为重排后全量数组；
 *   info = { fired, mode, reason, latencyMs, llmOrder, changed, error }。
 */
export async function rerankWithLLM({
  question,
  ranked,
  model = null,
  chat = null,
  mode = getRerankMode(),
  timeoutMs = RERANK_TIMEOUT_MS,
  topN = RERANK_TOP_N,
} = {}) {
  const started = Date.now();
  const info = { fired: false, mode, reason: '', latencyMs: 0, llmOrder: null, changed: false, error: '' };
  const done = (list, extra = {}) => {
    info.latencyMs = Date.now() - started;
    return { ranked: list, info: { ...info, ...extra } };
  };
  try {
    const trigger = shouldRerank(ranked, mode);
    if (!trigger.fire) return done(ranked, { reason: trigger.reason });
    const pool = (ranked || []).filter((s) => s && s.similarity > 0).slice(0, topN);
    if (pool.length < 2) return done(ranked, { reason: `候选不足（${pool.length} 条）` });
    const messages = buildRerankMessages(question, pool);
    const callChat = chat
      ? (msgs) => chat(msgs)
      : (msgs) => defaultChat(model, msgs, timeoutMs);
    const text = await callChat(messages);
    const parsed = parseRerankReply(text, pool.length);
    if (!parsed.ok) {
      return done(ranked, { reason: `解析失败，已回原顺序：${parsed.reason}`, error: parsed.reason });
    }
    const rescored = blendReranked(pool, parsed.order);
    const rest = (ranked || []).filter((s) => !pool.includes(s));
    const out = [...rescored, ...rest];
    const before = pool.map((s) => s.item.id).join(',');
    const after = rescored.map((s) => s.item.id).join(',');
    return done(out, {
      fired: true,
      reason: trigger.reason,
      llmOrder: parsed.order.map((o) => ({ case: pool[o.index - 1]?.item.id ?? o.index, relevance: o.relevance })),
      changed: before !== after,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'rerank 调用失败';
    return done(ranked, { reason: `调用失败，已回原顺序：${msg}`, error: msg });
  }
}
