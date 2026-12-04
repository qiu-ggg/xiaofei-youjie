# 消费有解 · 维权资料库（种子包 v0.1）

给 **PAYATHON 2026 · Vibe Pay 赛道** 的消费者维权社区做冷启动用：把公开的真实案例和现行法律条文，整理成可匹配、可脱敏、可继续扩量的结构化资料库。

核心目标不是“做一个法律百科”，而是支撑这条产品链路：

> 用户描述问题 → 匹配相似案例 → 给出对应法条与证据清单 → 生成可执行的维权步骤 → 付费解锁完整报告。

## 现在有什么

| 内容 | 数量 | 说明 |
| --- | ---: | --- |
| 法律条文 | **59 条** | 覆盖消法、消保条例、民法典、食品安全法、产品质量法、电子商务法 |
| 真实案例 | **17 个** | 来自中消协及地方消协/消保委公开案例，全部保留来源链接 |
| 场景指引 | **8 个** | 自动续费、大数据杀熟、直播带货、预付卡、七日无理由、食品异物、个人信息、老年会销 |
| 场景标签 | **20 个** | 可用于检索、推荐、运营看板 |
| RAG 文档 | **84 条** | 已导出为统一的 `doc_id / text / metadata` 格式 |
| 分类切块 | **123 个 chunk** | 按网页的 8 个案例分类 + 2 个辅助分类切块，每个 chunk 头部带类别索引 |

案例覆盖：宠物医疗、网购显示器、台风酒店退款、修脚店三无产品、教培跑路、APP 预充值、汽车格式条款、健身私教、大学生培训贷、婚恋服务、保健品会销、电视运输损坏、电动车缺陷、健身房摔伤、塑身衣虚假宣传、婚宴订金、外卖榴莲品种不符。

## 目录

```
consumer-rights-kb/
├─ data/
│  ├─ legal_provisions.jsonl   # 法条（结构化）
│  ├─ cases.jsonl              # 真实案例（已脱敏改写）
│  ├─ scenario_guides.jsonl    # 场景维权指引
│  └─ taxonomy.json            # 20 个场景分类
├─ schema/                     # JSON Schema，前后端/入库共用
├─ scripts/
│  ├─ seed_data.py             # 种子数据源 + 生成 CSV/JSONL
│  ├─ desensitize.py           # 中文 PII 脱敏（规则版，可解释）
│  ├─ validate.py              # 数据校验 + 覆盖率报告
│  ├─ match.py                 # 轻量中文匹配（BM25 思路的 cosine 基线）
│  ├─ export_for_rag.py        # 导出 embedding / 向量库文档
│  ├─ build_chunks.py          # 按网页分类切块 + 添加类别索引
│  └─ validate_chunks.py       # 切块校验
├─ tests/                      # 脱敏单元测试
├─ exports/                    # 给运营/法务看的 CSV（UTF-8 BOM，Excel 可直接开）
├─ index/                      # RAG 文档与统计
├─ chunks/                     # 按类别切好的 chunk（jsonl + 可读 md）
└─ docs/
   ├─ data-governance.md       # 数据合规与脱敏规则
   ├─ sourcing-log.md          # 来源台账
   └─ validation-report.md     # 最近一次校验结果
```

## 快速开始

在 `consumer-rights-kb/` 目录下执行（Windows 示例，macOS/Linux 把 `python` 换成 `python3`）：

```bash
# 1. 重新生成 JSONL/CSV（改了 seed_data.py 后执行）
python scripts/seed_data.py

# 2. 校验：字段、标签、法条引用、PII 残留
python scripts/validate.py

# 3. 跑一条匹配，看看效果
python scripts/match.py --query "健身房办卡后跑路，剩余私教课能退吗" --top 5

# 4. 只看法条 / 只看案例 / 只看指引
python scripts/match.py -q "外卖吃出异物" --type legal
python scripts/match.py -q "直播间买的护肤品货不对板" --type cases

# 5. 导出 RAG 文档
python scripts/export_for_rag.py

# 6. 按网页分类切块，并在每个 chunk 头部写类别名
python scripts/build_chunks.py
python scripts/validate_chunks.py
```

`match.py` 不依赖第三方库，直接用 Python 标准库。它把中文切成字符 bigram，做 IDF 加权 cosine，属于**可解释的基线**；正式版建议换成 embedding + 向量库，但这份基线足够支撑黑客松演示。

## 切块与分类索引

`chunks/` 是按演示网页的分类重新切好的版本。分类不是猜的，是从前端 bundle 的 `cases-*.js` 里提取的 8 个：

`数码家电`、`预付卡`、`教育培训`、`家装房产`、`旅游出行`、`食品餐饮`、`服饰美妆`、`汽车出行`

另外补两个辅助分类：`general`（通用维权规则）和 `other`（宠物、婚恋等）。

每个 chunk 的第一行就是类别名，第二行是机器可读索引：

```text
# 预付卡

【类别索引】预付卡（prepaid）
【文档类型】真实案例
【案例标题】……
```

规则：

- **案例**：一个案例只进一个主分类，避免重复。
- **法条**：同一条法条可在多个适用分类下各出现一次，每个副本头部都是对应类别名。
- **指引**：一个指引一个主分类。

文件：

- `chunks/all_chunks.jsonl`：全部 123 个 chunk
- `chunks/manifest.json`：分类和数量
- `chunks/by_category/01_digital.jsonl` … `10_other.jsonl`
- `chunks/by_category/*.md`：给人直接翻的可读版
- `chunks/README.md`：切块规则与使用示例

当前校验：**123 chunks，0 error，0 warning**；17 个案例、59 条法条、8 个指引全部至少进入一个分类。

## 数据模型

### 法条 `legal_provisions.jsonl`

```json
{
  "id": "LAW-CL-055",
  "law_name": "中华人民共和国消费者权益保护法",
  "article_no": "第五十五条",
  "article_title": "欺诈退一赔三",
  "summary": "……",
  "quote": "……",
  "tags": ["online_shopping", "food_safety"],
  "remedies": ["退还价款", "三倍惩罚性赔偿"],
  "evidence_tips": ["虚假宣传证据", "付款凭证"],
  "burden_of_proof": "……",
  "timing": "……",
  "source_url": "https://……",
  "text_type": "excerpt"
}
```

- `text_type`：`excerpt`（条文摘录）/ `summary`（要点转述）。引用原文时优先用 `quote`，做产品解释时用 `summary`。
- `source_url` 指到官方公开文本；`verified_at` 记录核验日期。
- 法律文本本身不是著作权法意义上的“作品”（《著作权法》第五条），可以摘录；但**法条解读**是我们自己写的，不要直接抄竞品。

### 案例 `cases.jsonl`

```json
{
  "id": "CASE-008",
  "title": "健身私教诱导办三张信用卡买课，退课被索30%违约金",
  "source_type": "消协调解",
  "source_org": "青岛市市北区消费者权益保护委员会",
  "source_url": "https://cca.org.cn/single/11215/58115.html",
  "region": "山东",
  "scenario_tags": ["prepaid", "health_beauty", "format_contract"],
  "facts": "……",
  "dispute_focus": "……",
  "outcome": "……",
  "compensation_range": "1.6万元",
  "legal_bases": [{"law": "中华人民共和国消费者权益保护法", "article": "第二十六条"}],
  "consumer_tips": ["……"],
  "evidence_list": ["……"],
  "privacy_level": "public_anonymized",
  "anonymization_notes": "……",
  "is_synthetic": false,
  "quality_score": 4
}
```

三条硬规则：

1. **`is_synthetic` 必须为 `false`**。这个文件只放真实案例；合成数据另开文件并显式标注，不能混进来。
2. **每条案例必须有 `source_url`**，且能点开看到原始发布页。
3. **`facts` 是改写，不是复制**。只保留法律上必要的事实，去掉可识别信息。

`compensation_range` 用“约3万元”“1.6万元”“未披露”这种粒度，不追求精确到元。

### 场景指引 `scenario_guides.jsonl`

不是案例，是针对高频问题的“维权操作卡”：问题、法律要点、证据、步骤、坑。它解决冷启动阶段“案例还不够多”的问题，也能直接变成付费报告的模板。

## 脱敏怎么做

`scripts/desensitize.py` 是规则版，优点是可解释、可审计、可离线跑；缺点是中文人名/公司名不可能 100% 靠正则。

覆盖：

| 类型 | 处理 |
| --- | --- |
| 身份证 / 银行卡 | 整段替换为 `[身份证号已脱敏]` / `[银行卡号已脱敏]` |
| 手机号 / 座机 | `[手机号已脱敏]` / `[电话已脱敏]` |
| 邮箱 / 微信 / QQ | `[邮箱已脱敏]` / `[社交账号已脱敏]` |
| 案号 | `[案号已脱敏]` |
| 详细地址 | `[地址已脱敏]` |
| 姓名（“王女士”“张三，”等） | `[姓名已脱敏]` |
| 公司/门店/医院 | `[主体已脱敏]` |
| 车牌 | `[车牌已脱敏]` |
| 日期 | 只保留年份（`2023年`） |
| 金额 | 默认保留；`--strict` 时替换为 `[金额已脱敏]` |

```bash
python scripts/desensitize.py --input raw.txt --output clean.txt --report report.json
python scripts/desensitize.py --text "张三 13800138000" --strict
```

跑测试：

```bash
python -m unittest discover -s tests -v
```

**规则版之后必须人工复核一遍**，尤其是：小地名 + 职业 + 时间组合、未成年人、性侵/家暴等敏感案件、以及“某公司”仍可能被上下文推断出来的情况。

## 新增一个案例的标准流程

1. **选源**：只从消协/消保委、法院、市场监管、检察院等官方公开渠道取；不爬需要登录/验证码的裁判文书网，不买“案例包”。
2. **留档**：把 URL、发布机构、发布时间记到 `docs/sourcing-log.md`。
3. **改写**：用自己的话写 `facts`，只留法律相关事实；不要复制原文段落。
4. **脱敏**：先跑 `desensitize.py`，再人工检查人名、公司、地址、案号、具体日期。
5. **结构化**：补 `scenario_tags`、`dispute_focus`、`outcome`、`legal_bases`、`consumer_tips`、`evidence_list`。
6. **入库校验**：`python scripts/validate.py`，0 error 才算完成。
7. **抽样复核**：至少另一个人读一遍，确认没有把“调解结果”写成“法院判决”，没有编造金额。

## 在 Vibe Pay 产品里怎么用

一个可演示的付费点设计：

- **免费**：匹配到 1 条相似案例 + 1 条法条 + 一句“你可能可以主张什么”。
- **付费解锁（例如 1.9–9.9 元）**：完整 3–5 条相似案例、法条组合、证据清单、行动步骤、可下载的维权函模板。
- **交付物**：一份带来源链接的“维权方案卡”，用户可保存/分享；分享带来新用户，形成社区冷启动飞轮。

匹配接口可以直接包 `scripts/match.py` 的 `search()`，也可以把 `index/documents.jsonl` 灌进向量库。建议线上用 embedding 召回，再用 `scenario_tags` 和 `source_type` 做过滤，最后用 LLM 生成解释。

## 已知边界（别在路演时踩）

- **不是法律意见**。所有输出都要带“仅供参考，不构成法律意见；重大事项请咨询执业律师”。
- **案例不是判例**。大部分是消协调解，不是法院判决，不能写成“法院判了”。
- **覆盖不均衡**：健康/预付/格式条款多，直播、自动续费、大数据杀熟、个人信息目前只有指引没有案例。下一轮优先补这四类。
- **没有做裁判文书批量采集**。裁判文书网有登录/验证码/使用限制，批量抓取风险高；目前只用官方主动公开的典型案例。
- **脱敏是规则 + 人工**，不是自动化合规。上线 UGC 前必须补用户协议、隐私政策、侵权投诉与删除机制。

## 下一步建议

1. 把案例扩到 50–100 个，优先补直播带货、自动续费、算法定价、个人信息。
2. 给每个场景配 3–5 个“证据模板”和 1 个“维权函模板”，提高付费交付的感知价值。
3. 用 `text-embedding-3-small` 或国内可用 embedding 重建索引，`match.py` 只保留为离线兜底。
4. 找一位执业律师做 2 小时抽样复核，把“法律依据”从“看起来对”变成“敢给用户看”。
5. 上线前补：用户协议、隐私政策、UGC 审核规范、侵权通知-删除流程、未成年人保护。

---

数据核验日期：2026-11-12。案例与法条均来自公开官方渠道，详见 [sourcing-log.md](docs/sourcing-log.md) 与 [data-governance.md](docs/data-governance.md)。