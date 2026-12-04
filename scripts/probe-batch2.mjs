#!/usr/bin/env node
// 批次2抽查：新案例 top-3 可检索 + 新法条可被检索到。
// 用法：node scripts/probe-batch2.mjs
// 法条“可检索到”分两条路径：
//   (a) 检索信号：相关提问的 ctx.inferredLawIds 包含该法条（参与排序打分）；
//   (b) 展示路径：相关提问的前 3 名案例的 legalBases 引用该法条（智能体回答里会出现）。
// 库里原有 14 条法条也无案例引用（仅走 (a)），与本批 6 条未引用新法条一致。
import { buildQueryContext, rankCases, caseLawIds } from '../server/lib/retrieval.js';

const CASE_CHECKS = [
  ['CASE-066', '新买的混动汽车三个月内三次动力受限，修了三次还是坏，能退车吗'],
  ['CASE-067', '在美容工作室做了胶原蛋白填充，花了五万多没效果，店里没有医疗许可证，能退钱吗'],
  ['CASE-068', '寄的保价白酒碎了，快递只肯按市价赔1200，保价了3000，该赔多少'],
  ['CASE-069', '刚买的干衣机里面有绒毛，怀疑是别人用过的，能换新的吗'],
  ['CASE-070', '8000块买的按摩椅用了不到一个月就异响，修完更响了，商家说过了退货期只修不退'],
  ['CASE-071', '美容院套餐卡写着特惠不退不换，用了几次想退剩下的钱，商家只肯退一部分'],
];

const LAW_CHECKS = [
  // [lawId, question, expectDisplay] — expectDisplay=true 表示应有新案例引用它并进前3
  ['LAW-AT-018', '汽车三包有效期是几年，包修期是几年', false],
  ['LAW-AT-024', '新买的混动汽车三个月内三次动力受限，修了三次还是坏，能退车吗', true],
  ['LAW-EX-027', '寄的保价白酒碎了，快递只肯按市价赔1200，保价了3000，该赔多少', true],
  ['LAW-CL-016', '刚买的干衣机里面有绒毛，怀疑是别人用过的，能换新的吗', true],
  ['LAW-CL-027', '在美容院被工作人员骂了还搜身，怎么办', false],
  ['LAW-PI-069', 'APP泄露我的个人信息造成损失，能要求赔偿吗', false],
  ['LAW-FS-067', '买的预包装食品标签上没有生产者名称和生产日期，怎么办', false],
  ['LAW-CC-1202', '买的产品有缺陷把人弄伤了，生产者要负责吗', false],
  ['LAW-AD-056', '看了直播买东西被虚假广告骗了，广告主和直播平台要负责吗', false],
];

let fail = 0;
console.log('== 新案例 top-3 抽查（hybrid-rerank）==');
for (const [id, q] of CASE_CHECKS) {
  const ctx = buildQueryContext(q, '');
  const { ranked } = rankCases(ctx, 'hybrid-rerank');
  const scored = ranked.filter((s) => s.similarity > 0);
  const rank = scored.findIndex((s) => s.item.id === id);
  const ok = rank >= 0 && rank < 3;
  if (!ok) fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} 排名第 ${rank >= 0 ? rank + 1 : '未进榜'} 名 — ${q}`);
  if (!ok) console.log(`   前3名: ${scored.slice(0, 3).map((s) => s.item.id).join(', ')}`);
}

console.log('== 新法条可检索抽查 ==');
for (const [id, q, expectDisplay] of LAW_CHECKS) {
  const ctx = buildQueryContext(q, '');
  const inSignal = ctx.inferredLawIds.includes(id);
  const { ranked } = rankCases(ctx, 'hybrid-rerank');
  const top3 = ranked.filter((s) => s.similarity > 0).slice(0, 3);
  const displayCases = top3.filter((s) => caseLawIds(s.item).has(id)).map((s) => s.item.id);
  const inDisplay = displayCases.length > 0;
  const ok = inSignal && (expectDisplay ? inDisplay : true);
  if (!ok) fail += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${id} 检索信号:${inSignal ? '有' : '无'} 展示路径:${inDisplay ? `有（经 ${displayCases.join(',')}）` : '无（库内无案例引用，与既有14条未引用法条同款）'} — ${q}`,
  );
  if (!inSignal) console.log(`   推断法条: ${ctx.inferredLawIds.slice(0, 10).join(', ')} | 标签: ${ctx.inferredTags.map((t) => t.tag).join(', ')} | 类别: ${ctx.category.category.key}`);
}

console.log(fail === 0 ? '全部通过' : `失败 ${fail} 项`);
process.exit(fail === 0 ? 0 : 1);
