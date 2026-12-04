// 消费有解 · agent 工具注册表（第 8 项：agent 编排层）
//
// 只注册工具、不做规划：每个工具 = { name, description, input, run }。
// description 是给规划器（planner.js）看的中文说明，写清什么时候调这个工具。
// run 只调 server/lib/retrieval.js / server/supabase.js 里现成的代码，
// 不重写检索逻辑；失败时返回空结果、不让循环失败。
// ask_user / request_photo 不调外部数据，只返回提示文本。

import {
  buildInfoGaps,
  buildPlan,
  buildScripts,
  buildSolutions,
  legalByKey,
  lawValidity,
  rankCases,
  rankCommunityPosts,
  LAW_PICK_LIMIT,
} from '../retrieval.js';
import { getSupabaseClient, isSupabaseConfigured } from '../../supabase.js';
import { runSpecialist, SPECIALISTS } from './subagents.js';

/** 工具返回统一形状：summary 是 ≤200 字的 trace 摘要，data 是完整结果。 */
function ok(summary, data) {
  return { summary: String(summary || '').slice(0, 200), data };
}

/** 从 state 里已搜到的案例取法条（legalByKey），去重、上限 5 条。 */
function lawsFromTop(top) {
  const laws = [];
  const planLaws = [];
  const seen = new Set();
  for (const s of top || []) {
    for (const base of s.item.legalBases || []) {
      const law = legalByKey.get(`${base.law}__${base.article}`);
      if (!law || seen.has(law.id)) continue;
      seen.add(law.id);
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
  return { laws, planLaws };
}

/** 社区帖子：查 posts 表（moderation='visible'，最新 50 条），相似度取前 3 条。 */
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
    // 社区帖子只是参考：无帖子、未配置或查询失败都返回 []，绝不让循环失败。
    console.warn('[agent-tools] 社区帖子检索失败，返回空列表：', error?.message || error);
    return [];
  }
}

export const TOOLS = [
  {
    name: 'write_plan',
    description:
      '开始诊断前先列待办清单时调：按固定顺序列出查官方案例、查法条、看用户分享、备投诉材料、出诊断这几步，之后每完成一步就在清单上打勾。这是循环的第 1 步，调完再开始查案例。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.agentPlan) return state.toolResults.write_plan;
      const items = [
        { id: 'plan', label: '列出待办清单', tool: 'write_plan', done: true },
        { id: 'cases', label: '检索官方案例', tool: 'search_official_cases', done: false },
        { id: 'laws', label: '查找适用法条', tool: 'search_laws', done: false },
        { id: 'community', label: '看看用户分享', tool: 'search_community_posts', done: false },
        { id: 'material', label: '准备投诉材料', tool: 'generate_complaint_material', done: false },
        { id: 'finish', label: '出完整诊断', tool: 'finish', done: false },
      ];
      state.agentPlan = { items };
      const result = ok(
        '待办清单已列好：查官方案例 → 查法条 → 看用户分享 → 备投诉材料 → 出完整诊断，共 5 步。',
        items.map((i) => i.label),
      );
      state.toolResults.write_plan = result;
      return result;
    },
  },
  {
    name: 'search_official_cases',
    description:
      '当需要找与用户纠纷最像的官方案例时调：用多维度混合检索（hybrid-rerank）在 59 个官方案例库里找最相似的案例。用户刚描述完问题、还没查过案例时优先调这个；追问到新事实后也可以再调一次刷新匹配。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.search_official_cases) return state.toolResults.search_official_cases;
      const { ranked, metadataFilter } = rankCases(state.ctx, 'hybrid-rerank');
      const matched = ranked.filter((s) => s.similarity > 0);
      const top = matched.slice(0, 3);
      state.ranked = ranked;
      state.metadataFilter = metadataFilter;
      state.matched = matched;
      state.top = top;
      const data = top.map((s) => ({
        id: s.item.id,
        title: s.item.title,
        similarity: s.similarity,
        disputeFocus: s.item.disputeFocus,
        outcome: s.item.outcome,
      }));
      const result = ok(
        data.length
          ? `找到 ${data.length} 个相似官方案例，最像的是「${data[0].title}」（相似度 ${data[0].similarity} 分），争议焦点：${data[0].disputeFocus.replace(/。$/, '')}。`
          : '官方案例库里没有找到相似案例。',
        data,
      );
      state.toolResults.search_official_cases = result;
      return result;
    },
  },
  {
    name: 'search_laws',
    description:
      '当已经找到相似官方案例、需要知道适用哪条法律时调：从已搜到的案例 legalBases 取法条，只引用法条库里真实存在的条文并附有效性。没有先调 search_official_cases 时不要调这个。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.search_laws) return state.toolResults.search_laws;
      if (!state.top) await TOOL_MAP.get('search_official_cases').run(state);
      const { laws, planLaws } = lawsFromTop(state.top);
      state.laws = laws;
      state.planLaws = planLaws;
      const result = ok(
        laws.length
          ? `找到 ${laws.length} 条适用法条：${laws.map((l) => `《${l.lawShort}》${l.articleNo}`).join('、')}。`
          : '相似案例关联的法条未能在法条库对上。',
        laws,
      );
      state.toolResults.search_laws = result;
      return result;
    },
  },
  {
    name: 'search_community_posts',
    description:
      '当想看看其他用户有没有遇到过类似问题、分享过什么经验时调：检索社区用户分享的帖子（标注“用户分享，非官方，仅供参考”，只能当经验参考，不能当官方案例）。官方案例和法条查完之后再调；无帖子、未配置或查询失败时返回空列表，不影响继续诊断。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.search_community_posts) return state.toolResults.search_community_posts;
      const matches = await fetchCommunityMatches(state.mergedQuestion);
      state.communityMatches = matches;
      const result = ok(
        matches.length
          ? `找到 ${matches.length} 条相关用户分享：${matches.map((m) => `「${m.title}」`).join('、')}（用户分享，非官方，仅供参考）。`
          : '社区里没有找到相关的用户分享。',
        matches,
      );
      state.toolResults.search_community_posts = result;
      return result;
    },
  },
  {
    name: 'confirm_facts',
    description:
      '当事实已经够出诊断、且用户要求先核对事实时调：把已确认的事实清单（确定事实/用户陈述/AI推断）交给用户核对。调了这个工具循环就暂停，等用户确认后再继续；不要在事实不够时调它，也不要在用户没要求核对时调它。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.confirm_facts) return state.toolResults.confirm_facts;
      if (!state.top) await TOOL_MAP.get('search_official_cases').run(state);
      if (!state.planLaws) await TOOL_MAP.get('search_laws').run(state);
      const solutions = buildSolutions(state.ctx.extracted, state.ctx.focus);
      const scripts = buildScripts(state.ctx.extracted, state.ctx.focus);
      const plan = buildPlan(state.ctx, state.top, state.planLaws || [], solutions, scripts);
      state.factsToConfirm = plan.facts;
      const result = ok(
        `已整理 ${plan.facts.length} 条事实请用户核对：${plan.facts
          .map((f) => f.text)
          .join('；')
          .slice(0, 120)}。`,
        plan.facts,
      );
      state.toolResults.confirm_facts = result;
      return result;
    },
  },
  {
    name: 'delegate',
    description:
      '当某个子任务值得交给专家单独处理时调：委派给案例研究员（只找最像的案例并讲清异同）、法条研究员（只核对适用法条和有效性）、投诉撰写员（只按已核对的事实写投诉材料）。委派时传 args.specialist（case_researcher / law_researcher / complaint_writer）。投诉撰写员只有在事实已核对后才能委派；同一专家不重复委派。',
    input: {
      type: 'object',
      properties: { specialist: { type: 'string', enum: SPECIALISTS } },
      required: ['specialist'],
    },
    async run(state, args) {
      const specialist = args?.specialist;
      if (!SPECIALISTS.includes(specialist)) {
        return ok('未指定有效的专家类型（case_researcher / law_researcher / complaint_writer）。', null);
      }
      if (state.delegated.includes(specialist)) {
        return state.toolResults[`delegate:${specialist}`] || ok('该专家已委派过，结果已缓存。', null);
      }
      const result = await runSpecialist(specialist, state);
      state.delegated.push(specialist);
      state.toolResults[`delegate:${specialist}`] = result;
      return result;
    },
  },
  {
    name: 'ask_user',
    description:
      '当查完案例、检索证据也很弱（最相似案例和问题基本不沾边）、且问题里连金额、时间、商家说法都没有时才调：向用户追问 2–3 个最关键的问题。调了这个工具循环就暂停，等用户回答后再继续；只缺金额时不要调它——金额不影响出诊断，诊断里会标出来请用户补充；证据够强时不要调它；给了硬事实但找不到相似案例时也不要调它，如实说没找到、给通用步骤。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.ask_user) return state.toolResults.ask_user;
      const gaps = buildInfoGaps(state.ctx).slice(0, 3);
      const questions = gaps.map((g) => ({ question: g.question, why: g.why }));
      state.questions = questions;
      const result = ok(
        `需要向用户追问 ${questions.length} 个关键问题：${questions.map((q) => q.question).join('；')}`,
        questions,
      );
      state.toolResults.ask_user = result;
      return result;
    },
  },
  {
    name: 'generate_complaint_material',
    description:
      '当案例、法条、社区经验都查完、信息已够出完整诊断时调：按已确认的事实生成投诉材料的字段（投诉对象、时间、金额、事实、诉求、法条、证据清单），供最后生成投诉函用。这是出诊断前的最后一步准备，调完就可以 finish。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.generate_complaint_material) return state.toolResults.generate_complaint_material;
      if (!state.top) await TOOL_MAP.get('search_official_cases').run(state);
      if (!state.planLaws) await TOOL_MAP.get('search_laws').run(state);
      const solutions = buildSolutions(state.ctx.extracted, state.ctx.focus);
      const scripts = buildScripts(state.ctx.extracted, state.ctx.focus);
      const plan = buildPlan(state.ctx, state.top, state.planLaws || [], solutions, scripts);
      state.plan = plan;
      state.complaintMaterial = plan.complaintMaterial;
      const fields = plan.complaintMaterial.fields;
      const result = ok(
        `投诉材料字段已备好：时间 ${fields.time}、金额 ${fields.amount}、诉求 ${fields.demands.join('、')}、法条 ${fields.laws.join('、') || '无'}、证据 ${fields.evidence.length} 项。`,
        plan.complaintMaterial,
      );
      state.toolResults.generate_complaint_material = result;
      return result;
    },
  },
  {
    name: 'request_photo',
    description:
      '当案情靠照片更能说清时调：商品有瑕疵或损坏、单据或合同上有关键条款或金额、聊天记录截图能证明商家说法。只返回让用户拍照的提示文本，拍照和识别本身走前端已有的 /api/vision/analyze，识别出的事实会作为 history 再发回来。不要在纯文字已经能说清的案情里调它。',
    input: { type: 'object', properties: {}, required: [] },
    async run(state) {
      if (state.toolResults.request_photo) return state.toolResults.request_photo;
      const prompt =
        '拍张照片会更清楚：商品的瑕疵或损坏处、单据或合同的关键页、能证明商家说法的聊天记录截图都可以。拍完我会先认出照片里的商家、金额、日期和条款，再继续帮你分析。';
      state.photoPrompt = prompt;
      state.photoRequested = true;
      const result = ok('已请用户拍照补充证据（商品瑕疵、单据、合同或聊天记录），拍照识别走前端 /api/vision/analyze。', { prompt });
      state.toolResults.request_photo = result;
      return result;
    },
  },
];

export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));
export const TOOL_NAMES = TOOLS.map((t) => t.name);

/**
 * 按 state.called 把待办清单上的步骤打勾；finish 只有循环真正结束时才打勾。
 * 在 planner.js 里每次工具跑完后调用，trace 返回时清单就是最新状态。
 */
export function syncAgentPlan(state, finished = false) {
  if (!state.agentPlan) return;
  const called = new Set(state.called);
  for (const item of state.agentPlan.items) {
    if (item.tool === 'finish') item.done = finished;
    else if (called.has(item.tool)) item.done = true;
  }
}
