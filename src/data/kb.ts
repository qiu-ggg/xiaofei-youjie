import casesJson from '../../kb/library/cases.json';
import legalJson from '../../kb/library/legal.json';
import guidesJson from '../../kb/library/guides.json';
import categoriesJson from '../../kb/library/categories.json';
import indexJson from '../../kb/library/index.json';
import taxonomyJson from '../../kb/data/taxonomy.json';

/** 真实案例（资料库 library/cases.json）。署名统一为「官方」，来源机构仅用于溯源。 */
export interface KbCase {
  id: string;
  title: string;
  author: string;
  authorType: string;
  category: { key: string; name: string };
  scenarioTags: string[];
  sourceType: string;
  sourceOrg: string;
  sourceUrl: string;
  region: string;
  publishedAt: string;
  facts: string;
  disputeFocus: string;
  outcome: string;
  compensationRange: string;
  legalBases: { law: string; article: string }[];
  consumerTips: string[];
  evidenceList: string[];
  privacyLevel: string;
  qualityScore: number;
  isSynthetic: boolean;
}

/** 法律条文（资料库 library/legal.json）。quote 为原文摘录，summary 为要点。 */
export interface KbLegal {
  id: string;
  lawName: string;
  lawShort: string;
  articleNo: string;
  articleTitle: string;
  summary: string;
  quote: string;
  fullText: string;
  tags: string[];
  remedies: string[];
  evidenceTips: string[];
  burdenOfProof: string;
  timing: string;
  sourceUrl: string;
  effectiveDate: string;
  textType: string;
  verifiedAt: string;
}

/** 场景维权指引（资料库 library/guides.json）。 */
export interface KbGuide {
  id: string;
  title: string;
  scenarioTags: string[];
  issue: string;
  legalPoints: string[];
  evidence: string[];
  steps: string[];
  pitfalls: string[];
  disclaimer: string;
}

export interface KbCategory {
  key: string;
  name: string;
  order: number;
  caseIds: string[];
  legalIds: string[];
  guideIds: string[];
  displayCounts: { case?: number; legal?: number; guide?: number; total?: number };
}

export const kbCases = casesJson as KbCase[];
export const kbLegal = legalJson as KbLegal[];
export const kbGuides = guidesJson as KbGuide[];
export const kbCategories = categoriesJson as KbCategory[];

export const kbIndex = indexJson as {
  name: string;
  version: string;
  generatedAt: string;
  counts: { cases: number; legal: number; guides: number; categories: number };
  disclaimer: string;
};

const tagNames = new Map<string, string>(
  (taxonomyJson as { categories: { id: string; name: string }[] }).categories.map((c) => [c.id, c.name]),
);

/** 场景标签的中文名，取不到就退回原值。 */
export function tagName(tag: string): string {
  return tagNames.get(tag) ?? tag;
}

export function getKbCase(id: string): KbCase | undefined {
  return kbCases.find((c) => c.id === id);
}

export function getKbLegal(id: string): KbLegal | undefined {
  return kbLegal.find((l) => l.id === id);
}

const legalKey = (law: string, article: string) => `${law}__${article}`;
const legalIndex = new Map(kbLegal.map((l) => [legalKey(l.lawName, l.articleNo), l]));

/** 单条引用对应的完整条文，用于保持与 legalBases 的顺序一致。 */
export function lawForBase(base: { law: string; article: string }): KbLegal | undefined {
  return legalIndex.get(legalKey(base.law, base.article));
}

/** 案例里引用的法条，能对上就返回完整条文。 */
export function lawsForCase(item: KbCase): KbLegal[] {
  return item.legalBases
    .map(lawForBase)
    .filter((l): l is KbLegal => Boolean(l));
}

/** 相似案例：同分类优先，再看共享的场景标签数量。 */
export function relatedCases(item: KbCase, limit = 3): KbCase[] {
  const tags = new Set(item.scenarioTags);
  return kbCases
    .filter((c) => c.id !== item.id)
    .map((c) => ({
      item: c,
      score:
        (c.category.key === item.category.key ? 4 : 0) +
        c.scenarioTags.filter((t) => tags.has(t)).length,
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.item.qualityScore - a.item.qualityScore)
    .slice(0, limit)
    .map((x) => x.item);
}

/** 按法律名称分组的条文，顺序为 消法 → 消保条例 → 民法典 → 其他。 */
export const legalGroups = (() => {
  const order = ['消法', '消保条例', '民法典', '电子商务法', '产品质量法', '食品安全法'];
  const groups = new Map<string, { short: string; name: string; items: KbLegal[] }>();
  for (const law of kbLegal) {
    const found = groups.get(law.lawName);
    if (found) found.items.push(law);
    else groups.set(law.lawName, { short: law.lawShort, name: law.lawName, items: [law] });
  }
  return [...groups.values()].sort(
    (a, b) => order.indexOf(a.short) - order.indexOf(b.short) || b.items.length - a.items.length,
  );
})();

/** 真实数据的规模，用于替换原来的演示统计数字。 */
export const kbStats = {
  cases: kbCases.length,
  legal: kbLegal.length,
  guides: kbGuides.length,
  categories: kbCategories.length,
  regions: new Set(kbCases.map((c) => c.region)).size,
  lawBooks: legalGroups.length,
};
