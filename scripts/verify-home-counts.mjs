// 核对首页计数与去重：node scripts/verify-home-counts.mjs
// 规则与 src/data/cases.ts 顶部注释一致，全部数字来自 kb/library 数据计算，禁止写死。
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf-8');
const cases = JSON.parse(read('kb/library/cases.json'));
const categories = JSON.parse(read('kb/library/categories.json'));
const legal = JSON.parse(read('kb/library/legal.json'));
const guides = JSON.parse(read('kb/library/guides.json'));

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fail += 1;
};

// 1. 总量与领域分布
check('案例总数 71', cases.length === 71, `实际 ${cases.length}`);
check('法条 79', legal.length === 79, `实际 ${legal.length}`);
check('指引 8', guides.length === 8, `实际 ${guides.length}`);
const dist = {};
for (const c of cases) dist[c.category.key] = (dist[c.category.key] ?? 0) + 1;
const expected = { digital: 6, prepaid: 6, education: 6, travel: 9, food: 8, apparel: 7, auto: 6, other: 17, home: 6, general: 0 };
for (const [k, v] of Object.entries(expected)) {
  const fromCats = categories.find((c) => c.key === k)?.caseIds.length ?? -1;
  check(`领域 ${k} = ${v}`, (dist[k] ?? 0) === v && fromCats === v, `cases.json ${dist[k] ?? 0} / categories.json ${fromCats}`);
}
const sum = categories.reduce((s, c) => s + c.caseIds.length, 0);
check('各领域计数之和 = 案例总数', sum === cases.length, `sum=${sum} total=${cases.length}`);

// 2. 三区去重（复现 cases.ts 选取规则）
const byScoreDate = [...cases].sort(
  (a, b) => b.qualityScore - a.qualityScore || b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id),
);
const featured = byScoreDate.slice(0, 6).map((c) => c.id);
const latest = [...cases]
  .filter((c) => !featured.includes(c.id))
  .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
  .slice(0, 5)
  .map((c) => c.id);
const rest = cases.filter((c) => !featured.includes(c.id) && !latest.includes(c.id));
const solved = rest
  .filter((c) => /赔偿|退款|换新|返还/.test(c.outcome))
  .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
  .slice(0, 3)
  .map((c) => c.id);
console.log(`  热门 6: ${featured.join(',')}`);
console.log(`  最近 5: ${latest.join(',')}`);
console.log(`  已有结果 3: ${solved.join(',')}`);
const all = [...featured, ...latest, ...solved];
check('三区共 14 条且无重复', all.length === 14 && new Set(all).size === 14, `共 ${all.length} 条，唯一 ${new Set(all).size} 条`);
check('已有结果 3 条均来自剩余案例（无需补齐标注）', solved.length === 3);
const kinds = solved.map((id) => {
  const o = cases.find((c) => c.id === id).outcome;
  return /赔偿/.test(o) ? '赔偿' : /退款/.test(o) ? '退款' : /换新/.test(o) ? '换新' : /返还/.test(o) ? '返还' : '其他';
});
console.log(`  已有结果徽标: ${solved.map((id, i) => `${id}=${kinds[i]}`).join(', ')}`);

// 3. 源码文案检查
const home = read('src/views/HomeView.vue');
const footer = read('src/components/AppFooter.vue');
const indexHtml = read('index.html');
for (const [name, src, needle] of [
  ['热门区规则说明', home, '与下方「最近公开的案例」「已有处理结果的案例」不重复'],
  ['最近区规则说明', home, '按发布时间取最新 5 条，与热门区不重复'],
  ['已有结果区规则说明', home, '从热门、最近两区之外的剩余案例中'],
  ['高频主题按标签统计说明', home, '按场景标签统计，同一案例可含多个标签'],
  ['领域分布求和说明', home, '各领域计数之和为'],
  ['0 案例领域标暂无案例', home, '暂无案例'],
  ['分享横幅（sharecode）', home, '你是通过好友分享进入的'],
  ['分享码不是凭证说明', home, '不是查看内容的凭证'],
  ['分享后提示文案', home, '分享给朋友'],
  ['页脚分享入口', footer, '分享本站'],
  ['页脚本机统计标注', footer, '（本机统计）'],
  ['免责声明保留', footer, '内容仅供参考，不构成法律意见'],
  ['首屏骨架文案', indexHtml, '消费遇到问题，'],
  ['theme-color', indexHtml, 'name="theme-color"'],
  ['noscript 保留', indexHtml, '<noscript>'],
]) {
  check(name, src.includes(needle));
}

// 4. build 产物检查
const distIndex = join(root, 'dist/index.html');
if (existsSync(distIndex)) {
  const dist = readFileSync(distIndex, 'utf-8');
  check('dist/index.html 含骨架屏', dist.includes('skel-wrap') && dist.includes('消费遇到问题，'));
  check('dist/index.html 含 theme-color', dist.includes('theme-color'));
} else {
  console.log('SKIP  dist/index.html 不存在（请先跑 npm run build）');
}

if (fail > 0) {
  console.error(`\n${fail} 项未通过`);
  process.exit(1);
}
console.log('\n全部核对通过');
