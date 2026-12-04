import express from 'express';
import {
  cases,
  legalByKey,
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
  rankCommunityPosts,
  LAW_PICK_LIMIT,
  MIN_SIMILARITY_TO_PRESENT,
} from '../lib/retrieval.js';
import { getSupabaseClient, getUserIdFromRequest, isSupabaseConfigured } from '../supabase.js';
import { checkRewriteText } from '../lib/agent/critic.js';
import { rerankWithLLM } from '../lib/llm-rerank.js';

const DISCLAIMER = '仅供参考，不构成法律意见。';

/** 可选大模型增强钩子：三个环境变量缺任一都不调用。只改写摘要与话术，不改写案例、法条与分数。 */
function modelConfig() {
  const apiKey = (process.env.LLM_API_KEY || '').trim();
  const baseUrl = (process.env.LLM_BASE_URL || '').trim();
  const model = (process.env.LLM_MODEL || '').trim();
  if (!apiKey || !baseUrl || !model) return { configured: false, model: null };
  return { configured: true, model, apiKey, baseUrl };
}

async function maybeRewriteWithModel(config, payload) {
  if (!config.configured) return { generated: false, summary: null, scripts: null, error: '' };
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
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
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`模型接口返回 ${response.status}`);
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    const parsed = JSON.parse(text);
    if (typeof parsed.summary !== 'string' || !Array.isArray(parsed.scripts)) {
      throw new Error('模型返回格式不符合要求');
    }
    const scripts = parsed.scripts
      .filter((s) => s && typeof s.scene === 'string' && typeof s.text === 'string')
      .slice(0, 3);
    if (!scripts.length) throw new Error('模型返回的话术为空');
    // Item 3：rewrite 护栏——与 agent.js 同款：改写后的摘要/话术里出现
    // 的金额、日期必须在用户给过的 extracted 里（或在 [请补充…] 占位
    // 符里），否则整段改写作废、回落到确定性摘要/话术（与 LLM 调用
    // 失败同一条回落路径，调用方按 rewrite.generated === false 处理）。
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
  } catch (error) {
    return { generated: false, summary: null, scripts: null, error: error instanceof Error ? error.message : '模型调用失败' };
  }
}

/* ================= 多轮对话：history 合并 ================= */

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

/**
 * 合并问题：本次 question 在前，history 里用户说过的话按原顺序拼在后面。
 * 超长时只保留 history 的尾部（最新的补充在最后，金额/日期以后出现的为准，
 * 截断不能把最新的事实截掉）。
 */
function buildMergedQuestion(question, historyUserContents) {
  if (!historyUserContents.length) return question;
  const merged = `${question}\n${historyUserContents.join('\n')}`;
  if (merged.length <= 4000) return merged;
  return `${question}\n${historyUserContents.join('\n').slice(-(4000 - question.length - 1))}`;
}

/**
 * 金额/日期以后出现的那条为准展示：按值在合并问题里最后一次出现的位置
 * 倒序排，让最晚出现的值排在第一位（下游 buildSolutions / buildScripts /
 * buildPlan 都取 amounts[0] / dates[0]，不用改它们）。
 */
function latestFirst(values, mergedQuestion) {
  return [...values].sort((a, b) => mergedQuestion.lastIndexOf(b) - mergedQuestion.lastIndexOf(a));
}

/* ================= 社区帖子检索 ================= */

/** 查 posts 表（moderation='visible'，最新 50 条），相似度取前 3 条 > 0 的。 */
async function fetchCommunityMatches(mergedQuestion) {
  if (!isSupabaseConfigured()) return [];
  try {
    const { data, error } = await getSupabaseClient()
      .from('posts')
      .select('id,title,body,category,amount_text,status,created_at,author_name')
      .eq('moderation', 'visible')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return rankCommunityPosts(mergedQuestion, data || [], 3).map(({ post, similarity }) => ({
      id: post.id,
      title: post.title || '',
      excerpt: String(post.body || '').slice(0, 120),
      link: `/posts/${post.id}`,
      authorName: String(post.author_name || '').trim() || '匿名用户',
      similarity: Math.round(similarity * 1000) / 1000,
      note: '用户分享，非官方，仅供参考',
    }));
  } catch (error) {
    // 社区帖子只是参考：无帖子、未配置或查询失败都返回 []，绝不让分析失败。
    console.warn('[analyze] 社区帖子检索失败，返回空列表：', error?.message || error);
    return [];
  }
}

const router = express.Router();

router.post('/', async (req, res) => {
  const startedAt = Date.now();
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  const categoryKey = typeof req.body?.categoryKey === 'string' ? req.body.categoryKey.trim() : '';
  if (!question) {
    return res.status(400).json({ error: 'INVALID_QUESTION', message: '请先描述你遇到的问题。' });
  }
  if (question.length > 800) {
    return res.status(400).json({ error: 'INVALID_QUESTION', message: '问题描述请控制在 800 字以内。' });
  }

  // 多轮对话：history 里用户说过的话拼到本次问题后面做抽取和检索；
  // history 为空时 mergedQuestion === question，行为与原来完全一致。
  const historyUserContents = parseHistoryUserContents(req.body);
  const mergedQuestion = buildMergedQuestion(question, historyUserContents);

  // ---- 门禁：/api/analyze 必须登录（Bearer Supabase JWT）----
  // Supabase 未配置时放行并 console.warn：开发回落，本地无环境变量也能跑；
  // 生产环境 Supabase 已配置，门禁生效。AI 免费（登录后直接用，不限次数）。
  const supabaseConfigured = isSupabaseConfigured();
  let userId = '';
  if (supabaseConfigured) {
    userId = await getUserIdFromRequest(req);
    if (!userId) {
      return res.status(401).json({ error: 'NOT_LOGGED_IN', message: '请先登录再使用 AI 诊断' });
    }
  } else {
    console.warn('[analyze] Supabase 未配置，开发回落：/api/analyze 门禁放行（生产环境 Supabase 已配置、门禁生效）。');
  }

  // 查询上下文 + 多维度混合检索（hybrid+rerank，见 server/lib/retrieval.js）。
  // 注意：抽取和检索都用合并问题；金额/日期以后出现的那条排在第一位展示。
  const ctx = buildQueryContext(mergedQuestion, categoryKey || '');
  ctx.extracted = {
    ...ctx.extracted,
    amounts: latestFirst(ctx.extracted.amounts, mergedQuestion),
    dates: latestFirst(ctx.extracted.dates, mergedQuestion),
  };
  const { ranked, metadataFilter } = rankCases(ctx, 'hybrid-rerank');
  let matched = ranked.filter((s) => s.similarity > 0);
  let top = matched.slice(0, 3);
  const { category, focus, focusKeywords, extracted } = ctx;

  // 社区帖子：只作参考，失败/无帖子时为 []，不影响分析。
  const communityMatches = await fetchCommunityMatches(mergedQuestion);

  // v9.3：信息太薄不下结论。没有纠纷实质（焦点未明确、无金额/日期/
  // 商家说法、最好匹配分也很低）时，不出方案、不配案例，先追问三句
  // 实在话；等用户补了事实，下一次请求再正常出方案。
  const model = modelConfig();
  const topSimilarity = top[0]?.similarity ?? 0;
  const hasHardFacts =
    extracted.amounts.length > 0 || extracted.dates.length > 0 || extracted.merchantClaims.length > 0;
  const channels = [
    { name: '商家/品牌官方客服', level: '首选', desc: '先与销售方或品牌官方沟通，要求书面处理依据；保留工单号与沟通记录。' },
    { name: '12315 平台', level: '推荐', desc: '市场监管部门的投诉举报渠道，可在线提交投诉并附证据。' },
    { name: '消费者协会', level: '备选', desc: '可申请消费纠纷调解，适合需要第三方介入但暂不走诉讼的情况。' },
    { name: '人民法院', level: '最后', desc: '调解不成时可考虑诉讼；是否起诉请结合争议金额与证据情况自行判断。' },
  ];
  if (focus === '未明确，需补充信息' && !hasHardFacts && topSimilarity < 20) {
    // 信息太薄不下结论，先追问三句实在话；不扣费、不拦追问。
    return res.json({
      needsMoreInfo: true,
      question,
      headline: '先说清楚发生了什么',
      focus,
      focusKeywords,
      category: category.category,
      categorySource: category.source,
      suggestedCategory: category.suggestedCategory,
      extracted,
      summary:
        '先告诉我三句，我就能帮你断：哪家店、发生了什么、一共花了多少钱？比如“楼下健身房让我办了卡，充了3000块，现在不给退”。',
      summaryModelGenerated: false,
      similarCases: [],
      laws: [],
      lawsNote: '',
      lawsValidity: { verified: 0, pending: 0, total: 0 },
      validityWarnings: [],
      solutions: [],
      scripts: [],
      risks: [],
      evidenceList: [],
      evidenceSourceCaseId: null,
      infoGaps: [
        { question: '你是在哪家店消费的？', why: '要知道找谁负责。' },
        { question: '发生了什么事？', why: '事情经过决定这是什么纠纷。' },
        { question: '一共花了多少钱，什么时候的事？', why: '金额和时间决定能要回多少、走哪条路。' },
      ],
      plan: { facts: [], confidence: null, actions: [] },
      channels,
      retrieval: {
        candidates: cases.length,
        matched: matched.length,
        returned: 0,
        algorithm: 'hybrid-rerank',
        weights: FUSED_WEIGHTS,
        metadataFilter,
        dimensions: ['text', 'focus', 'legal', 'outcome', 'keyword'],
      },
      model: { configured: model.configured, model: model.configured ? model.model : null, generated: false, error: '' },
      elapsedMs: Date.now() - startedAt,
      disclaimer: DISCLAIMER,
      communityMatches,
    });
  }

  // Batch E · Item 7：LLM listwise rerank（有条件触发，fail-open）。
  // 在 rankCases 之后、取 top-3 用之前重排：只在 top-1/top-2 分差小
  // 或 top-1 接近呈现阈值时才调一次 LLM；未触发/失败时 top 保持融合
  // 顺序（rerank.ranked 原样返回）。法条、摘要、方案都在下面按重排
  // 后的 top 算，所以 rerank 必须发生在这里、similarCases 映射之前。
  const rerank = await rerankWithLLM({ question: mergedQuestion, ranked, model });
  matched = rerank.ranked.filter((s) => s.similarity > 0);
  top = matched.slice(0, 3);

  const similarCases = top.map((s) => ({
    id: s.item.id,
    title: s.item.title,
    similarity: s.similarity,
    fusedScore: s.similarity,
    llmRelevance: s.llmRelevance ?? null,
    blendedScore: s.blendedScore ?? null,
    scoreBreakdown: s.scoreBreakdown,
    // 四维分量（0–1）：text 文本 / focus 争议焦点 / legal 法律关系 / outcome 处理结果。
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

  // 适用法条：只引用相似案例 legalBases 能在法条库对上的条文，按案例顺序去重。
  // 每条法条附有效性（施行日期/修订版本/有效状态），待核实条文单独 flag，不静默引用。
  const laws = [];
  const planLaws = [];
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
  // 说成“最接近”（见 agent.js 同款注释）。候选列表照常返回（带分数可见）。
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
  // 新法律技能（霸王条款 / 维权时效）：与 /api/agent 同款，确定性步骤追加进应对步骤。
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

  // 信息缺口（Module A）与结构化维权方案（Module B）：只用资料库真实内容。
  const infoGaps = buildInfoGaps(ctx);
  const plan = buildPlan(ctx, top, planLaws, solutions, scripts);

  const topCase = top[0]?.item ?? null;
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
  });
  let finalSummary = summary;
  let finalScripts = scripts;
  let summaryModelGenerated = false;
  if (rewrite.generated) {
    finalSummary = rewrite.summary;
    summaryModelGenerated = true;
    finalScripts = rewrite.scripts.map((s) => ({ ...s, modelGenerated: true }));
  }

  return res.json({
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
      metadataFilter,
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
  });
});

export default router;
