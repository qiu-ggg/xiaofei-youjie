import { kbCases, kbCategories, kbStats, tagName, type KbCase } from './kb';

export type CaseStatus = 'solved' | 'processing' | 'open';

export interface CaseItem {
  id: string;
  title: string;
  summary: string;
  category: string;
  categoryKey: string;
  status: CaseStatus;
  date: string;
  author: string;
  authorRole: string;
  tags: string[];
  featured?: boolean;
  /** 争议金额，来自资料库的 compensationRange */
  amount?: string;
  sourceType: string;
  sourceOrg: string;
  sourceUrl: string;
  region: string;
  facts: string;
  disputeFocus: string;
  outcome: string;
  consumerTips: string[];
  evidenceList: string[];
  legalBases: { law: string; article: string }[];
  qualityScore: number;
}

export const statusMeta: Record<CaseStatus, { label: string; className: string }> = {
  solved: { label: '已有结果', className: 'text-emerald-700 bg-emerald-50 border-emerald-100' },
  processing: { label: '处理中', className: 'text-brand-700 bg-brand-50 border-brand-100' },
  open: { label: '待回应', className: 'text-ink-muted bg-slate-50 border-line' },
};

function summarize(facts: string, max = 76): string {
  const text = facts.replace(/\s+/g, '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 首页精选的选取规则（写死在代码里，供 HomeView 与核对脚本共用）：
 * 1) 热门：按 qualityScore 降序，再按 publishedAt 降序，最后按 id 升序，取前 6 条。
 *    目前全部案例 qualityScore 均为 4，因此实际等价于按发布时间取最新 6 条；
 *    一旦后续案例评分拉开差距，高分案例会优先入选。
 * 2) 最近：按 publishedAt 降序，跳过已入选热门的，取前 5 条。
 * 3) 已有结果：从热门、最近都未入选的剩余案例中，取 outcome 明确含
 *    「赔偿 / 退款 / 换新 / 返还」的，按发布时间降序取前 3 条；若不足 3 条，
 *    再从已展示过的案例里按同样规则补齐，并由调用方标注「同时入选热门」。
 * 三区互不重复（除第 3 条的补齐标注情形外），总数不超过案例总数。 */
export function selectFeatured(all: CaseItem[], n = 6): CaseItem[] {
  return [...all]
    .sort(
      (a, b) =>
        b.qualityScore - a.qualityScore ||
        b.date.localeCompare(a.date) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, n);
}

export function selectLatest(all: CaseItem[], excludeIds: Set<string>, n = 5): CaseItem[] {
  return all
    .filter((c) => !excludeIds.has(c.id))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .slice(0, n);
}

/** outcome 是否明确提到可交付的结果：赔偿 / 退款 / 换新 / 返还。 */
export function hasClearOutcome(c: CaseItem): boolean {
  return /赔偿|退款|换新|返还/.test(c.outcome);
}

export interface SolvedPick {
  item: CaseItem;
  /** true = 从已在热门/最近出现过的案例里补齐的，展示时须标注「同时入选热门」。 */
  alsoShownBefore: boolean;
}

export function selectSolved(
  all: CaseItem[],
  excludeIds: Set<string>,
  n = 3,
): SolvedPick[] {
  const byDate = [...all].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const fresh = byDate
    .filter((c) => !excludeIds.has(c.id) && hasClearOutcome(c))
    .slice(0, n)
    .map((item) => ({ item, alsoShownBefore: false }));
  if (fresh.length >= n) return fresh;
  const fallback = byDate
    .filter((c) => excludeIds.has(c.id) && hasClearOutcome(c))
    .filter((c) => !fresh.some((f) => f.item.id === c.id))
    .slice(0, n - fresh.length)
    .map((item) => ({ item, alsoShownBefore: true }));
  return [...fresh, ...fallback];
}

/** outcome 结果类型，用于「已有处理结果」区的徽标：赔偿 / 退款 / 换新 / 返还 / 其他。 */
export function outcomeKind(c: CaseItem): '赔偿' | '退款' | '换新' | '返还' | '其他' {
  if (/赔偿/.test(c.outcome)) return '赔偿';
  if (/退款/.test(c.outcome)) return '退款';
  if (/换新/.test(c.outcome)) return '换新';
  if (/返还/.test(c.outcome)) return '返还';
  return '其他';
}

function toItem(raw: KbCase): CaseItem {
  return {
    id: raw.id,
    title: raw.title,
    summary: summarize(raw.facts),
    category: raw.category.name,
    categoryKey: raw.category.key,
    status: 'solved',
    date: raw.publishedAt,
    author: raw.author,
    authorRole: '官方发布 · 已脱敏',
    tags: raw.scenarioTags.map(tagName),
    // 首页精选不再由「前三条」决定，见 selectFeatured()；featured 字段保留兼容，默认不置位。
    amount: raw.compensationRange,
    sourceType: raw.sourceType,
    sourceOrg: raw.sourceOrg,
    sourceUrl: raw.sourceUrl,
    region: raw.region,
    facts: raw.facts,
    disputeFocus: raw.disputeFocus,
    outcome: raw.outcome,
    consumerTips: raw.consumerTips,
    evidenceList: raw.evidenceList,
    legalBases: raw.legalBases,
    qualityScore: raw.qualityScore,
  };
}

/** 真实案例，按发布时间从新到旧。 */
export const cases: CaseItem[] = [...kbCases]
  .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
  .map(toItem);

export const categories = kbCategories
  .filter((c) => c.caseIds.length > 0)
  .map((c) => ({ key: c.key, label: c.name, count: c.caseIds.length }));

/** 首页「热门消费领域」用的全量分布：含 0 案例的领域（家装房产、通用维权规则），
 *  count 一律来自 kbCategories 的 caseIds.length，各领域计数之和等于案例总数。 */
export const allCategories = kbCategories.map((c) => ({
  key: c.key,
  label: c.name,
  count: c.caseIds.length,
}));

/** 各领域案例数之和，应等于案例总数（17）。 */
export const categoryCaseSum = allCategories.reduce((s, c) => s + c.count, 0);

/** 资料库真实规模，替换原来的演示统计。 */
export const dataStats = [
  { key: 'cases', label: '真实案例', value: kbStats.cases, suffix: '' },
  { key: 'legal', label: '收录法条', value: kbStats.legal, suffix: '' },
  { key: 'guides', label: '维权指引', value: kbStats.guides, suffix: '' },
];

export const trendingKeywords = (() => {
  const counter = new Map<string, number>();
  for (const c of kbCases) {
    for (const t of c.scenarioTags) counter.set(t, (counter.get(t) ?? 0) + 1);
  }
  return [...counter.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([tag, count]) => ({ text: tagName(tag), count, tag }));
})();

export const hotTopics = [
  '预付卡跑路',
  '商品质量瑕疵',
  '霸王条款',
  '教育培训退费',
  '售后服务',
];

export function getCaseById(id: string): CaseItem | undefined {
  return cases.find((c) => c.id === id);
}

export function getRawCase(id: string): KbCase | undefined {
  return kbCases.find((c) => c.id === id);
}

export { kbStats };
