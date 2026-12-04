// End-to-end reproduction of the exact phone scenario (2026-11-26 ~15:09)
// against a local server with no LLM key (deterministic fallback, same as
// the HAB eval): user typed "我买东西被坑了", then sent the photo message
// (raw JSON as shown in the screenshot). Checks the response no longer
// attributes 肖像权 to the user and no longer leads with the yoga case.
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;
delete process.env.LLM_MODEL;

const { default: app} = await import('../server/app.js');
const { default: agentRouter} = await import('../server/routes/agent.js');
const stack = app.router.stack;
app.use('/api/agent', agentRouter);
const agentLayer = stack.pop();
stack.splice(stack.length - 1, 0, agentLayer);
const server = await new Promise((resolve) => {
const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

const photoMsg = `{"description": "一张数据库教科书内页的照片，页面内容是触发器的定义与语法讲解，页面上方有黑色带状遮挡。", "factsText": "书页上可见英文注释，包含 CREATE TRIGGER 触发器名，（BEFORE | AFTER）{触发事件} ON 表名，REFERENCING (OLD AS 变量， NEW AS 变量），FOR EACH {ROW | STATEMENT}，[WHEN <触发条件> <触发动作体>；正文以一至三分条讲述，依次为「触发器」「触发器名」「触发器类型」；①中提到触发事件可以是 INSERT、DELETE 等，并写「AFTER/BEFORE 是触发事件的……BEFORE 则表示在触发事件的执行之前就激活触发」；⑤中提到触发器按发动动作的间隔尺寸可分为行级（ROW）和语句级触发器（FOR EACH STATEMENT），并写「如果是行级触发器，那么 UPDATE 一条影响多行，就触发多少次」；⑥中提到「如果省 WHEN 触发条件，则触发动作体在触发器被激活后……」；⑦中提到触发动作体可以是各类 PL/SQL 或 过程，行级触发器中可引用 NEW 或 OLD；页面底部一半写「如果触发动作体执行失败，激活触发器的事件"}`;

async function post(body) {
const res = await fetch(`${base}/api/agent`, {
method: 'POST',
headers: { 'Content-Type': 'application/json'},
body: JSON.stringify(body),
});
return res.json();
}

console.log('=== 1. exact phone scenario: photo msg + history "我买东西被坑了" ===');
const r1 = await post({
question: photoMsg,
history: [{ role: 'user', content: '我买东西被坑了'}],
});
console.log('needsMoreInfo:', r1.needsMoreInfo, '| headline:', r1.headline, '| focus:', r1.focus);
console.log('summary:', r1.summary);
console.log('questions:', JSON.stringify(r1.questions || []));
console.log('similarCases:', (r1.similarCases || []).map((c) => `${c.id}@${c.similarity}`).join(', ') || '(none)');
console.log('summary mentions 肖像:', String(r1.summary || '').includes('肖像'));
console.log('summary mentions 你提到:', String(r1.summary || '').includes('你提到'));

console.log('\n=== 2. gym-card refund (standard case) ===');
const r2 = await post({ question: '健身房办了卡充了3000块，现在不给退怎么办？'});
console.log('headline:', r2.headline, '| focus:', r2.focus, '| top1:', (r2.similarCases || [])[0]?.id, (r2.similarCases || [])[0]?.similarity);

console.log('\n=== 3. pet hospital overpriced (standard case) ===');
const r3 = await post({ question: '宠物医院的东西太贵了，想退款，200块，11月5号买的'});
console.log('headline:', r3.headline, '| focus:', r3.focus, '| top1:', (r3.similarCases || [])[0]?.id, (r3.similarCases || [])[0]?.similarity);

console.log('\n=== 4. food poisoning (standard case) ===');
const r4 = await post({ question: '外卖吃出虫子拉肚子了怎么办'});
console.log('headline:', r4.headline, '| focus:', r4.focus, '| top1:', (r4.similarCases || [])[0]?.id, (r4.similarCases || [])[0]?.similarity);

console.log('\n=== 5. scratched phone ¥2999 + date ===');
const r5 = await post({ question: '新买的手机屏幕有划痕，2999元，11月20号买的，能退吗'});
console.log('headline:', r5.headline, '| focus:', r5.focus, '| top1:', (r5.similarCases || [])[0]?.id, (r5.similarCases || [])[0]?.similarity);

console.log('\n=== 6. real portrait complaint (RAG-029, must still work) ===');
const r6 = await post({ question: '瑜伽馆没经过我同意，把我上课的照片拿去做团购广告，我要求道歉赔偿，商家不理我怎么办？'});
console.log('headline:', r6.headline, '| focus:', r6.focus, '| top1:', (r6.similarCases || [])[0]?.id, (r6.similarCases || [])[0]?.similarity);

console.log('\n=== 7. adversarial: meaningless text ===');
const r7 = await post({ question: 'asdfghjkl'});
console.log('needsMoreInfo:', r7.needsMoreInfo, '| headline:', r7.headline, '| focus:', r7.focus);

server.close();
