# 切块与分类索引（chunks）

这份目录把资料库按演示网页的案例分类重新切块。**每个 chunk 的第一行就是类别名称**，后面跟一个机器可读的类别索引：

```text
# 预付卡

【类别索引】预付卡（prepaid）
【文档类型】真实案例
【案例标题】……
```

这样无论是给人看，还是灌进向量库/ES，类别名都在最前面，检索时可以按 `category_key` 过滤，也可以让 embedding 直接“看到”类别语义。

## 分类来源

分类不是我们拍的，是从演示站的前端 bundle（`assets/cases-*.js`）里提取的 8 个案例分类：

| 顺序 | key | 名称 | 案例 | 法条 | 指引 | 合计 |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | `digital` | 数码家电 | 2 | 23 | 5 | 30 |
| 2 | `prepaid` | 预付卡 | 3 | 6 | 1 | 10 |
| 3 | `education` | 教育培训 | 2 | 6 | 0 | 8 |
| 4 | `home` | 家装房产 | 0 | 4 | 0 | 4 |
| 5 | `travel` | 旅游出行 | 2 | 8 | 0 | 10 |
| 6 | `food` | 食品餐饮 | 2 | 8 | 2 | 12 |
| 7 | `apparel` | 服饰美妆 | 2 | 7 | 0 | 9 |
| 8 | `auto` | 汽车出行 | 2 | 8 | 0 | 10 |
| 9 | `general` | 通用维权规则（辅助） | 0 | 22 | 0 | 22 |
| 10 | `other` | 其他消费（辅助） | 2 | 6 | 0 | 8 |

- 前 8 个是网页里真实存在的分类。
- `general` 放跨场景的通用规则（知情权、公平交易、格式条款、欺诈、诉讼时效等），不建议删掉；否则每个分类都要重复放一遍。
- `other` 放宠物、婚恋等网页 8 类覆盖不到的场景，避免资料“无家可归”。

## 切块规则

### 案例：一个案例一个主分类

每个案例只进入一个分类，避免同一条案例在多个分类里重复出现。判断依据是**事实本身**，不是简单取第一个标签。例如：

- 健身房闭店跑路 → `prepaid`
- 健身房楼梯摔伤 → `prepaid`（场景仍是健身房，但法律依据是安全保障义务）
- 宠物医疗 → `other`
- 外卖榴莲品种不符 → `food`

### 法条：按适用类别重复

同一条法条可能同时适用于多个分类（比如《消法》第 26 条格式条款），所以会在多个分类下各出现一次。每个副本的头部都是对应类别名，`chunk_id` 为 `category__LAW-ID`，不会冲突。

使用建议：

- 做向量检索时，**按类别过滤后再召回**，不要在全量里直接取 top-k，否则同一条法条会重复占位。
- 展示结果时按 `source_id` 去重。
- 需要“通用规则”时，把 `general` 一起检索。

### 指引：一个指引一个主分类

8 个场景指引分别归到最相关的分类：

| 指引 | 分类 |
| --- | --- |
| 自动续费 | `digital` |
| 大数据杀熟 | `digital` |
| 直播带货 | `digital` |
| 预付卡跑路 | `prepaid` |
| 七日无理由退货 | `digital` |
| 食品异物/过期 | `food` |
| 个人信息与营销骚扰 | `digital` |
| 老年人保健品会销 | `food` |

## 文件结构

```text
chunks/
├─ all_chunks.jsonl              # 全部 123 个 chunk
├─ manifest.json                 # 分类、数量、生成规则
├─ validation-report.md          # 切块校验结果
├─ README.md
└─ by_category/
   ├─ 01_digital.jsonl / .md
   ├─ 02_prepaid.jsonl / .md
   ├─ 03_education.jsonl / .md
   ├─ 04_home.jsonl / .md
   ├─ 05_travel.jsonl / .md
   ├─ 06_food.jsonl / .md
   ├─ 07_apparel.jsonl / .md
   ├─ 08_auto.jsonl / .md
   ├─ 09_general.jsonl / .md
   └─ 10_other.jsonl / .md
```

`.jsonl` 给程序用；`.md` 给运营/法务直接翻，每个 chunk 之间用 `---` 分隔。

## Chunk 字段

```json
{
  "chunk_id": "prepaid__CASE-008",
  "category_key": "prepaid",
  "category_name": "预付卡",
  "category_order": 2,
  "category_source": "web",
  "doc_type": "case",
  "source_id": "CASE-008",
  "title": "健身私教诱导办三张信用卡买课，退课被索30%违约金",
  "text": "# 预付卡\n\n【类别索引】预付卡（prepaid）\n……",
  "metadata": {
    "scenario_tags": ["prepaid", "health_beauty", "format_contract"],
    "source_type": "消协调解",
    "source_url": "https://cca.org.cn/single/11215/58115.html"
  }
}
```

- `text`：建议的 embedding 输入，已包含类别名和全部关键字段。
- `category_key`：过滤字段，和前端 URL 的 `category` 参数一致。
- `doc_type`：`case` / `legal` / `guide`。
- `source_id`：回连原始数据（`CASE-*` / `LAW-*` / `GUIDE-*`），用于去重和溯源。

## 重建与校验

```bash
python scripts/build_chunks.py
python scripts/validate_chunks.py
```

校验会检查：

- 每个 chunk 的头部是否以 `# 类别名` + `【类别索引】` 开头
- `chunk_id` 是否唯一
- 分类是否存在、计数是否与 manifest 一致
- 17 个案例、59 条法条、8 个指引是否都至少进入一个 chunk
- 是否残留手机号/身份证/邮箱/案号

当前结果：**123 chunks，0 error，0 warning**。

## 一个使用示例

```python
import json

chunks = [json.loads(line) for line in open("chunks/all_chunks.jsonl", encoding="utf-8")]

# 只看“预付卡”分类下的案例 + 通用规则
selected = [
    c for c in chunks
    if c["category_key"] in {"prepaid", "general"}
    and c["doc_type"] in {"case", "legal"}
]

# embedding 输入直接用 c["text"]
print(selected[0]["text"])
```

如果之后前端分类改了，只需要改 `scripts/build_chunks.py` 里的 `CATEGORIES` / `CASE_PRIMARY` / `LEGAL_CATEGORIES`，重新跑两个命令即可。