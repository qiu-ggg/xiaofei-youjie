/**
 * 生成可被外部直接读取的静态文本页面（不依赖 JS 渲染）。
 *
 * 产物全部落在 dist/read/ 下，另有根目录 dist/llms.txt：
 *   /read/index.html        总览与目录
 *   /read/cases.html        17 个案例全文（单页）
 *   /read/case/xxx.html     单个案例
 *   /read/legal.html        59 条法条
 *   /read/guides.html       8 篇场景指引
 *   /read/all.txt           全量纯文本（最适合直接喂给模型）
 *   /llms.txt               LLM 索引
 *
 * 数据只读 kb/library/*.json，不改动原始资料库。
 */
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'kb', 'library');
const DATA = path.join(ROOT, 'kb', 'data');
const OUT = path.join(ROOT, 'dist', 'read');

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const cases = read(path.join(LIB, 'cases.json'));
const legal = read(path.join(LIB, 'legal.json'));
const guides = read(path.join(LIB, 'guides.json'));
const meta = read(path.join(LIB, 'index.json'));
const taxonomy = read(path.join(DATA, 'taxonomy.json'));

const tagNames = new Map(taxonomy.categories.map((c) => [c.id, c.name]));
const tagName = (t) => tagNames.get(t) ?? t;

/** 法条索引：法律名 + 条号 → 条文 */
const legalIndex = new Map(legal.map((l) => [`${l.lawName}|${l.articleNo}`, l]));
const findLaw = (base) => legalIndex.get(`${base.law}|${base.article}`);

const SITE = '消费有解';
const UPDATED = meta.generatedAt;
const DISCLAIMER = meta.disclaimer;

const esc = (s = '') =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const CSS = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body {
  margin: 0; padding: 0 20px 80px;
  background: #fff; color: #1c1f23;
  font: 16px/1.75 -apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-text-size-adjust: 100%;
}
.wrap { max-width: 820px; margin: 0 auto; }
header.site { border-bottom: 1px solid #e6e8eb; padding: 20px 0 14px; margin-bottom: 34px; }
header.site a.brand { color: #111; text-decoration: none; font-weight: 600; font-size: 15px; letter-spacing: .01em; }
header.site nav { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13.5px; }
header.site nav a { color: #55606b; text-decoration: none; }
header.site nav a:hover { color: #1d4ed8; }
h1 { font-size: 27px; line-height: 1.35; letter-spacing: -.01em; margin: 0 0 10px; }
h2 { font-size: 20px; line-height: 1.4; margin: 42px 0 12px; padding-top: 18px; border-top: 1px solid #eef0f2; }
h3 { font-size: 16.5px; margin: 26px 0 8px; }
p { margin: 8px 0; }
a { color: #1d4ed8; }
ul, ol { padding-left: 22px; margin: 8px 0; }
li { margin: 4px 0; }
.meta { color: #667085; font-size: 13px; }
.kv { margin: 6px 0; }
.kv b { font-weight: 600; color: #2b3138; }
.lede { color: #47505a; font-size: 15px; margin: 0 0 26px; }
.card { border: 1px solid #e6e8eb; border-radius: 10px; padding: 18px 20px; margin: 14px 0; }
.card h3 { margin-top: 0; }
blockquote { margin: 10px 0; padding: 4px 0 4px 14px; border-left: 3px solid #d7dee7; color: #3d4650; }
code { font-size: 13.5px; background: #f4f6f8; padding: 1px 5px; border-radius: 4px; }
table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 14.5px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #eef0f2; vertical-align: top; }
th { color: #667085; font-weight: 500; font-size: 13px; }
footer.site { margin-top: 56px; padding-top: 18px; border-top: 1px solid #e6e8eb; color: #667085; font-size: 12.5px; }
footer.site a { color: #55606b; }
.toc li { margin: 3px 0; }
@media (prefers-color-scheme: dark) {
  body { background: #14161a; color: #e6e8ea; }
  header.site, h2, footer.site, .card, th, td { border-color: #2a2f36; }
  header.site a.brand { color: #f2f4f6; }
  header.site nav a, .meta, .lede, footer.site { color: #9aa4af; }
  .kv b { color: #eef1f4; }
  h1, h2, h3 { color: #f4f6f8; }
  .card { background: #191c21; }
  blockquote { border-left-color: #3a4250; color: #c8ced6; }
  code { background: #22262c; }
  a { color: #7aa7ff; }
}
@media print { body { padding: 0; } header.site nav { display: none; } }
`;

function page({ title, desc, body, depth = 0 }) {
  // depth 0：read/*.html；depth 1：read/case/*.html。站内链接一律相对路径，
  // 站点被嵌在任意子路径（魔搭创空间的 iframe + 反向代理）下也不会 404。
  const rel = depth ? '../' : '';
  const nav = [
    [`${rel}index.html`, '总览'],
    [`${rel}cases.html`, '案例库'],
    [`${rel}legal.html`, '法律条文库'],
    [`${rel}guides.html`, '场景指引'],
    [`${rel}all.txt`, '纯文本全量'],
  ]
    .map(([href, label]) => `<a href="${href}">${label}</a>`)
    .join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index,follow">
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header class="site">
  <a class="brand" href="${rel}index.html">${SITE} · 文本版</a>
  <nav>${nav}</nav>
</header>
${body}
<footer class="site">
  <p>数据来源：中消协及地方消协、消保委公开案例；法律法规官方公开文本。每条内容均保留原始链接。核验日期 ${UPDATED}。</p>
  <p>${esc(DISCLAIMER)}</p>
  <p><a href="${rel}../">返回交互版站点</a></p>
</footer>
</div>
<script>
/* 分享来源靠链接里的 sharecode 标识（不是访问权限）；站内链接写死路径，这里把它补上，翻页不会丢分享来源 */
(function () {
  var m = /[?&]sharecode=([^&]+)/.exec(location.search);
  if (!m) return;
  var q = '?sharecode=' + m[1];
  document.querySelectorAll('a[href]:not([href^="http"]):not([href^="#"])').forEach(function (a) {
    var h = a.getAttribute('href');
    if (h.indexOf('sharecode=') > -1) return;
    var i = h.indexOf('#');
    a.setAttribute('href', i < 0 ? h + q : h.slice(0, i) + q + h.slice(i));
  });
})();
</script>
</body>
</html>
`;
}

const caseUrl = (id, depth = 0) => (depth ? `${id}.html` : `case/${id}.html`);

function lawLinks(bases = [], depth = 1) {
  if (!bases.length) return '<p class="meta">未引用具体条文。</p>';
  const items = bases
    .map((b) => {
      const law = findLaw(b);
      const label = `${b.law} ${b.article}`;
      return law
        ? `<li><a href="${depth ? '../' : ''}legal.html#${law.id}">${esc(label)}</a>${law.articleTitle ? ` · ${esc(law.articleTitle)}` : ''}</li>`
        : `<li>${esc(label)}</li>`;
    })
    .join('');
  return `<ul>${items}</ul>`;
}

function caseCore(c, depth = 1) {
  const tags = c.scenarioTags.map(tagName).join('、');
  return `<p class="meta">${esc(c.category.name)}${tags ? ` · ${esc(tags)}` : ''} · ${esc(c.sourceType)}${c.region ? ` · ${esc(c.region)}` : ''} · 发布 ${esc(c.publishedAt)} · ${esc(c.id)}</p>
<p class="kv"><b>事件经过</b>：${esc(c.facts)}</p>
<p class="kv"><b>争议焦点</b>：${esc(c.disputeFocus)}</p>
<p class="kv"><b>处理结果</b>：${esc(c.outcome)}${c.compensationRange ? `（${esc(c.compensationRange)}）` : ''}</p>
<p class="kv"><b>适用法条</b></p>
${lawLinks(c.legalBases, depth)}
${c.consumerTips?.length ? `<p class="kv"><b>消费者可以这样做</b></p><ul>${c.consumerTips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
${c.evidenceList?.length ? `<p class="kv"><b>需要保留的证据</b>：${c.evidenceList.map(esc).join('、')}</p>` : ''}
<p class="meta">来源：${esc(c.sourceOrg)} · <a href="${esc(c.sourceUrl)}" rel="nofollow noopener">原始发布页</a> · 编号 ${esc(c.id)}</p>`;
}

function guideBody(g) {
  return `<h3>${esc(g.title)}</h3>
<p class="meta">适用场景：${g.scenarioTags.map(tagName).join('、')} · 编号 ${esc(g.id)}</p>
<p class="kv"><b>常见情形</b>：${esc(g.issue)}</p>
<p class="kv"><b>法律要点</b></p>
<ul>${g.legalPoints.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
<p class="kv"><b>需要保留的证据</b>：${g.evidence.map(esc).join('、')}</p>
<p class="kv"><b>处理步骤</b></p>
<ol>${g.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
${g.pitfalls?.length ? `<p class="kv"><b>容易踩的坑</b></p><ul>${g.pitfalls.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
<p class="meta">${esc(g.disclaimer)}</p>`;
}

function legalBody(l) {
  return `<div class="card" id="${esc(l.id)}">
<h3>${esc(l.lawShort)} ${esc(l.articleNo)}${l.articleTitle ? ` · ${esc(l.articleTitle)}` : ''}</h3>
${l.quote ? `<blockquote>${esc(l.quote)}</blockquote>` : ''}
<p class="kv"><b>要点</b>：${esc(l.summary)}</p>
${l.remedies?.length ? `<p class="kv"><b>可以主张</b>：${l.remedies.map(esc).join('；')}</p>` : ''}
${l.evidenceTips?.length ? `<p class="kv"><b>证据方向</b>：${l.evidenceTips.map(esc).join('、')}</p>` : ''}
${l.burdenOfProof ? `<p class="kv"><b>举证责任</b>：${esc(l.burdenOfProof)}</p>` : ''}
${l.timing ? `<p class="kv"><b>时限</b>：${esc(l.timing)}</p>` : ''}
<p class="meta">${esc(l.lawName)} · 施行 ${esc(l.effectiveDate || '—')} · <a href="${esc(l.sourceUrl)}" rel="nofollow noopener">官方原文</a> · ${esc(l.id)}</p>
</div>`;
}

// ---------- 页面 ----------

const caseList = cases
  .map(
    (c) => `<div class="card">
<h3><a href="${caseUrl(c.id)}">${esc(c.title)}</a></h3>
<p class="meta">${esc(c.category.name)} · ${esc(c.sourceType)}${c.region ? ` · ${esc(c.region)}` : ''} · ${esc(c.publishedAt)} · ${esc(c.id)}</p>
<p>${esc(c.facts)}</p>
<p class="kv"><b>争议焦点</b>：${esc(c.disputeFocus)}</p>
<p class="kv"><b>处理结果</b>：${esc(c.outcome)}</p>
<p class="kv"><b>适用法条</b>：${c.legalBases.map((b) => `${esc(b.law)} ${esc(b.article)}`).join('、')}</p>
</div>`,
  )
  .join('\n');

const indexBody = `
<h1>${SITE} — 消费者维权资料库（公开文本版）</h1>
<p class="lede">把真实维权案例、现行法条和场景化处理步骤整理成可检索的条目。这是给人和外部程序直接读取的静态版本，不需要浏览器执行脚本。</p>

<h2>这份资料是什么</h2>
<ul>
<li>案例 ${cases.length} 个：中消协及地方消协、消保委已公开的调解/处理案例，已做脱敏改写，统一署名「官方」。</li>
<li>法律条文 ${legal.length} 条：覆盖 ${new Set(legal.map((l) => l.lawName)).size} 部法律，附原文摘录、通俗要点、可主张内容与举证方向。</li>
<li>场景指引 ${guides.length} 篇：按纠纷类型给出证据清单、处理顺序与常见坑。</li>
<li>内容核验日期 ${UPDATED}；每条都带原始发布页链接。</li>
</ul>

<h2>给外部读取者的说明</h2>
<p>如果要把本站内容用于问答或分析，建议顺序：</p>
<ol>
<li><a href="all.txt">/read/all.txt</a> — 全量纯文本，一次拿完案例、法条、指引。</li>
<li><a href="cases.html">/read/cases.html</a> — 只看案例；单条案例在 <code>/read/case/&lt;编号&gt;.html</code>。</li>
<li><a href="legal.html">/read/legal.html</a> — 只看法条，每条带锚点，例如 <code>#LAW-CL-023</code>。</li>
<li><a href="guides.html">/read/guides.html</a> — 只看处理步骤。</li>
</ol>
<p class="meta">${esc(DISCLAIMER)}</p>

<h2>案例目录</h2>
<ul class="toc">${cases.map((c) => `<li><a href="${caseUrl(c.id)}">${esc(c.title)}</a> <span class="meta">· ${esc(c.id)}</span></li>`).join('')}</ul>

<h2>场景指引目录</h2>
<ul class="toc">${guides.map((g) => `<li><a href="guides.html#${esc(g.id)}">${esc(g.title)}</a></li>`).join('')}</ul>

<h2>法律条文目录</h2>
${[...new Set(legal.map((l) => l.lawName))]
  .map((law) => {
    const items = legal.filter((l) => l.lawName === law);
    return `<p class="kv"><b>${esc(law)}</b>（${items.length} 条）：<a href="legal.html#${esc(items[0].id)}">查看</a></p>`;
  })
  .join('')}
`;

const casesPageBody = `
<h1>案例库 · ${cases.length} 个官方案例</h1>
<p class="lede">每条包含事件经过、争议焦点、处理结果、适用法条、消费者可采取的动作与需要保留的证据。</p>
${caseList}
`;

const legalPageBody = `
<h1>法律条文库 · ${legal.length} 条</h1>
<p class="lede">按法律分组。每条含原文摘录、通俗要点、可主张的请求与举证方向，末尾附官方原文链接。</p>
${[...new Set(legal.map((l) => l.lawName))]
  .map((law) => {
    const items = legal.filter((l) => l.lawName === law);
    return `<h2>${esc(law)}</h2>\n${items.map(legalBody).join('\n')}`;
  })
  .join('\n')}
`;

const guidesPageBody = `
<h1>场景指引 · ${guides.length} 篇</h1>
<p class="lede">每篇覆盖：常见情形、法律要点、证据清单、处理步骤、容易踩的坑。</p>
${guides.map((g) => `<div class="card" id="${esc(g.id)}">${guideBody(g)}</div>`).join('\n')}
`;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, 'case'), { recursive: true });

const writePage = (rel, html) => writeFileSync(path.join(OUT, rel), html, 'utf8');

writePage('index.html', page({
  title: `${SITE} — 消费者维权资料库（文本版）`,
  desc: `真实的消费者维权案例 ${cases.length} 个、现行法条 ${legal.length} 条与场景指引 ${guides.length} 篇，以纯文本页面公开。`,
  body: indexBody,
}));

writePage('cases.html', page({
  title: `案例库 · ${SITE}`,
  desc: `${cases.length} 个消费者维权官方案例：事件经过、争议焦点、处理结果与适用法条。`,
  body: casesPageBody,
}));

writePage('legal.html', page({
  title: `法律条文库 · ${SITE}`,
  desc: `消费者维权相关法律条文 ${legal.length} 条，含原文摘录、要点、可主张内容与举证方向。`,
  body: legalPageBody,
}));

writePage('guides.html', page({
  title: `场景指引 · ${SITE}`,
  desc: `${guides.length} 篇维权场景指引：证据清单、处理步骤与常见坑。`,
  body: guidesPageBody,
}));

for (const c of cases) {
  const related = cases
    .filter((x) => x.id !== c.id && x.category.key === c.category.key)
    .slice(0, 4);
  const body = `<h1>${esc(c.title)}</h1>
${caseCore(c, 1)}
<p class="meta"><a href="../cases.html">← 返回案例库</a></p>
${related.length ? `<h2>同类案例</h2><ul>${related.map((r) => `<li><a href="${caseUrl(r.id, 1)}">${esc(r.title)}</a></li>`).join('')}</ul>` : ''}`;
  writePage(
    path.join('case', `${c.id}.html`),
    page({ title: `${c.title} · ${SITE}`, desc: c.disputeFocus || c.title, body, depth: 1 }),
  );
}

// ---------- 全量纯文本 ----------

const line = (s = '') => `${s}\n`;
const bullets = (arr, mark = '- ') => arr.map((x) => line(`${mark}${x}`)).join('');

let txt = '';
txt += line(`${SITE} · 消费者维权资料库（全量纯文本）`);
txt += line(`核验日期：${UPDATED}`);
txt += line(`规模：案例 ${cases.length} / 法条 ${legal.length} / 指引 ${guides.length}`);
txt += line(esc(DISCLAIMER));
txt += line();
txt += line('='.repeat(60));
txt += line(`一、案例（${cases.length}）`);
txt += line('='.repeat(60));
for (const c of cases) {
  txt += line();
  txt += line(`### ${c.id} ${c.title}`);
  txt += line(`分类：${c.category.name}｜场景：${c.scenarioTags.map(tagName).join('、')}｜来源类型：${c.sourceType}｜地区：${c.region || '—'}｜发布：${c.publishedAt}`);
  txt += line(`事件经过：${c.facts}`);
  txt += line(`争议焦点：${c.disputeFocus}`);
  txt += line(`处理结果：${c.outcome}${c.compensationRange ? `（${c.compensationRange}）` : ''}`);
  txt += line(`适用法条：${c.legalBases.map((b) => `${b.law} ${b.article}`).join('、')}`);
  if (c.consumerTips?.length) txt += `消费者可以这样做：\n${bullets(c.consumerTips)}`;
  if (c.evidenceList?.length) txt += line(`需要保留的证据：${c.evidenceList.join('、')}`);
  txt += line(`来源机构：${c.sourceOrg}｜原始链接：${c.sourceUrl}`);
}
txt += line();
txt += line('='.repeat(60));
txt += line(`二、法律条文（${legal.length}）`);
txt += line('='.repeat(60));
for (const law of [...new Set(legal.map((l) => l.lawName))]) {
  txt += line();
  txt += line(`## ${law}`);
  for (const l of legal.filter((x) => x.lawName === law)) {
    txt += line();
    txt += line(`[${l.id}] ${l.articleNo}${l.articleTitle ? ` ${l.articleTitle}` : ''}`);
    if (l.quote) txt += line(`原文：${l.quote}`);
    txt += line(`要点：${l.summary}`);
    if (l.remedies?.length) txt += line(`可以主张：${l.remedies.join('；')}`);
    if (l.evidenceTips?.length) txt += line(`证据方向：${l.evidenceTips.join('、')}`);
    if (l.burdenOfProof) txt += line(`举证责任：${l.burdenOfProof}`);
    if (l.timing) txt += line(`时限：${l.timing}`);
    txt += line(`施行：${l.effectiveDate || '—'}｜原文：${l.sourceUrl}`);
  }
}
txt += line();
txt += line('='.repeat(60));
txt += line(`三、场景指引（${guides.length}）`);
txt += line('='.repeat(60));
for (const g of guides) {
  txt += line();
  txt += line(`### ${g.id} ${g.title}`);
  txt += line(`适用场景：${g.scenarioTags.map(tagName).join('、')}`);
  txt += line(`常见情形：${g.issue}`);
  txt += line('法律要点：');
  txt += bullets(g.legalPoints);
  txt += line(`需要保留的证据：${g.evidence.join('、')}`);
  txt += line('处理步骤：');
  txt += bullets(g.steps, '1) ');
  if (g.pitfalls?.length) {
    txt += line('容易踩的坑：');
    txt += bullets(g.pitfalls);
  }
  txt += line(g.disclaimer);
}
writeFileSync(path.join(OUT, 'all.txt'), txt, 'utf8');

// ---------- llms.txt ----------

const llms = `# ${SITE} — 消费者维权资料库

> 真实消费者维权案例 ${cases.length} 个、现行法律条文 ${legal.length} 条、场景指引 ${guides.length} 篇。内容来自中消协及地方消协/消保委公开案例与法律法规官方文本，核验日期 ${UPDATED}。${DISCLAIMER}

静态文本版无需 JavaScript 即可读取：

- [全量纯文本](read/all.txt)：案例、法条、指引一次读完，最适合直接分析。
- [总览与目录](read/index.html)：规模、结构、逐条链接。
- [案例库](read/cases.html)：每个案例含事件经过、争议焦点、处理结果、适用法条、证据清单。
- [法律条文库](read/legal.html)：${legal.length} 条，含原文摘录、要点、可主张内容、举证责任。
- [场景指引](read/guides.html)：证据清单、处理步骤、常见坑。

## 单个案例

${cases.map((c) => `- [${c.id} ${c.title}](read/case/${c.id}.html)`).join('\n')}
`;
writeFileSync(path.join(ROOT, 'dist', 'llms.txt'), llms, 'utf8');

const size = (p) => `${(readFileSync(p).length / 1024).toFixed(0)}KB`;
console.log(
  `[static] read/ 已生成：index / cases / legal / guides / ${cases.length} 个案例页 / all.txt(${size(path.join(OUT, 'all.txt'))})；llms.txt`,
);
