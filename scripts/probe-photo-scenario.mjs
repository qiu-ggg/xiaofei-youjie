// Reproduce the exact phone scenario (2026-11-26 ~15:09):
// user typed "我买东西被坑了", then uploaded a photo of a database textbook
// page about triggers. The photo message sent to /api/agent was the raw
// JSON string shown in the screenshot.
const { buildQueryContext, rankCases} = await import('../server/lib/retrieval.js');

const photoMsg = `{"description": "一张数据库教科书内页的照片，页面内容是触发器的定义与语法讲解，页面上方有黑色带状遮挡。", "factsText": "书页上可见英文注释，包含 CREATE TRIGGER 触发器名，（BEFORE | AFTER）{触发事件} ON 表名，REFERENCING (OLD AS 变量， NEW AS 变量），FOR EACH {ROW | STATEMENT}，[WHEN <触发条件> <触发动作体>；正文以一至三分条讲述，依次为「触发器」「触发器名」「触发器类型」；①中提到触发事件可以是 INSERT、DELETE 等，并写「AFTER/BEFORE 是触发事件的……BEFORE 则表示在触发事件的执行之前就激活触发」；⑤中提到触发器按发动动作的间隔尺寸可分为行级（ROW）和语句级触发器（FOR EACH STATEMENT），并写「如果是行级触发器，那么 UPDATE 一条影响多行，就触发多少次」；⑥中提到「如果省 WHEN 触发条件，则触发动作体在触发器被激活后……」；⑦中提到触发动作体可以是各类 PL/SQL 或 过程，行级触发器中可引用 NEW 或 OLD；页面底部一半写「如果触发动作体执行失败，激活触发器的事件"}`;

// agent.js buildMergedQuestion: question first, then history user contents.
const merged = `${photoMsg}\n我买东西被坑了`;

const ctx = buildQueryContext(merged, '');
console.log('searchText tail:', ctx.searchText.slice(-60));
console.log('focus:', ctx.focus);
console.log('focusKeywords:', ctx.focusKeywords);
console.log('category:', ctx.category.category.key, ctx.category.category.name, '| source:', ctx.category.source);
console.log('tags:', ctx.inferredTags);
console.log('extracted amounts:', ctx.extracted.amounts, 'dates:', ctx.extracted.dates);

const { ranked} = rankCases(ctx, 'hybrid-rerank');
console.log('\nTop 5:');
for (const s of ranked.slice(0, 5)) {
console.log(` ${s.similarity} ${s.item.id} 「${s.item.title}」 dims=${JSON.stringify(s.dimensions)} sharedTags=${JSON.stringify(s.sharedTags)}`);
}

// Control: same question WITHOUT the photo message (text only).
const ctx2 = buildQueryContext('我买东西被坑了', '');
console.log('\n--- control: text only "我买东西被坑了" ---');
console.log('focus:', ctx2.focus, '| category:', ctx2.category.category.key, '| tags:', ctx2.inferredTags);
const r2 = rankCases(ctx2, 'hybrid-rerank');
for (const s of r2.ranked.slice(0, 3)) {
console.log(` ${s.similarity} ${s.item.id} 「${s.item.title}」`);
}

// Control 2: photo message with factsText only (no JSON wrapper, no description word 照片 in description? factsText has no 照片）.
const factsOnly = '书页上可见英文注释，包含 CREATE TRIGGER 触发器名，（BEFORE | AFTER）{触发事件} ON 表名，REFERENCING (OLD AS 变量， NEW AS 变量），FOR EACH {ROW | STATEMENT}';
const ctx3 = buildQueryContext(`${factsOnly}\n我买东西被坑了`, '');
console.log('\n--- control: factsText only + text ---');
console.log('focus:', ctx3.focus, '| category:', ctx3.category.category.key, '| tags:', ctx3.inferredTags);
const r3 = rankCases(ctx3, 'hybrid-rerank');
for (const s of r3.ranked.slice(0, 3)) {
console.log(` ${s.similarity} ${s.item.id} 「${s.item.title}」`);
}
