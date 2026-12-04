# 维权资料库

「消费有解」的案例与法条都放在这里。数据来自公开官方渠道，已经脱敏、结构化、切好块，前端可以直接读。

## 里面有什么

| 内容 | 数量 | 位置 |
| --- | ---: | --- |
| 真实案例 | 37 | `data/cases.jsonl` |
| 法律条文 | 59 | `data/legal_provisions.jsonl` |
| 场景维权指引 | 8 | `data/scenario_guides.jsonl` |
| 场景标签 | 20 | `data/taxonomy.json` |
| 网页分类切块 | 123 | `chunks/` |
| 前端可读版本 | — | `library/` |

案例来自中消协及地方消协、消保委公开案例，法条来自法律法规官方公开文本，每条都留有 `source_url`。核验日期 2026-11-19（CASE-018~037 新增并核验；原有 17 条核验于 2026-11-12）。

覆盖的案例类型：宠物医疗、网购显示器、台风酒店退款、修脚店三无产品、教培跑路、APP 预充值、汽车格式条款、健身私教、大学生培训贷、婚恋服务、保健品会销、电视运输损坏、电动车缺陷、健身房摔伤、塑身衣虚假宣传、婚宴订金、外卖榴莲品种不符；新增：定制家具材质不符、物业装修押金、网购瓷砖色差、AI 虚拟人直播虚假宣传、虚假助农直播、酒店直播谎称五星、直播卖课、公考对赌退款、健身房跑路、健身结业拒退、水务强制充值、瑜伽肖像擅用、瘦身糖果含西布曲明、零食虚标零添加、酒店房型不实、旅拍一客一洗、机动车检测不实报告、网店售侵权运动鞋、硒鼓虚标生产日期、养生馆恐吓老人。

## 目录

```
kb/
├─ data/            原始数据，唯一数据源
├─ library/         派生数据，前端直接读（不要手改）
├─ chunks/          按网页分类切好的 chunk（jsonl + 可读 md）
├─ index/           RAG 文档与统计
├─ schema/          三个 JSON Schema，前后端共用
├─ scripts/         生成、校验、脱敏、匹配、切块、建库脚本
├─ exports/         给运营法务看的 CSV
├─ docs/            数据治理、来源台账、原始包文档
└─ tests/           脱敏单元测试
```

## 前端怎么读

`library/` 下的文件已经是前端友好的结构，直接 import 即可：

```ts
import cases from '../../kb/library/cases.json';
import legal from '../../kb/library/legal.json';
import guides from '../../kb/library/guides.json';
import categories from '../../kb/library/categories.json';
```

- `cases.json` — 17 条案例，字段为驼峰命名。`author` 固定为「官方」。
- `legal.json` — 59 条法条，含 `quote`（原文摘录）、`summary`（要点）、`remedies`、`evidenceTips`。
- `guides.json` — 8 张场景操作卡，含 `steps`、`evidence`、`pitfalls`。
- `categories.json` — 10 个分类，每个带 `caseIds` / `legalIds` / `guideIds`，用于筛选和关联推荐。
- `index.json` — 统计与免责声明。

改了 `data/` 里的原始数据后，重新生成：

```bash
python scripts/build_library.py
```

## 署名约定

真实案例在界面上**一律署名为「官方」**（`author: "官方"`，`authorType: "official"`），不显示具体的消协或消保委名称。

原因有两个：一是不让界面出现众多个机构名造成识别困难，二是避免读者把机构名称误读成对该条内容的背书。

具体来源机构仍保留在 `sourceOrg` 和 `sourceUrl` 里，只用于溯源和合规核查，不在界面展示。这一条不要改。

## 数据字段

案例：

```json
{
  "id": "CASE-001",
  "title": "宠物医院用药后犬只失明，消保委调解赔偿3万元",
  "author": "官方",
  "category": { "key": "other", "name": "其他消费" },
  "scenarioTags": ["pet", "health_beauty"],
  "facts": "……",
  "disputeFocus": "……",
  "outcome": "……",
  "compensationRange": "约3万元",
  "legalBases": [{ "law": "中华人民共和国消费者权益保护法", "article": "第八条" }],
  "consumerTips": ["……"],
  "evidenceList": ["……"],
  "sourceUrl": "https://……"
}
```

法条：

```json
{
  "id": "LAW-CL-008",
  "lawName": "中华人民共和国消费者权益保护法",
  "articleNo": "第八条",
  "articleTitle": "知情权",
  "quote": "消费者享有知悉其购买、使用的商品或者接受的服务的真实情况的权利。",
  "summary": "……",
  "remedies": ["……"],
  "evidenceTips": ["……"],
  "textType": "excerpt"
}
```

`textType` 为 `excerpt` 时 `quote` 是条文原文，可以直接引用；为 `summary` 时是转述，界面上要写「要点」。

## 用之前的几个前提

- **不是法律意见。** 所有输出都要带「仅供参考，不构成法律意见；重大事项请咨询执业律师」。
- **案例不是判例。** 大部分是消协调解，不是法院判决，文案里不能写「法院判了」。
- **覆盖不均衡。** 家装房产已有 3 条案例，直播带货 4 条，个人信息 1 条；自动续费、大数据杀熟仍只有指引没有案例（官方原文页无法打开，未能入库，见 work/new-cases-20261119/sources.md）。
- **脱敏是规则加人工。** `docs/data-governance.md` 写了规则覆盖范围，上线 UGC 前还要补用户协议、隐私政策、投诉与删除机制。

更细的来源台账、脱敏规则、新增案例流程见 `docs/PACKAGE-README.md`、`docs/data-governance.md`、`docs/sourcing-log.md`。
