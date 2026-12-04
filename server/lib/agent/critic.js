// 消费有解 · 投诉材料核对（Item 3：evaluator-optimizer critic 循环）
//
// 出诊断之前，把 buildPlan 生成的投诉材料字段逐项核对一遍：
//   1. 金额：字段里出现的“数字+元”必须在用户描述里出现过（extracted.amounts）；
//   2. 日期：字段里出现的日期必须在用户描述里出现过（extracted.dates）；
//   3. 法条：字段里引用的每一条必须在本轮检索到的法条列表里（lawShort + articleNo）；
//   4. 事实：facts 行里出现的金额/日期数字同样必须在 extracted 里。
// 占位符（[请补充购买金额] / [请补充购买日期]）不算错——本来就是“还没确认”。
//
// 核对是确定性规则，不调 LLM：快、可测、不会自己编新事实。
// 发现不一致就修正一次（数字换成占位符或已确认值、法条删掉未核对的、
// 有问题的事实行删掉），修正后重新核对一遍，最多改一次（max 1 retry）。
// 核对结果记进 trace（critic_check）和响应（critic 字段）。

/** 从文本里抽所有“数字+元”（如 3000元、49.7万元 → 取数字部分）。 */
function amountNumbers(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*万?元/g)) out.push(m[1]);
  return out;
}

/** 从文本里抽所有像日期的片段（2026年1月15日 / 2026-01-15 / 1月15日）。 */
function dateStrings(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(\d{4}年\d{1,2}月(?:\d{1,2}日)?|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\d{1,2}日)/g)) {
    out.push(m[1]);
  }
  return out;
}

function digitsOf(values) {
  return (values || []).join(' ');
}

/**
 * 核对投诉材料字段。返回 { passed, issues: [{ field, message }] }。
 * laws：本轮检索到的法条列表（agent.js 里 state.laws 同形，含 lawShort/articleNo）。
 */
export function checkComplaintMaterial({ ctx, laws, complaintMaterial }) {
  const issues = [];
  const fields = complaintMaterial?.fields;
  if (!fields) {
    return { passed: false, issues: [{ field: 'fields', message: '投诉材料字段缺失' }] };
  }
  const knownAmounts = digitsOf(ctx?.extracted?.amounts);
  const knownDates = digitsOf(ctx?.extracted?.dates);
  const knownLawKeys = new Set(
    (laws || []).map((l) => `《${l.lawShort}》${l.articleNo}`),
  );

  // 1. 金额：字段 amount 里的每个数字都必须在用户给过的金额里。
  for (const n of amountNumbers(fields.amount)) {
    if (!knownAmounts.includes(n)) {
      issues.push({ field: 'amount', message: `金额 ${n} 元在你的描述里没出现过`, value: n });
    }
  }
  // 2. 日期：字段 time 里的每个日期都必须在用户给过的日期里。
  for (const d of dateStrings(fields.time)) {
    if (!knownDates.includes(d)) {
      issues.push({ field: 'time', message: `日期 ${d} 在你的描述里没出现过`, value: d });
    }
  }
  // 3. 法条：引用的每一条必须在本轮检索到的法条里。
  for (const l of fields.laws || []) {
    if (!knownLawKeys.has(l)) {
      issues.push({ field: 'laws', message: `法条 ${l} 不在本轮检索到的法条里`, value: l });
    }
  }
  // 4. 事实行：facts 里出现的金额/日期数字同样要对得上。
  (fields.facts || []).forEach((fact, i) => {
    for (const n of amountNumbers(fact)) {
      if (!knownAmounts.includes(n)) {
        issues.push({ field: 'facts', message: `事实第 ${i + 1} 行里的金额 ${n} 元在你的描述里没出现过`, value: n });
      }
    }
    for (const d of dateStrings(fact)) {
      if (!knownDates.includes(d)) {
        issues.push({ field: 'facts', message: `事实第 ${i + 1} 行里的日期 ${d} 在你的描述里没出现过`, value: d });
      }
    }
  });

  return { passed: issues.length === 0, issues };
}

/**
 * 按 issues 修正字段（只改有问题的项，其他原样保留）：
 * - amount/time 有错：换成已确认的第一个值，没有就换成占位符；
 * - laws 有错：删掉未核对的那几条；
 * - facts 有错：删掉含错数字/日期的那几行。
 * 返回修正后的 fields（不改原对象）。
 */
export function applyCriticFixes(fields, issues, ctx) {
  const fixed = { ...fields };
  const byField = new Map();
  for (const issue of issues || []) {
    if (!byField.has(issue.field)) byField.set(issue.field, []);
    byField.get(issue.field).push(issue);
  }
  if (byField.has('amount')) {
    fixed.amount = ctx?.extracted?.amounts?.[0] ?? '[请补充购买金额]';
  }
  if (byField.has('time')) {
    fixed.time = ctx?.extracted?.dates?.[0] ?? '[请补充购买日期]';
  }
  if (byField.has('laws')) {
    const bad = new Set(byField.get('laws').map((i) => i.value));
    fixed.laws = (fields.laws || []).filter((l) => !bad.has(l));
  }
  if (byField.has('facts')) {
    const badNums = new Set(byField.get('facts').map((i) => i.value));
    const knownAmounts = digitsOf(ctx?.extracted?.amounts);
    const knownDates = digitsOf(ctx?.extracted?.dates);
    fixed.facts = (fields.facts || []).filter((fact) => {
      for (const v of badNums) {
        if (String(fact).includes(v)) return false;
      }
      // 顺带兜底：行里还有别的未确认数字/日期也删掉。
      for (const n of amountNumbers(fact)) if (!knownAmounts.includes(n)) return false;
      for (const d of dateStrings(fact)) if (!knownDates.includes(d)) return false;
      return true;
    });
  }
  return fixed;
}

/* ================= rewrite 护栏（Item 3，2026-11-28） =================
 *
 * critic 原来只核对结构化的投诉材料字段，而用户实际读到的摘要/话术
 * （maybeRewriteWithModel 的产物）只做 JSON 形状检查。改写里编一个
 * “赔偿 5000 元”或写错日期，今天能直接发出去——这是唯一一条未校验
 * 的 LLM 自由文本通路。
 *
 * checkRewriteText({ text, extracted })：从改写文本里抽出所有金额 token
 * 与日期 token，逐个对 extracted（用户描述里抽出的金额/日期）核对；
 * 任何一个对不上、又不在 [请补充…] 占位符里的，整段改写判失败，
 * 调用方按 LLM 调用失败同一条路回落到确定性摘要/话术。
 * 纯确定性规则，零 LLM 调用。误报只会回落（永远不会给出错误答案）。
 *
 * 归一化（避免误杀好改写）：
 * - 金额按“折合多少元”比数值：去千分位逗号（3,000 == 3000）、
 *   万按 ×10000 折算（2万元 == 20000元、约2万元 == 2万元，约数只比
 *   数值不较真“约”字）。extracted 里金额存的是 "3000元" / "约2万元"
 *   这种带单位的字符串（见 retrieval.js extractFacts），所以两边都
 *   按同一规则折算成“元”再比。
 * - 日期按 (年, 月, 日) 三元组比：接受 "2026年1月15日" 与 "2026-01-15"
 *   两种写法；缺少年或日的那一方当通配（"1月15日" 对得上
 *   "2026年1月15日"，"2026年1月" 对得上 "2026年1月15日"——只说
 *   得更含糊不算编造）；年、日都给了且不一样才算错。
 * - [请补充…] 占位符里的数字不参与核对（本来就是“还没确认”）。
 *
 * 已接受的局限：
 * - 中文数字金额（三千元）正则抓不到——模型实际输出阿拉伯数字，接受。
 * - extractFacts 存 "49.7万元" 时会丢掉“万”（存成 "49.7元"）：用户
 *   原话是 "49.7万元"、改写忠实写回 "49.7万元" 时，会因折算值
 *   497000 ≠ 49.7 被误判失败、回落到确定性文本。这是上游抽取的
 *   旧问题，不是本护栏引入的；回落文本本身仍正确，只是丢了这次改写。
 * - 从购买日推导出的日期（如“七日退货截止 2026年1月22日”）不在
 *   extracted 里，会判失败——按规则，改写只能用给定的事实，推导
 *   出的日期本就不该出现在摘要/话术里。
 */

const REWRITE_PLACEHOLDER_RE = /\[请补充[^\]]*\]/g;

/** “今天”按 Asia/Shanghai 取年份（服务器时区不一定是北京时间，统一 +08:00）。 */
function currentCSTYear() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.getUTCFullYear();
}

/**
 * 从文本里抽金额 token：{ raw, yuan }，yuan 为折合“元”的数值。
 * 认四种写法：3000元 / 49.7万元 / ¥3000 / 5万 / 3000块钱。
 *  bare “块”不认（“一块屏幕”里的 1 块不是金额）；多条正则按起止
 * 位置去重（如 "¥3000元"、"5万元" 只算一次）。
 */
function rewriteAmountTokens(text) {
  const patterns = [
    { re: /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万)?元/g, wan: 2 },
    { re: /[¥￥]\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万)?元?/g, wan: 2 },
    { re: /(\d+(?:,\d{3})*(?:\.\d+)?)\s*块钱/g, wan: 0 },
    // “5万”无“元”：后面跟量词（人/件/个…）时不算金额，如“2万人”“1万件”。
    { re: /(\d+(?:,\d{3})*(?:\.\d+)?)\s*万(?![元人件个名户家辆台套双只条张本次天月年])/g, wan: -1 },
  ];
  const found = [];
  for (const { re, wan } of patterns) {
    for (const m of String(text || '').matchAll(re)) {
      const num = Number(m[1].replace(/,/g, ''));
      if (!Number.isFinite(num)) continue;
      const isWan = wan === -1 || (wan > 0 && !!m[wan]);
      found.push({ raw: m[0], start: m.index, end: m.index + m[0].length, yuan: isWan ? num * 10000 : num });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let keptEnd = -1;
  for (const t of found) {
    if (t.start < keptEnd) continue; // 与已收的 token 重叠，算同一个
    out.push({ raw: t.raw, yuan: t.yuan });
    keptEnd = t.end;
  }
  return out;
}

/**
 * 从文本里抽日期 token：{ raw, year|null, month, day|null }。
 * 认 "2026年1月15日" / "2026年1月" / "2026-01-15" / "2026/01/15" /
 * "1月15日" / "今年11月" / "今年11月5日"（日可用“号”）。
 */
const REWRITE_DATE_RE = /(?:(?<y1>\d{4})年(?<m1>\d{1,2})月(?:(?<d1>\d{1,2})[日号])?|(?<y2>\d{4})-(?<m2>\d{1,2})-(?<d2>\d{1,2})|(?<y3>\d{4})\/(?<m3>\d{1,2})\/(?<d3>\d{1,2})|今年\s*(?<m4>\d{1,2})月(?:(?<d4>\d{1,2})[日号])?|(?<m5>\d{1,2})月(?<d5>\d{1,2})[日号])/g;

function rewriteDateTokens(text) {
  const out = [];
  for (const m of String(text || '').matchAll(REWRITE_DATE_RE)) {
    const g = m.groups || {};
    const year = g.y1 || g.y2 || g.y3 ? Number(g.y1 || g.y2 || g.y3) : (g.m4 ? currentCSTYear() : null);
    const month = Number(g.m1 || g.m2 || g.m3 || g.m4 || g.m5);
    const dayRaw = g.d1 || g.d2 || g.d3 || g.d4 || g.d5;
    out.push({ raw: m[0], year, month, day: dayRaw ? Number(dayRaw) : null });
  }
  return out;
}

/** 把 extracted 里的一条金额（"3000元" / "约2万元"）折算成“元”。解析不出返回 null。 */
function knownAmountYuan(entry) {
  const s = String(entry || '').replace(/^约/, '').trim();
  let m = s.match(/([\d,]+(?:\.\d+)?)\s*(万)?元/);
  if (!m) m = s.match(/([\d,]+(?:\.\d+)?)\s*(万)?/);
  if (!m) return null;
  const num = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  return m[2] ? num * 10000 : num;
}

/** 日期 token 与 extracted 里的一条日期是否对得上：年/日缺失的一方当通配。 */
function dateMatches(token, known) {
  if (token.year !== null && known.year !== null && token.year !== known.year) return false;
  if (token.month !== known.month) return false;
  if (token.day !== null && known.day !== null && token.day !== known.day) return false;
  return true;
}

/**
 * 核对改写文本里的金额/日期。返回 { passed, issues }，
 * issues 形如 { field: 'rewrite-amount' | 'rewrite-date', kind, value, message }。
 */
export function checkRewriteText({ text, extracted }) {
  const issues = [];
  const clean = String(text || '').replace(REWRITE_PLACEHOLDER_RE, '');
  const knownAmounts = (extracted?.amounts || []).map(knownAmountYuan).filter((v) => v !== null);
  const knownDates = (extracted?.dates || []).flatMap((d) => rewriteDateTokens(d));

  for (const t of rewriteAmountTokens(clean)) {
    if (!knownAmounts.some((k) => Math.abs(k - t.yuan) < 1e-9)) {
      issues.push({
        field: 'rewrite-amount',
        kind: 'amount',
        value: t.raw,
        message: `改写后的文本里出现金额 ${t.raw}，在你的描述里没出现过`,
      });
    }
  }
  for (const t of rewriteDateTokens(clean)) {
    if (!knownDates.some((k) => dateMatches(t, k))) {
      issues.push({
        field: 'rewrite-date',
        kind: 'date',
        value: t.raw,
        message: `改写后的文本里出现日期 ${t.raw}，在你的描述里没出现过`,
      });
    }
  }
  return { passed: issues.length === 0, issues };
}
