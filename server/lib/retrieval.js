/**
 * 消费有解 · 多维度混合检索（RAG 升级，2026-11-19）
 *
 * 纯 JS、零外部依赖、零 API Key。server/routes/analyze.js 与
 * scripts/eval-rag.mjs 共用同一份实现，保证评测测的是线上真实代码。
 *
 * == 检索维度（每维 0–1，融合后 0–100 分）==
 * - text（文本相似度）：字符 bigram TF-IDF 余弦，文档 = 案例标题+事实+争议焦点。
 * - focus（争议焦点相似度）：Jaccard(查询标签 ∪ {查询类别}, 案例标签 ∪ {案例类别})。
 * - legal（法律关系相似度）：Overlap 系数 |推断法条 ∩ 案例法条| / min(两集合大小)。
 *   推断法条 = 标签/类别相关的法条（legal.json 的 tags 与 categories.json 的 legalIds）。
 * - outcome（处理结果相似度）：Jaccard(查询诉求类型, 案例结果类型)。结果类型由
 *   案例 outcome 文本按 OUTCOME_KEYWORDS 显式映射得出，映射表见下。
 * - keyword（旧版关键词分）：类别 30 + 场景标签 12/个（上限 36）+ 关键词（上限 34），
 *   保留为可审计的对照分量，不再是唯一排名依据。
 *
 * == 融合权重（hybrid+rerank，线上生产算法）==
 *   fused = 0.30*keyword + 0.25*text*100 + 0.25*focus*100
 *         + 0.10*legal*100 + 0.10*outcome*100  (+2 地区同域加分，上限 100)
 * 消融对照：
 *   keyword-only = 旧分；tfidf-only = text*100；
 *   hybrid = 0.40*keyword + 0.30*text*100 + 0.30*focus*100（无法律/结果维）。
 *
 * == 元数据过滤 ==
 * - 显式 categoryKey（用户在界面上明确选了类别）时，只在该类别内检索；
 *   仅从关键词推断出的类别不做硬过滤，只参与 focus 维打分。
 * - 查询中明确提到省份/直辖市且与案例 region 一致时，融合分 +2（同域加分）。
 *
 * == 诚实性规则 ==
 * - 相似度高不等于法律事实相同：focus/legal/outcome 三维就是为此而设；
 *   任何一维为 0 都会拉低融合分，纯文本撞词的案例排不上去。
 * - 法条只引用 legal.json 里真实存在的条文；有效性见 legal.json 的
 *   validityStatus（有效/待核实），待核实条文在响应里单独 flag。
 * - 不编造案例、法条、金额、日期；抽不到的信息进 infoGaps，不写占位数字。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIBRARY_DIR = path.join(HERE, '..', '..', 'kb', 'library');
const TAXONOMY_FILE = path.join(HERE, '..', '..', 'kb', 'data', 'taxonomy.json');

function loadJson(file) {
  return JSON.parse(readFileSync(path.join(LIBRARY_DIR, file), 'utf8'));
}

export const cases = loadJson('cases.json');
export const legal = loadJson('legal.json');
export const categories = loadJson('categories.json');
export const guides = loadJson('guides.json');

let tagNames = new Map();
try {
  const taxonomy = JSON.parse(readFileSync(TAXONOMY_FILE, 'utf8'));
  tagNames = new Map((taxonomy.categories ?? []).map((c) => [c.id, c.name]));
} catch {
  tagNames = new Map();
}
export const tagName = (tag) => tagNames.get(tag) ?? tag;

export const legalByKey = new Map(legal.map((l) => [`${l.lawName}__${l.articleNo}`, l]));
export const legalById = new Map(legal.map((l) => [l.id, l]));
export const categoryByKey = new Map(categories.map((c) => [c.key, c]));

/** 旧版关键词计分（总分 100），保留为可审计的对照分量。 */
export const SCORE = { category: 30, tagEach: 12, tagCap: 36, mapKeywordEach: 5, tokenEach: 2, keywordCap: 34 };

/**
 * 一次诊断最多引用几条法条（从最相似的 3 个案例的 legalBases 里按排名顺序取）。
 * 2026-11-26 由 5 改到 8：实测 40 题集上，5 条会把第 3 个案例的法条截掉
 * （比如第 1 个案例占 3 条、第 2 个占 2 条，第 3 个一条都进不来），
 * 法条召回上限只有 0.827；8 条时第 3 个案例的法条也能进来，上限 0.900，
 * 且没有一题变差。法条只引用法条库里真实存在的条文，数量仍可控。
 */
export const LAW_PICK_LIMIT = 8;

/**
 * 摘要里把第一名案例说成“最接近”的最低相似度。
 * 实测：40 题评测集上真实匹配的第一名最低 4.7 分（RAG-037），而无关
 * 噪声一般 ≤2.8 分（比如照片与诉求对不上时随手撞上的案例约 0.8 分）。
 * 低于这个数时只返回带分数的候选列表，不在摘要/标题里说它“最接近”。
 */
export const MIN_SIMILARITY_TO_PRESENT = 4;

/** 生产融合权重（四维 + 旧分），权重和为 1。 */
export const FUSED_WEIGHTS = { keyword: 0.3, text: 0.25, focus: 0.25, legal: 0.1, outcome: 0.1 };
/** hybrid（无重排序）权重。 */
export const HYBRID_WEIGHTS = { keyword: 0.4, text: 0.3, focus: 0.3 };
/** 同域（查询提到省份且案例同省）加分，上限 100 分。 */
export const REGION_BONUS = 2;

/** 类别关键词：问题里出现即计为该类别的证据。 */
export const CATEGORY_KEYWORDS = {
  digital: ['笔记本', '电脑', '显示器', '电视', '手机', '平板', '耳机', '音箱', '冰箱', '空调', '洗衣机', '家电', '屏幕', '数码', '相机', '智能手表', '扫地机', '打印机', '硒鼓'],
  prepaid: ['健身房', '健身', '私教', '瑜伽', '美容院', '美甲', '预付', '充值', '办卡', '年卡', '储值', '课时费', '会员卡', '购物APP', 'APP'],
  education: ['培训', '课程', '考研', '驾校', '早教', '补习', '网课', '学费', '先学后付'],
  food: ['外卖', '食品', '异物', '餐厅', '饭菜', '奶茶', '过期', '变质', '发霉', '榴莲', '水果', '饭店', '吃出', '糖果', '瘦身', '减肥'],
  travel: ['酒店', '机票', '旅游', '民宿', '行程', '婚宴', '预订', '订房', '火车票', '跟团游'],
  auto: ['汽车', '电动车', '电动自行车', '4S', '修车', '买车', '交车'],
  apparel: ['衣服', '服装', '鞋子', '护肤', '化妆品', '塑身衣', '运动鞋', '鞋'],
  home: ['装修', '家具', '家装', '地板', '橱柜'],
  other: [],
};

/** 场景标签关键词：问题里出现即推断出该场景标签。 */
export const TAG_KEYWORDS = {
  online_shopping: ['网购', '淘宝', '京东', '拼多多', '电商', '平台购买', '下单', '闲鱼'],
  appliance_digital: ['屏幕', '显示器', '电视', '笔记本', '电脑', '手机', '家电', '电器', '打印机', '硒鼓', '干衣机'],
  prepaid: ['预付', '充值', '办卡', '年卡', '课时', '储值', '会员卡'],
  food_safety: ['异物', '过期', '变质', '发霉', '食品', '外卖', '吃出', '违禁', '禁添', '糖果'],
  delivery_logistics: ['快递', '物流', '签收', '送货', '运输', '配送'],
  format_contract: ['霸王条款', '格式条款', '不退不换', '违约金', '只修不换', '概不负责', '不予退换', '最终解释权'],
  product_defect: ['质量', '瑕疵', '缺陷', '故障', '损坏', '断裂', '竖线', '气泡', '屏裂', '裂屏', '裂纹', '假货', '侵权'],
  education: ['培训', '课程', '学费', '上课'],
  travel_hotel: ['酒店', '旅游', '机票', '行程', '预订', '订房', '旅拍'],
  health_beauty: ['美容', '美甲', '健身', '医美', '修脚', '塑形', '瑜伽'],
  auto: ['汽车', '电动车', '4S', '修车'],
  safety: ['受伤', '摔伤', '安全', '砸伤', '烫伤'],
  minor: ['未成年', '孩子', '幼童', '学生', '小孩'],
  elderly: ['老人', '老年', '父母'],
  pet: ['宠物', '犬', '猫'],
  dating_housekeeping: ['婚恋', '相亲', '家政', '保姆'],
  subscription: ['订阅', '自动续费', '续费', '会员扣费', '扣费'],
  livestream: ['直播', '主播', '带货'],
  algorithm_pricing: ['杀熟', '大数据', '差别定价'],
  privacy_marketing: ['骚扰', '隐私', '泄露', '推销电话', '照片', '肖像'],
};

/** 争议焦点推断规则（按顺序，首个命中为准）。 */
export const FOCUS_RULES = [
  { keywords: ['跑路', '停业', '关门', '失联', '倒闭'], focus: '经营者停业跑路，预付费用退还' },
  { keywords: ['异物', '过期', '变质', '发霉', '违禁', '禁添'], focus: '食品安全：异物 / 过期食品赔偿' },
  { keywords: ['定金', '订金'], focus: '定金与订金：合同解除与返还' },
  { keywords: ['肖像'], focus: '肖像权 / 人格权侵害' },
  { keywords: ['欺诈', '虚假宣传', '货不对板', '假货', '五星', '星级', '图片不符', '与宣传不符', '侵权'], focus: '虚假宣传 / 欺诈' },
  { keywords: ['霸王条款', '格式条款', '不退不换', '违约金', '只修不换'], focus: '格式条款效力（霸王条款）' },
  { keywords: ['保修', '拒保', '人为损坏', '三包', '不给修', '拒绝维修', '拒绝保修'], focus: '三包责任 / 售后拒保' },
  { keywords: ['退费', '退款', '退钱', '退课', '退卡', '退回预付款', '不给退', '不退'], focus: '退费 / 预付费用返还' },
  { keywords: ['质量', '瑕疵', '故障', '损坏', '竖线', '气泡', '断裂', '裂纹'], focus: '商品质量瑕疵 / 售后责任' },
  { keywords: ['受伤', '摔伤', '安全保障'], focus: '经营场所安全保障 / 人身损害' },
];

/**
 * 处理结果类型映射（显式规则，由案例 outcome / compensationRange 文本推导）。
 * 一个案例可同时属于多类（如“调解后退还” = mediation + refund）。
 */
export const OUTCOME_KEYWORDS = {
  refund: ['退款', '退还', '退回', '退费', '返还', '全额退款', '退货退款', '退课', '退卡'],
  replacement: ['换新', '换货', '更换', '免费换', '退换'],
  compensation: ['赔偿', '补偿', '赔付', '挽回损失'],
  penalty: ['罚款', '罚没', '没收', '责令', '立案调查', '行政处罚', '移送'],
  mediation: ['调解', '和解', '协商', '达成协议'],
  judgment: ['判决', '裁定', '法院判', '一审', '二审', '支持诉讼'],
  rectification: ['整改', '责令改正', '删除条款'],
  referral: ['移送公安', '刑事侦查', '涉嫌犯罪'],
};

/** 查询诉求类型推断（只从用户原话关键词推断，推断不出即为空集）。 */
export const QUERY_OUTCOME_KEYWORDS = {
  refund: ['退', '退款', '退钱', '退费', '退课', '退卡', '还钱'],
  replacement: ['换', '换货', '换新', '换一个'],
  compensation: ['赔', '赔偿', '补偿', '赔钱'],
  penalty: ['罚', '举报', '查处', '投诉商家'],
};

/** 案例库里出现过的地区（用于同域加分，只匹配这些全称）。 */
export const REGION_NAMES = ['广东', '山东', '重庆', '江苏', '浙江', '北京', '上海', '陕西', '湖北', '四川', '安徽', '海南'];

/** TF-IDF 停用 bigram（通用词，不携带区分信息）。 */
const STOP_BIGRAMS = new Set([
  '消费', '费者', '者权', '权益', '怎么', '么办', '如何', '可以', '是否',
  '哪些', '什么', '这个', '那个', '问题', '情况', '进行', '要求', '相关',
  '我的', '我们', '他们', '就是', '然后', '但是', '因为', '所以', '如果',
  '一个', '这种', '这样', '那样', '现在', '当时', '后来', '一直', '已经',
]);

/** 简单中文切分：按标点、空白与常见分隔符切词，保留长度 ≥ 2 的词。 */
export function tokenize(text) {
  return text
    .split(/[^0-9A-Za-z\u4e00-\u9fa5]+/g)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export function matchedKeywords(text, keywords) {
  return keywords.filter((k) => text.includes(k));
}

/** 字符 bigram 分词（中文串取相邻字对，ASCII 串取小写词），用于 TF-IDF。 */
export function bigramTokens(text) {
  const out = [];
  for (const run of text.match(/[\u4e00-\u9fa5]+/g) ?? []) {
    for (let i = 0; i + 1 < run.length; i++) {
      const bg = run.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(bg)) out.push(bg);
    }
  }
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (w.length >= 2) out.push(w);
  }
  return out;
}

/** TF-IDF 索引：启动时从 59 个案例一次性建好，查询只做向量余弦。 */
export function buildTfidfIndex(docs) {
  const n = docs.length;
  const df = new Map();
  const docTokens = docs.map((d) => {
    const toks = bigramTokens(d);
    for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
    return toks;
  });
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log((n + 1) / (d + 1)) + 1);
  const vectors = docTokens.map((toks) => {
    const counts = new Map();
    for (const t of toks) counts.set(t, (counts.get(t) ?? 0) + 1);
    const vec = new Map();
    let normSq = 0;
    for (const [t, c] of counts) {
      const w = (1 + Math.log(c)) * (idf.get(t) ?? 0);
      vec.set(t, w);
      normSq += w * w;
    }
    return { vec, norm: Math.sqrt(normSq) || 1 };
  });
  return { idf, vectors };
}

export function tfidfVector(text, idf) {
  const counts = new Map();
  for (const t of bigramTokens(text)) counts.set(t, (counts.get(t) ?? 0) + 1);
  const vec = new Map();
  let normSq = 0;
  for (const [t, c] of counts) {
    const w = (1 + Math.log(c)) * (idf.get(t) ?? Math.log(38) + 1);
    vec.set(t, w);
    normSq += w * w;
  }
  return { vec, norm: Math.sqrt(normSq) || 1 };
}

export function cosine(a, b) {
  let dot = 0;
  const [small, large] = a.vec.size <= b.vec.size ? [a, b] : [b, a];
  for (const [t, w] of small.vec) {
    const w2 = large.vec.get(t);
    if (w2) dot += w * w2;
  }
  return dot / (a.norm * b.norm);
}

/**
 * 社区帖子相似度（纯函数，供 server/routes/analyze.js 用；不碰 rankCases、
 * FUSED_WEIGHTS 与任何案例打分逻辑，RAG 评测不受影响）。
 *
 * 向量由 tokenize() 的词 + bigramTokens() 的字 bigram 共同构成，再走上面的
 * cosine()：只用 tokenize() 的话，连续中文（无空格）会被切成一整个长词，
 * 问题与帖子几乎撞不上词、相似度恒为 0；补 bigram 是为了让中文能按字对
 * 匹配到。帖子文本 = 标题 + 正文。
 */
export function communityTextVector(text) {
  const counts = new Map();
  for (const t of [...tokenize(text), ...bigramTokens(text)]) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const vec = new Map();
  let normSq = 0;
  for (const [t, c] of counts) {
    const w = 1 + Math.log(c);
    vec.set(t, w);
    normSq += w * w;
  }
  return { vec, norm: Math.sqrt(normSq) || 1 };
}

/** 单条社区帖与问题的相似度（0–1）；任一为空返回 0。 */
export function communityPostSimilarity(question, post) {
  const doc = `${post?.title ?? ''} ${post?.body ?? ''}`;
  if (!String(question ?? '').trim() || !doc.trim()) return 0;
  return cosine(communityTextVector(String(question)), communityTextVector(doc));
}

/** 对一批社区帖按相似度排序，取前 limit 条相似度 > 0 的（返回 { post, similarity }）。 */
export function rankCommunityPosts(question, posts, limit = 3) {
  if (!String(question ?? '').trim() || !Array.isArray(posts)) return [];
  return posts
    .map((post) => ({ post, similarity: communityPostSimilarity(question, post) }))
    .filter((s) => s.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, Math.max(0, limit || 3));
}

/** 案例文档文本：标题 + 事实 + 争议焦点。 */
export function caseDocText(item) {
  return `${item.title} ${item.facts} ${item.disputeFocus}`;
}

export const tfidfIndex = buildTfidfIndex(cases.map(caseDocText));

/** 从问题中抽取真实信息：金额、日期、商家说法。抽不到就返回空数组，绝不编造。 */
export function extractFacts(question) {
  const amounts = [];
  for (const m of question.matchAll(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*元/g)) {
    const value = `${m[1].replace(/,/g, '')}元`;
    if (!amounts.includes(value)) amounts.push(value);
  }
  for (const m of question.matchAll(/[¥￥]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/g)) {
    const value = `${m[1].replace(/,/g, '')}元`;
    if (!amounts.includes(value)) amounts.push(value);
  }
  // 口语“3000块钱”：只认“块钱”连写，避免“一块屏幕”误判为金额。
  for (const m of question.matchAll(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*块钱/g)) {
    const value = `${m[1].replace(/,/g, '')}元`;
    if (!amounts.includes(value)) amounts.push(value);
  }
  // 口语“3000块”：只认两位数以上（“一块屏幕”里的 1 块不算金额）。
  for (const m of question.matchAll(/(\d{2,}(?:,\d{3})*(?:\.\d+)?)\s*块(?!钱)/g)) {
    const value = `${m[1].replace(/,/g, '')}元`;
    if (!amounts.includes(value)) amounts.push(value);
  }
  // 口语金额如“2万多”：只记为约数，不写成精确金额。
  for (const m of question.matchAll(/(\d+(?:\.\d+)?)\s*万\s*(?:元|多|余)?/g)) {
    const value = `约${m[1]}万元`;
    if (!amounts.includes(value)) amounts.push(value);
  }
  const dates = [];
  for (const m of question.matchAll(/(\d{4}年\d{1,2}月(?:\d{1,2}日)?|\d{1,2}月\d{1,2}日|今年\s*\d{1,2}月)/g)) {
    const value = m[1].replace(/\s+/g, '');
    if (!dates.includes(value)) dates.push(value);
  }
  const merchantClaims = [];
  // 按逗号也切分，避免整段无标点的问题描述被整体当成一句商家说法。
  // “商家说法”须有明确的拒绝词，或“称/表示/只”这类弱词配上商家主体
  // 才算：单一个“表示/称/只”太宽泛——课本里“BEFORE 则表示……”也会
  // 被当成商家原话（2026-11-26 用户手机实测：触发器课本照片被认成
  // 商家说法，导致该追问的不追问、没事实的说成“已有关键事实”）。
  const MERCHANT_STRONG = /拒|不给|不退|不赔|不换|说是/;
  const MERCHANT_WEAK = /称|表示|只/;
  const MERCHANT_SUBJECT = /商家|客服|店家|老板|平台|销售|导购|售后|对方|店/;
  for (const sentence of question.split(/[。！？；，、\n]+/)) {
    const s = sentence.trim();
    if (s.length < 4 || s.length > 60) continue;
    const isClaim = MERCHANT_STRONG.test(s) || (MERCHANT_WEAK.test(s) && MERCHANT_SUBJECT.test(s));
    if (isClaim && !merchantClaims.includes(s)) {
      merchantClaims.push(s);
    }
    if (merchantClaims.length >= 2) break;
  }
  const missing = [];
  if (!amounts.length) missing.push('购买金额');
  if (!dates.length) missing.push('购买/发生日期');
  if (!merchantClaims.length) missing.push('商家原话');
  return { amounts, dates, merchantClaims, missing };
}

export function detectCategory(question, categoryKey) {
  const scores = new Map();
  for (const [key, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    const hits = matchedKeywords(question, keywords);
    if (hits.length) scores.set(key, { hits, count: hits.length });
  }
  // 同分时按最长命中关键词长度破平：更具体的词（商品名）比泛指的词（场所名）
  // 更可信，例如“塑身衣”（3 字）胜过“美甲”（2 字），避免按表内顺序武断取胜。
  const longestHit = (entry) => Math.max(...entry[1].hits.map((h) => h.length));
  const ranked = [...scores.entries()].sort(
    (a, b) => b[1].count - a[1].count || longestHit(b) - longestHit(a),
  );
  // 用户在界面上明确选过类别时，仅在关键词无胜出者时才用它兜底，不覆盖关键词判断。
  if (categoryKey && categoryByKey.has(categoryKey) && !ranked.length) {
    return {
      category: { key: categoryKey, name: categoryByKey.get(categoryKey).name },
      source: 'categoryKey',
      suggestedCategory: null,
      keywordHits: [],
    };
  }
  if (!ranked.length) {
    return { category: { key: null, name: '未确定' }, source: 'unmatched', suggestedCategory: null, keywordHits: [] };
  }
  const [bestKey, best] = ranked[0];
  // 关键词有多个类别同分时，用户所选类别优先；否则取首个。
  let winner = bestKey;
  if (ranked.length > 1 && ranked[1][1].count === best.count && categoryKey && scores.has(categoryKey)) {
    winner = categoryKey;
  }
  const suggested = ranked.length > 1 && winner !== ranked[0][0]
    ? { key: ranked[0][0], name: categoryByKey.get(ranked[0][0])?.name ?? ranked[0][0] }
    : null;
  return {
    category: { key: winner, name: categoryByKey.get(winner)?.name ?? winner },
    source: 'keyword',
    suggestedCategory: suggested,
    keywordHits: best.hits,
  };
}

export function detectTags(question) {
  const tags = [];
  for (const [tag, keywords] of Object.entries(TAG_KEYWORDS)) {
    const hits = matchedKeywords(question, keywords);
    if (hits.length) tags.push({ tag, hits });
  }
  // “照片”单独命中 privacy_marketing 时不算：它只是“这是一张图”
  // （比如拍照识别的描述“一X的照片”），不是肖像被滥用；只有同时出现
  // 滥用语境词（见 PORTRAIT_MISUSE_WORDS）才保留这次命中。其他词命中
  // （隐私/泄露/肖像……）时不受影响。
  const pm = tags.find((t) => t.tag === 'privacy_marketing');
  if (
    pm
    && pm.hits.length === 1
    && pm.hits[0] === '照片'
    && !PORTRAIT_MISUSE_WORDS.some((w) => question.includes(w))
  ) {
    tags.splice(tags.indexOf(pm), 1);
  }
  return tags;
}

export function detectFocus(question) {
  for (const rule of FOCUS_RULES) {
    const hits = matchedKeywords(question, rule.keywords);
    if (hits.length) return { focus: rule.focus, keywords: hits };
  }
  return { focus: '未明确，需补充信息', keywords: [] };
}

/** 查询中提到的地区（只认案例库里出现过的省/直辖市全称）。 */
export function detectRegion(question) {
  for (const r of REGION_NAMES) {
    if (question.includes(r)) return r;
  }
  return null;
}

/** 由 outcome / compensationRange 文本按显式映射推导案例的处理结果类型集合。 */
export function outcomeTypesOf(item) {
  const text = `${item.outcome} ${item.compensationRange ?? ''}`;
  const types = new Set();
  for (const [type, keywords] of Object.entries(OUTCOME_KEYWORDS)) {
    if (keywords.some((k) => text.includes(k))) types.add(type);
  }
  return types;
}

/** 由用户原话推断诉求类型集合；推断不出即为空集（该维不参与打分，记 0）。 */
export function queryOutcomeTypes(question) {
  const types = new Set();
  for (const [type, keywords] of Object.entries(QUERY_OUTCOME_KEYWORDS)) {
    if (keywords.some((k) => question.includes(k))) types.add(type);
  }
  return types;
}

/**
 * 由查询推断相关法条：标签相关法条（legal.json 的 tags 与查询标签相交）+
 * 类别相关法条（categories.json 的 legalIds）。返回按交集数排序的法条 id 列表。
 */
export function inferLawIds(inferredTags, categoryKey) {
  const tagSet = new Set(inferredTags.map((t) => t.tag));
  const catLegal = new Set(categoryKey && categoryByKey.has(categoryKey) ? categoryByKey.get(categoryKey).legalIds ?? [] : []);
  const scored = [];
  for (const law of legal) {
    const tagHits = law.tags.filter((t) => tagSet.has(t)).length;
    const inCat = catLegal.has(law.id) ? 1 : 0;
    const score = tagHits * 2 + inCat;
    if (score > 0) scored.push({ id: law.id, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.id);
}

/** 案例 legalBases 转法条 id 集合（对不上库的条文不计入，绝不编造 id）。 */
export function caseLawIds(item) {
  const ids = new Set();
  for (const base of item.legalBases ?? []) {
    const law = legalByKey.get(`${base.law}__${base.article}`);
    if (law) ids.add(law.id);
  }
  return ids;
}

export function jaccard(a, b) {
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function overlapCoeff(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}

/** 旧版关键词计分（verbatim 保留）：类别 30 + 标签 12/个（上限 36）+ 关键词（上限 34）。 */
export function scoreKeyword(item, question, tokens, categoryKey, inferredTags) {
  const haystack = `${item.title} ${item.facts} ${item.disputeFocus}`;
  const categoryScore = categoryKey && item.category.key === categoryKey ? SCORE.category : 0;
  const sharedTags = item.scenarioTags.filter((t) => inferredTags.some((x) => x.tag === t));
  const tagScore = Math.min(SCORE.tagCap, sharedTags.length * SCORE.tagEach);
  const mapKeywords = [...new Set(inferredTags.flatMap((x) => x.hits))];
  const mapHits = mapKeywords.filter((k) => haystack.includes(k));
  const tokenHits = tokens.filter((t) => haystack.includes(t) && !mapKeywords.includes(t));
  const keywordScore = Math.min(
    SCORE.keywordCap,
    mapHits.length * SCORE.mapKeywordEach + tokenHits.length * SCORE.tokenEach,
  );
  const total = Math.min(100, categoryScore + tagScore + keywordScore);
  return {
    item,
    scoreBreakdown: { category: categoryScore, tag: tagScore, keyword: keywordScore, total },
    similarity: total,
    sharedTags,
    mapHits,
    tokenHits,
  };
}

/** 四维打分（每维 0–1）：text / focus / legal / outcome。 */
export function scoreDimensions(item, ctx, docIndex) {
  const text = cosine(ctx.queryVec, tfidfIndex.vectors[docIndex]);
  const queryTagSet = new Set([...ctx.inferredTags.map((t) => t.tag), ...(ctx.category.category.key ? [ctx.category.category.key] : [])]);
  const caseTagSet = new Set([...item.scenarioTags, item.category.key]);
  // focus = 案例覆盖了用户问题标签的比例（query recall）：只看“问题里的
  // 标签有多少被这个案例覆盖到”，不罚案例多带标签（Jaccard 会让标签丰
  // 富的案例吃亏，RAG-011 实测回归），也不奖励只命中问题一小部分的案
  // 例（overlapCoeff 会让只有一个标签的案例在任何相关问题上都拿满分，
  // RAG-029 实测被健身房跑路案例顶掉）。legal 维仍用 overlapCoeff。
  const focus = queryTagSet.size
    ? [...queryTagSet].filter((t) => caseTagSet.has(t)).length / queryTagSet.size
    : 0;
  const caseLaws = caseLawIds(item);
  const legal = overlapCoeff(ctx.inferredLawIdSet, caseLaws);
  const caseOutcomes = outcomeTypesOf(item);
  const outcome = jaccard(ctx.queryOutcomeTypeSet, caseOutcomes);
  return { text, focus, legal, outcome };
}

/** 融合分（hybrid+rerank 生产算法）：0.30*keyword + 0.25*text + 0.25*focus + 0.10*legal + 0.10*outcome。 */
export function fuseScores(keywordTotal, dims, weights = FUSED_WEIGHTS) {
  return Math.min(
    100,
    weights.keyword * keywordTotal
    + weights.text * dims.text * 100
    + weights.focus * dims.focus * 100
    + weights.legal * dims.legal * 100
    + weights.outcome * dims.outcome * 100,
  );
}

/**
 * 查询同义词扩展（确定性版 query transformation，思路来自 HyDE 的
 * “查询改写再检索”：用户口语与案例库的行话常常差一个词——“假的”对
 * “假货”、“侵权”对“侵犯”、“充1万”对“充值”——
 * bigram 一个都撞不上，检索直接哑火。HyDE 原版是让 LLM 写一段假想
 * 答案再检索；这里零外部依赖、零 LLM 调用：只用一张人工维护的同义词
 * 表，把口语词展开成库里用词，拼在检索文本后面。
 *
 * “照片”→“肖像”必须带滥用语境才展开（同食品异物的门控写法）：
 * “照片”本身只是“这是一张图”（拍照识别的描述里就写“一X的照片”），
 * 只有同时出现“商家拿照片去用”的词（同意/擅自/未经/拿去/广告/宣传/
 * 公开/朋友圈/网上/盗用/冒用/印/挂/头像/代言）才说明是肖像被滥用。
 * 不设门控时，一张课本照片的描述就能把焦点推成“肖像权”，再把瑜伽
 * 馆肖像案例顶到第一名（2026-11-26 用户手机实测）。门控词表
 * PORTRAIT_MISUSE_WORDS 由同义词展开与标签检测共用，两处必须一致。
 *
 * 只影响检索（类别/标签/焦点/TF-IDF 向量），不改用户原话：ctx.question
 * 仍是原话，金额/日期抽取仍在原话上做，扩展词里没有数字、不会多抽出
 * 事实；展示给用户的摘要、事实清单、投诉材料一律用原话。
 */

/** “照片”指向肖像权的门控词：同一句里须有“商家拿照片去用”的词。 */
const PORTRAIT_MISUSE_WORDS = ['同意', '擅自', '未经', '拿去', '用来', '用于', '广告', '宣传', '公开', '朋友圈', '网上', '网络', '盗用', '冒用', '印', '挂', '头像', '代言'];
const PORTRAIT_MISUSE_RE = new RegExp(`(?=.*照片)(?=.*(${PORTRAIT_MISUSE_WORDS.join('|')}))`);

export const QUERY_SYNONYMS = [
  { test: '侵权', add: '侵犯' },
  // “照片”→“肖像”：只在同一句里出现滥用语境词时才展开（见上文注释）。
  // 门控词覆盖常见说法：没经过我同意 / 擅自 / 未经 / 拿去做广告 /
  // 宣传 / 公开 / 发朋友圈 / 发网上 / 盗用 / 冒用 / 印 / 挂 / 头像 / 代言。
  { test: PORTRAIT_MISUSE_RE, add: '肖像' },
  { test: '充进去', add: '充值' },
  { test: '旅拍', add: '旅游' },
  { test: '硒鼓', add: '打印机' },
  { test: '糖果', add: '食品' },
  { test: '瘦身', add: '减肥' },
  { test: '运动鞋', add: '鞋子' },
  { test: '西布曲明', add: '禁添' },
  // 食品里的具体异物（虫子/头发/蟑螂/苍蝇）→ 库里用词“异物”。必须同时
  // 出现食品语境词才展开：单说“头发”可能是理发店剪坏头发（已实测会误
  // 判成食品安全），单说“虫子”可能是家里生虫；有饭/菜/汤/吃/喝等词在，
  // 才说明是吃出来的异物。lookahead 正则，不改 expandQuerySynonyms。
  { test: /(?=.*(虫子|头发|蟑螂|苍蝇))(?=.*(饭|菜|汤|吃|喝|外卖|面包|食品|餐厅|饭店|奶茶|水果|零食|火锅|米饭|面条|粥|食物|点心|小吃|快餐|盒饭|饭菜))/, add: '异物' },
];

export function expandQuerySynonyms(question) {
  const adds = [];
  for (const rule of QUERY_SYNONYMS) {
    const hit = typeof rule.test === 'string' ? question.includes(rule.test) : rule.test.test(question);
    if (hit && !adds.includes(rule.add)) adds.push(rule.add);
  }
  return adds.length ? `${question} ${adds.join(' ')}` : question;
}

/**
 * 一次查询的完整上下文：分词、类别、标签、焦点、抽取事实、推断法条、诉求类型、地区。
 * route 与评测共用，保证评测测的是同一条代码路径。
 */
export function buildQueryContext(question, categoryKey = '') {
  // 检索用扩展文本（同义词展开后）；原话留在 ctx.question 里做展示和事实抽取。
  const searchText = expandQuerySynonyms(question);
  const tokens = tokenize(searchText);
  const category = detectCategory(searchText, categoryKey || '');
  const inferredTags = detectTags(searchText);
  const { focus, keywords: focusKeywords } = detectFocus(searchText);
  const extracted = extractFacts(question);
  const inferredLawIds = inferLawIds(inferredTags, category.category.key);
  const queryVec = tfidfVector(searchText, tfidfIndex.idf);
  return {
    question,
    searchText,
    tokens,
    category,
    inferredTags,
    focus,
    focusKeywords,
    extracted,
    inferredLawIds,
    inferredLawIdSet: new Set(inferredLawIds),
    queryOutcomeTypeSet: queryOutcomeTypes(question),
    regionMentioned: detectRegion(question),
    queryVec,
    guides,
    explicitCategoryKey: categoryKey && categoryByKey.has(categoryKey) ? categoryKey : null,
  };
}

/**
 * 多算法排序。algorithm: 'keyword' | 'tfidf' | 'hybrid' | 'hybrid-rerank'（生产算法）。
 * 返回每案例 { item, similarity, scoreBreakdown, dimensions, fusedScore, regionBonus }。
 * 元数据过滤：只有显式 categoryKey 才硬过滤到该类别；地区只做 +2 同域加分。
 */
export function rankCases(ctx, algorithm = 'hybrid-rerank') {
  let pool = cases;
  let metadataFilter = null;
  if (algorithm === 'hybrid-rerank' && ctx.explicitCategoryKey) {
    pool = cases.filter((c) => c.category.key === ctx.explicitCategoryKey);
    metadataFilter = { type: 'category', key: ctx.explicitCategoryKey, name: categoryByKey.get(ctx.explicitCategoryKey).name };
  }
  const ranked = pool.map((item) => {
    const docIndex = cases.indexOf(item);
    const kw = scoreKeyword(item, ctx.question, ctx.tokens, ctx.category.category.key, ctx.inferredTags);
    const dims = scoreDimensions(item, ctx, docIndex);
    const regionBonus = ctx.regionMentioned && item.region === ctx.regionMentioned ? REGION_BONUS : 0;
    let similarity;
    if (algorithm === 'keyword') {
      similarity = kw.similarity;
    } else if (algorithm === 'tfidf') {
      similarity = Math.round(dims.text * 1000) / 10;
    } else if (algorithm === 'hybrid') {
      similarity = Math.min(100, HYBRID_WEIGHTS.keyword * kw.similarity
        + HYBRID_WEIGHTS.text * dims.text * 100
        + HYBRID_WEIGHTS.focus * dims.focus * 100);
    } else {
      similarity = Math.min(100, fuseScores(kw.similarity, dims) + regionBonus);
    }
    return {
      item,
      similarity: Math.round(similarity * 10) / 10,
      scoreBreakdown: kw.scoreBreakdown,
      dimensions: {
        text: Math.round(dims.text * 1000) / 1000,
        focus: Math.round(dims.focus * 1000) / 1000,
        legal: Math.round(dims.legal * 1000) / 1000,
        outcome: Math.round(dims.outcome * 1000) / 1000,
      },
      regionBonus,
      sharedTags: kw.sharedTags,
      mapHits: kw.mapHits,
      tokenHits: kw.tokenHits,
    };
  });
  ranked.sort((a, b) => b.similarity - a.similarity || b.item.qualityScore - a.item.qualityScore);
  return { ranked, metadataFilter };
}

/**
 * 信息缺口（Module A）：结论之前先识别“会改变建议的问题”。
 * 每个缺口说明缺什么、以及为什么缺了它建议会不一样；不追问不改变建议的细节。
 */
export function buildInfoGaps(ctx) {
  const q = ctx.question;
  const { extracted, category, inferredTags } = ctx;
  const catKey = category.category.key;
  const tags = new Set(inferredTags.map((t) => t.tag));
  const gaps = [];
  const has = (re) => re.test(q);
  if (!has(/合同|协议|签了|签约/)) {
    gaps.push({ key: 'contract', question: '是否签署了书面合同？合同里关于退款、违约金是怎么写的？', why: '合同条款决定能否解除、违约金是否有效；没有书面合同则按法定规则主张，举证方式也不同。' });
  }
  if (['prepaid', 'education'].includes(catKey) || tags.has('health_beauty')) {
    if (!has(/剩余|已用|上了|消费了|还剩|用完/)) {
      gaps.push({ key: 'consumed', question: '已经消费了多少（上了几节课/用了多少次），还剩多少没消费？', why: '退款一般按未消费部分计算，剩余金额就是索赔基数；说不清剩余多少就没法算能要回多少钱。' });
    }
  }
  if (!extracted.merchantClaims.length) {
    gaps.push({ key: 'merchantReason', question: '商家拒绝退款或处理时，给出的具体理由是什么？', why: '区分商家违约、格式条款无效、消费者单方解除三种情况，处理路径完全不同：违约可直接要求退款，霸王条款可主张无效，单方解除则要看合同约定。' });
  }
  if (['prepaid', 'education', 'elderly'].includes(catKey) || tags.has('health_beauty')) {
    if (!has(/诱导|忽悠|推销|催着|劝说|承诺|保证/)) {
      gaps.push({ key: 'inducement', question: '办理时商家有没有诱导行为（比如夸大效果、催着办卡、承诺了办不到的事）？', why: '存在诱导消费可主张欺诈或撤销合同，赔偿标准（退一赔三）与普通退费不同。' });
    }
  }
  if (has(/退/)) {
    if (!has(/约定|承诺|说好|合同里|当时说/)) {
      gaps.push({ key: 'refundTerms', question: '合同或商家当初有没有关于退款的约定或承诺？', why: '约定是协商和投诉的直接依据；没有约定则适用法定解除规则，举证重点也不一样。' });
    }
  }
  if (!has(/凭证|记录|聊天记录|发票|照片|订单|合同|收据|转账/)) {
    gaps.push({ key: 'evidence', question: '现在手里有哪些证据（合同、付款记录、聊天记录、照片、发票）？', why: '维权靠证据：缺什么现在就补什么，拖久了聊天记录、监控可能灭失；没有证据时建议先以解决纠纷为目标，别急着走投诉。' });
  }
  if (!has(/网购|平台|门店|直播|微信|淘宝|京东|拼多多|实体店|官网/)) {
    gaps.push({ key: 'channel', question: '是在哪里买的（网购平台、门店、直播间还是微信）？', why: '平台责任和商家责任不同：网购可要求平台披露商家信息、承担先行赔付责任；门店则直接找销售方。' });
  }
  if (!extracted.amounts.length) {
    gaps.push({ key: 'amount', question: '涉及金额是多少？', why: '金额是索赔基数，也决定走调解还是诉讼的成本是否划算。' });
  }
  if (!extracted.dates.length) {
    gaps.push({ key: 'date', question: '购买或发生的时间是什么时候？', why: '时间关系到七日无理由退货期限、诉讼时效，以及证据是否还在保存期内。' });
  }
  return gaps;
}

/** 匹配理由：只用真实的共享标签与事实关键词写短句。 */
export function buildPoints(scored) {
  const points = [];
  for (const tag of scored.sharedTags.slice(0, 2)) {
    points.push(`均涉及「${tagName(tag)}」`);
  }
  for (const keyword of scored.mapHits.slice(0, 2)) {
    if (points.length >= 3) break;
    points.push(`事实中均提到「${keyword}」`);
  }
  if (!points.length && scored.tokenHits.length) {
    points.push(`均提到「${scored.tokenHits[0]}」`);
  }
  return points.slice(0, 3);
}

/** 关键差异：基于真实的类别、争议焦点与处理结果对比；无可比细节时诚实说明。 */
export function buildDifference(scored, detectedCategory) {
  const item = scored.item;
  const parts = [];
  const userCategory = detectedCategory.key ? `你的情况属于「${detectedCategory.name}」` : null;
  if (userCategory) parts.push(`${userCategory}，该案例属于「${item.category.name}」`);
  parts.push(`该案例的争议焦点是「${item.disputeFocus}」`);
  parts.push(`处理结果是「${item.outcome}」`);
  const text = parts.join('；') + '。';
  return text || '资料库未提供该细节';
}

export function buildSolutions(extracted, focus) {
  const amountText = extracted.amounts.length
    ? `你提到涉及金额 ${extracted.amounts[0]}，付款凭证上请核对该金额是否一致。`
    : '你未提供购买金额，[请补充购买金额]后再核对付款凭证。';
  const dateText = extracted.dates.length
    ? `你提到时间是 ${extracted.dates[0]}，请以订单或凭证上的时间为准。`
    : '[请补充购买日期]。';
  const claimText = extracted.merchantClaims.length
    ? `针对商家“${extracted.merchantClaims[0]}”的说法，书面要求对方说明判定依据并出具书面材料，不要只接受口头结论。`
    : '书面要求商家说明处理依据并出具书面材料，不要只接受口头结论。';
  return [
    {
      step: 1,
      title: '固定并整理现有证据',
      desc: `先把与这次消费有关的凭证收齐：订单与支付记录、故障或异物的照片视频、与商家的沟通记录。${amountText}${dateText}`,
      tip: '证据清单见本页下方，来自最相似案例的真实证据清单。',
    },
    {
      step: 2,
      title: '书面要求商家说明依据',
      desc: claimText,
      tip: '书面沟通（平台聊天记录、邮件、纸质函）比电话更易留存。',
    },
    {
      step: 3,
      title: '向平台或 12315 提交投诉',
      desc: '先在购物平台内走官方售后或投诉通道；平台处理无果的，向 12315 平台提交投诉，附上证据清单与书面沟通记录，诉求写清你要的方案（维修、换货、退款等）。',
      tip: '投诉对象写销售方或品牌主体，不要只写门店或服务商。',
    },
    {
      step: 4,
      title: '调解不成时考虑进一步途径',
      desc: `调解不成，可向消费者协会申请调解，或就争议金额与证据情况咨询是否适合提起诉讼。争议焦点是「${focus}」，是否起诉请结合实际争议金额、证据完整度自行判断，本分析不承诺结果。`,
      tip: '起诉前请再次核对证据清单是否齐全。',
    },
  ];
}

export function buildScripts(extracted, focus) {
  const when = extracted.dates.length ? `我于 ${extracted.dates[0]}购买` : '[请补充购买日期]购买';
  const amount = extracted.amounts.length ? `，涉及金额 ${extracted.amounts[0]}` : '，[请补充购买金额]';
  const claim = extracted.merchantClaims.length
    ? `你方称“${extracted.merchantClaims[0]}”，请把判定依据写成书面材料给我。`
    : '请把处理依据写成书面材料给我。';
  return [
    {
      scene: '对商家',
      text: `你好，${when}的商品或服务${amount}。${claim}在看到书面依据之前，我不接受口头结论。`,
    },
    {
      scene: '对平台客服',
      text: `你好，我的订单出现「${focus}」的问题，${extracted.merchantClaims.length ? `商家称“${extracted.merchantClaims[0]}”` : '商家未给出书面处理依据'}。请按平台规则协助处理，并把本次沟通记录为工单。`,
    },
    {
      scene: '12315 投诉描述',
      text: `本人${when}的商品或服务${amount}，出现「${focus}」的问题。${extracted.merchantClaims.length ? `商家称“${extracted.merchantClaims[0]}”，` : ''}未提供书面处理依据。现要求经营者按规定处理，并说明判定依据。`,
    },
  ];
}

/* ================= 新法律技能：霸王条款 + 维权时效（确定性，不靠 LLM） =================
 *
 * 灵感来源（只借思路，代码全部自己按本库写法重写）：
 * - evolsb/claude-legal-skill（MIT）：合同评审技能，CUAD 风险分类 + “red flags
 *   quick scan”（先快速扫一遍危险信号）+ 逐条 severity 评级。
 * - EmmaSofiaDev/didnt-read：按法定“不公平条款”类别给每句话打标签，而不是
 *   让模型自由发挥；本库把类别换成中国消法/民法典里的格式条款规则。
 * - migueljnew-droid/lance（MIT）：Deadline Engine（SOL 跟踪 + 倒计时提醒）
 *   与 satishTheLegend/pro-se-dispute-resolver（MIT）：“deterministic deadline
 *   computation”（时效必须确定性算，不能让模型现编日期）。
 * - jmklex/mithril-cowork limitation-calculator：时效报告 + “always err on the
 *   SHORTER deadline”（日期有歧义时按更短的那个报，宁早勿晚）。
 *
 * 两条铁律：① 只引用法条库里真实存在的条文（legalById 查得到才引用，查不到
 * 就跳过该条）；② 只说“可能无效”，最终由监管部门或法院认定，绝不说“一定无效”。
 */

/** 经典霸王条款句式 → 依据（只用库里真实存在的条文 id）。 */
const UNFAIR_TERM_PATTERNS = [
  {
    re: /[^，。；,]{0,12}最终解释权[^，。；,]{0,12}/,
    laws: ['LAW-CL-026', 'LAW-CC-497'],
    why: '解释权不能由商家一方独占，公平原则下应按合同本意解释',
  },
  {
    re: /概不退换|一经售出.{0,6}概不退换|不退不换|不予退换/,
    laws: ['LAW-CL-026', 'LAW-CL-024'],
    why: '“概不退换”排除了消费者依法退货的权利',
  },
  {
    re: /概不负责/,
    laws: ['LAW-CL-026', 'LAW-CC-497'],
    why: '“概不负责”不合理地免除了经营者的责任',
  },
  {
    re: /只修不换|只换不退/,
    laws: ['LAW-CL-024'],
    why: '质量不符合约定的，消费者可依法要求退货、更换或修理，不能只给一种',
  },
  {
    re: /定金.{0,4}不退|订金.{0,4}不退|定金不予退还/,
    laws: ['LAW-CC-587', 'LAW-CL-026'],
    why: '定金不是一律不退：收定金一方违约的应双倍返还，只有给付方违约才无权要回',
  },
  {
    re: /逾期.{0,6}(作废|失效|自动作废)|过期作废|未使用.{0,4}作废/,
    laws: ['LAW-CL-026', 'LAW-CC-497', 'LAW-CL-053'],
    why: '未消费余额过期作废，加重了消费者责任、排除了其主要权利',
  },
  {
    re: /(本店|商家|本公司|平台).{0,8}有权随时(变更|终止|取消|调整)/,
    laws: ['LAW-CL-026', 'LAW-CC-497'],
    why: '单方随时变更或终止服务，排除了消费者按约定接受服务的权利',
  },
  {
    re: /强制消费|必须购买|捆绑销售|搭售|强制.{0,4}购买/,
    laws: ['LAW-CL-026'],
    why: '强制交易排除了消费者自主选择商品或服务的权利',
  },
  {
    re: /恕不退款|不予退款|余额.{0,4}不退|剩余.{0,4}不退/,
    laws: ['LAW-CL-026', 'LAW-CL-053'],
    why: '预付费未按约定提供的，应退回预付款并承担利息，不能一律不退',
  },
  {
    re: /丢失.{0,4}(不补|概不负责)|遗失.{0,4}(不补|概不负责)/,
    laws: ['LAW-CL-026'],
    why: '储值卡丢失一律不补，不合理地免除了经营者的保管与补办责任',
  },
];

/**
 * 扫描用户问题里的合同条款原文，标出可能无效的霸王条款。
 * 只在提到合同/条款或出现典型句式时才跑；没命中返回 []，不输出任何内容。
 * 每条只说“可能无效”，引用全部来自法条库（legalById 查不到的引用直接跳过）。
 */
export function checkUnfairTerms(question) {
  const findings = [];
  const text = String(question || '');
  if (!/合同|条款|协议|霸王|最终解释权|概不|不退不换|定金|订金/.test(text)) return findings;
  for (const p of UNFAIR_TERM_PATTERNS) {
    const m = text.match(p.re);
    if (!m) continue;
    const laws = p.laws
      .map((id) => legalById.get(id))
      .filter(Boolean)
      .map((l) => ({ id: l.id, lawShort: l.lawShort, articleNo: l.articleNo, articleTitle: l.articleTitle }));
    if (!laws.length) continue;
    // 命中句式前后可能带进半句引导语（“合同里写着：”）或截断半个词：
    // 只保留最后一个中文冒号/顿号/分号之后的部分，去掉首尾标点。
    let clause = m[0];
    const cut = Math.max(clause.lastIndexOf('：'), clause.lastIndexOf('、'), clause.lastIndexOf('；'));
    if (cut >= 0) clause = clause.slice(cut + 1);
    clause = clause.replace(/^[，,、；：\s]+|[，。；,\s]+$/g, '').trim();
    if (!clause) continue;
    findings.push({ clause: clause.slice(0, 40), verdict: '可能无效', laws, why: p.why });
    if (findings.length >= 4) break;
  }
  return findings;
}

/** “今天”按 Asia/Shanghai 取日期（服务器时区不一定是北京时间，统一 +08:00）。 */
function todayCSTMs() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/** 解析抽取出的中文日期：2026年11月5日 / 11月5日（当年）/ 今年11月（按1日估算）。 */
function parseChineseDate(raw) {
  const text = String(raw || '').replace(/\s+/g, '');
  let m = text.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (m) {
    return { ms: Date.UTC(+m[1], +m[2] - 1, +m[3]), label: text, precise: true };
  }
  m = text.match(/^(\d{1,2})月(\d{1,2})日$/);
  if (m) {
    const today = new Date(todayCSTMs());
    let year = today.getUTCFullYear();
    let ms = Date.UTC(year, +m[1] - 1, +m[2]);
    // 没给年份、算出来是未来的日期，说明是去年（宁早勿晚）。
    if (ms > todayCSTMs()) ms = Date.UTC(year - 1, +m[1] - 1, +m[2]);
    return { ms, label: `${new Date(ms).getUTCFullYear()}年${m[1]}月${m[2]}日`, precise: true };
  }
  m = text.match(/^今年(\d{1,2})月$/);
  if (m) {
    const today = new Date(todayCSTMs());
    const ms = Date.UTC(today.getUTCFullYear(), +m[1] - 1, 1);
    return { ms, label: `${today.getUTCFullYear()}年${m[1]}月（只给了月份，按1日起算）`, precise: false };
  }
  return null;
}

const DAY_MS = 24 * 3600 * 1000;
const fmtDate = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
};
const daysLeftText = (days) =>
  days < 0 ? `已过 ${-days} 天` : days === 0 ? '今天就是最后一天' : days <= 3 ? `还剩 ${days} 天，尽快` : `还剩 ${days} 天`;

/**
 * 维权时效（确定性算，不靠模型现编日期）：
 * - 七日退货窗口：购买/发生日 + 7 天（网购《消法》第二十五条以收到商品之日
 *   为准，质量问题《消法》第二十四条同样是收到之日起七日；日期有歧义时按更
 *   短的那个报——以用户给的日期起算的最早截止日）。
 * - 起诉时效：购买/发生日 + 3 年（《民法典》第一百八十八条，一般三年）。
 * 没给日期返回 null（infoGaps 里本来就会问日期，不在这里编一个）。
 */
export function computeDeadlines(ctx) {
  const raw = ctx?.extracted?.dates?.[0];
  if (!raw) return null;
  const parsed = parseChineseDate(raw);
  if (!parsed) return null;
  const q = ctx.question || '';
  const online = /网购|淘宝|京东|拼多多|直播|平台|网上下单/.test(q);
  const quality = /质量|瑕疵|坏了|故障|有问题|异物|过期|变质/.test(q);
  const today = todayCSTMs();
  const sevenMs = parsed.ms + 7 * DAY_MS;
  const sevenDays = Math.round((sevenMs - today) / DAY_MS);
  const limitMs = new Date(parsed.ms);
  limitMs.setUTCFullYear(limitMs.getUTCFullYear() + 3);
  const limitDays = Math.round((limitMs.getTime() - today) / DAY_MS);
  const sevenLaw = online
    ? '网购七日无理由退货，以收到商品之日为准（《消法》第二十五条）'
    : quality
      ? '商品质量不符合约定的，收到之日起七日内可退货（《消法》第二十四条）'
      : '七日退货（《消法》第二十四条、第二十五条），网购以收到商品之日为准';
  return {
    baseLabel: parsed.label,
    precise: parsed.precise,
    seven: { date: fmtDate(sevenMs), daysLeft: sevenDays, status: daysLeftText(sevenDays), lawText: sevenLaw },
    limitation: { date: fmtDate(limitMs.getTime()), daysLeft: limitDays, status: daysLeftText(limitDays) },
  };
}

/**
 * 新法律技能的确定性步骤（供 /api/agent 与 /api/analyze 在 buildSolutions 之后追加）：
 * 有日期就加“算清维权时效”，贴了合同条款且扫出问题就加“指出合同里的霸王条款”。
 * 没命中返回 []，原有 4 步不动；命中时 solutions 从 4 步变 5–6 步（长度变化，
 * 前端按列表渲染，无需改视图）。
 */
export function buildLegalSkillSteps(ctx) {
  const steps = [];
  const deadlines = computeDeadlines(ctx);
  if (deadlines) {
    steps.push({
      title: '算清维权时效',
      desc: `七日退货：按你给的${deadlines.baseLabel}起算，最晚 ${deadlines.seven.date}（${deadlines.seven.status}）。${deadlines.seven.lawText}，请以物流签收日或凭证核对。起诉时效：一般三年，到 ${deadlines.limitation.date}（${deadlines.limitation.status}），依据《民法典》第一百八十八条；向商家主张权利或投诉会中断时效，重新起算。`,
      tip: '时效按你给的日期估算，准确日期以订单/凭证为准；快到期的先投诉留痕。',
    });
  }
  const unfair = checkUnfairTerms(ctx.question);
  if (unfair.length) {
    const lines = unfair
      .map(
        (f) =>
          `“${f.clause}”——${f.why}（依据${f.laws.map((l) => `《${l.lawShort}》${l.articleNo}`).join('、')}）`,
      )
      .join('；');
    steps.push({
      title: '指出合同里的霸王条款',
      desc: `你贴的条款中，这 ${unfair.length} 条可能无效（最终由监管部门或法院认定）：${lines}。`,
      tip: '主张条款无效时，把条款原文拍照或截图留存，连同法条一起写进投诉材料；条款无效不等于整份合同无效。',
    });
  }
  return steps;
}

/** 法条有效性（供响应使用）：有效性字段直接来自 legal.json 的核实结果。 */
export function lawValidity(law) {
  return {
    effectiveDate: law.effectiveDate ?? '',
    revisionVersion: law.revisionVersion ?? '',
    status: law.validityStatus ?? '待核实',
    note: law.validityNote ?? '',
  };
}

/**
 * 结构化维权方案（Module B，API 层）。
 * facts 严格区分三类，绝不把用户单方描述当成已证实事实：
 * - 确定事实：用户原话里直接给出的金额、日期（可核对的 concrete 值）；
 * - 用户陈述：商家说法与纠纷经过——只转述用户描述，标注未经证实；
 * - AI推断：类别、焦点、标签、诉求类型——标注为模型/规则推断，需用户核对。
 * 其余内容全部来自资料库（法条 remedies、案例 consumerTips、指引 steps），无库内依据的项直接省略。
 */
export function buildPlan(ctx, topRanked, lawsWithValidity, solutions, scripts) {
  const { extracted, category, focus } = ctx;
  const facts = [];
  for (const a of extracted.amounts) facts.push({ text: `涉及金额：${a}`, label: '确定事实', basis: '来自你的描述，请以付款凭证核对' });
  for (const d of extracted.dates) facts.push({ text: `购买/发生时间：${d}`, label: '确定事实', basis: '来自你的描述，请以订单或凭证核对' });
  for (const c of extracted.merchantClaims) facts.push({ text: `商家说法：“${c}”`, label: '用户陈述', basis: '你转述的商家说法，未经证实，需书面证据佐证' });
  facts.push({ text: `纠纷经过：${ctx.question.length > 120 ? `${ctx.question.slice(0, 120)}……` : ctx.question}`, label: '用户陈述', basis: '你的单方描述，未经证实；处理结果以证据与有关部门认定为准' });
  facts.push({ text: `纠纷类型推断：${focus}`, label: 'AI推断', basis: 'AI 根据你的描述与资料库规则推断，需你核对' });
  if (category.category.key) facts.push({ text: `消费类别推断：${category.category.name}`, label: 'AI推断', basis: 'AI 根据关键词推断，需你核对' });

  // 权利：只用已引用法条的 remedies + 最相似案例的 consumerTips（均注明来源）。
  const rights = [];
  const seenRights = new Set();
  for (const law of lawsWithValidity) {
    for (const r of law.remedies ?? []) {
      const text = `${r}（依据《${law.lawShort}》${law.articleNo}）`;
      if (!seenRights.has(text)) { seenRights.add(text); rights.push(text); }
    }
  }
  const topCase = topRanked[0]?.item ?? null;
  if (topCase) {
    for (const tip of topCase.consumerTips ?? []) {
      const text = `${tip}（来自相似案例「${topCase.title}」的消费者提示）`;
      if (!seenRights.has(text)) { seenRights.add(text); rights.push(text); }
    }
  }

  // 责任/需要你做的事：只用与查询标签匹配的维权指引（guides.json）的 steps/pitfalls。
  const responsibilities = [];
  const seenResp = new Set();
  const guideTags = new Set(ctx.inferredTags.map((t) => t.tag));
  for (const guide of ctx.guides ?? []) {
    if (!guide.scenarioTags?.some((t) => guideTags.has(t))) continue;
    for (const s of guide.steps ?? []) {
      const text = `${s}（维权指引《${guide.title}》）`;
      if (!seenResp.has(text)) { seenResp.add(text); responsibilities.push(text); }
    }
    for (const p of guide.pitfalls ?? []) {
      const text = `注意：${p}（维权指引《${guide.title}》）`;
      if (!seenResp.has(text)) { seenResp.add(text); responsibilities.push(text); }
    }
    if (responsibilities.length >= 6) break;
  }

  // 证据清单：最相似案例的真实 evidenceList + 已引用法条的 evidenceTips，去重。
  const evidence = [];
  const seenEv = new Set();
  if (topCase) for (const e of topCase.evidenceList ?? []) { if (!seenEv.has(e)) { seenEv.add(e); evidence.push(e); } }
  for (const law of lawsWithValidity) {
    for (const e of law.evidenceTips ?? []) { if (!seenEv.has(e)) { seenEv.add(e); evidence.push(e); } }
  }

  const gaps = buildInfoGaps(ctx);
  const topScore = topRanked[0]?.similarity ?? 0;
  const confidence = topScore >= 60 && gaps.length <= 2
    ? { level: 'high', reasons: [`最相似案例融合相似度 ${topScore} 分`, `仅缺 ${gaps.length} 项信息`] }
    : topScore >= 40
      ? { level: 'medium', reasons: [`最相似案例融合相似度 ${topScore} 分`, `尚缺 ${gaps.length} 项关键信息，补齐后结论更可靠`] }
      : { level: 'low', reasons: [`最相似案例融合相似度仅 ${topScore} 分`, `尚缺 ${gaps.length} 项关键信息，建议先补充信息再按方案行动`] };

  // 诉求：只从用户原话推断的类型写一句话草稿，明确标注需用户核对修改。
  // 退费诉求的措辞按类别区分：预付/教育是“退还剩余未消费费用”，其余是“退还价款”。
  const demandByType = {
    refund: ['prepaid', 'education'].includes(ctx.category.category.key) ? '退还剩余未消费费用' : '退还价款',
    replacement: '换货或换新',
    compensation: '按规定赔偿损失',
    penalty: '由有关部门依法查处',
  };
  const demands = [...ctx.queryOutcomeTypeSet].map((t) => demandByType[t]).filter(Boolean);

  return {
    disputeType: { focus, category: category.category },
    facts,
    laws: lawsWithValidity.map((l) => ({
      id: l.id, lawName: l.lawName, lawShort: l.lawShort, articleNo: l.articleNo,
      articleTitle: l.articleTitle, summary: l.summary, validity: lawValidity(l),
    })),
    rights,
    responsibilities,
    similarCases: topRanked.map((s) => ({
      id: s.item.id,
      title: s.item.title,
      similarity: s.similarity,
      dimensions: s.dimensions,
      source: {
        sourceOrg: s.item.sourceOrg, sourceType: s.item.sourceType,
        region: s.item.region, publishedAt: s.item.publishedAt, sourceUrl: s.item.sourceUrl,
      },
      outcome: s.item.outcome,
    })),
    actions: solutions,
    scripts,
    evidenceChecklist: evidence,
    evidenceSourceCaseId: topCase ? topCase.id : null,
    infoGaps: gaps,
    confidence,
    complaintMaterial: {
      available: true,
      integration: 'ComplaintLetter.vue（投诉函生成器）',
      note: '以下字段可直接用于生成投诉材料，生成前请逐项核对，系统不替你提交。',
      fields: {
        complaintTarget: '销售方或品牌主体（以合同/订单上的主体为准）',
        time: extracted.dates[0] ?? '[请补充购买日期]',
        amount: extracted.amounts[0] ?? '[请补充购买金额]',
        facts: facts.filter((f) => f.label !== 'AI推断').map((f) => f.text),
        demands: demands.length ? demands : ['[请补充你的诉求：退款/换货/赔偿]'],
        laws: lawsWithValidity.map((l) => `《${l.lawShort}》${l.articleNo}`),
        evidence: evidence,
      },
    },
  };
}
