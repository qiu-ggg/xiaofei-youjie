# -*- coding: utf-8 -*-
"""Build category-indexed chunks for the consumer-rights knowledge base.

The demo site uses 8 case categories:
    数码家电 / 预付卡 / 教育培训 / 家装房产 / 旅游出行 / 食品餐饮 / 服饰美妆 / 汽车出行

Each chunk starts with the category name as a heading, followed by a
machine-readable category index. Cases are assigned one primary category;
legal provisions are repeated under each category where they are relevant.

Usage:
    python scripts/build_chunks.py
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"
CHUNKS = BASE / "chunks"
CATEGORY_DIR = CHUNKS / "by_category"
GENERATED_AT = "2026-11-13"

# Exact labels and keys taken from the demo site's cases bundle.
CATEGORIES = [
    {"key": "digital", "name": "数码家电", "order": 1, "source": "web"},
    {"key": "prepaid", "name": "预付卡", "order": 2, "source": "web"},
    {"key": "education", "name": "教育培训", "order": 3, "source": "web"},
    {"key": "home", "name": "家装房产", "order": 4, "source": "web"},
    {"key": "travel", "name": "旅游出行", "order": 5, "source": "web"},
    {"key": "food", "name": "食品餐饮", "order": 6, "source": "web"},
    {"key": "apparel", "name": "服饰美妆", "order": 7, "source": "web"},
    {"key": "auto", "name": "汽车出行", "order": 8, "source": "web"},
    # Auxiliary buckets: not shown as case filters on the demo site, but
    # needed so no law/case is left without an index.
    {"key": "general", "name": "通用维权规则", "order": 9, "source": "auxiliary"},
    {"key": "other", "name": "其他消费", "order": 10, "source": "auxiliary"},
]
CATEGORY_BY_KEY = {c["key"]: c for c in CATEGORIES}
CATEGORY_INDEX = {c["key"]: c["order"] for c in CATEGORIES}

# One primary category per case, chosen from the case facts rather than
# blindly from tags (a gym injury is not a prepaid-card case, etc.).
CASE_PRIMARY = {
    "CASE-001": "other",      # 宠物医疗
    "CASE-002": "digital",    # 显示器
    "CASE-003": "travel",     # 酒店
    "CASE-004": "apparel",    # 修脚/美容健康
    "CASE-005": "education",  # 教培
    "CASE-006": "prepaid",    # APP 预充值
    "CASE-007": "auto",       # 汽车合同
    "CASE-008": "prepaid",    # 健身预付
    "CASE-009": "education",  # 培训
    "CASE-010": "other",      # 婚恋
    "CASE-011": "food",       # 保健食品
    "CASE-012": "digital",    # 电视
    "CASE-013": "auto",       # 电动车
    "CASE-014": "prepaid",    # 健身房摔伤（场所+预付场景）
    "CASE-015": "apparel",    # 美体塑身衣
    "CASE-016": "travel",     # 婚宴酒店
    "CASE-017": "food",       # 外卖榴莲
    "CASE-018": "home",       # 定制家具材质不符
    "CASE-019": "home",       # 物业装修押金
    "CASE-020": "home",       # 网购瓷砖色差破损
    "CASE-021": "food",       # AI虚拟人直播虚假宣传保健功效
    "CASE-022": "food",       # 虚假助农直播带货
    "CASE-023": "travel",     # 酒店直播间谎称五星级
    "CASE-024": "education",  # 直播卖课一对一未兑现
    "CASE-025": "education",  # 公考对赌拖延退款
    "CASE-026": "prepaid",    # 健身房关门跑路
    "CASE-027": "prepaid",    # 健身机构结业拒退预付款
    "CASE-028": "prepaid",    # 水务强制每月充值
    "CASE-029": "other",      # 瑜伽机构擅用学员肖像
    "CASE-030": "food",       # 瘦身糖果含西布曲明
    "CASE-031": "food",       # 零食虚标零添加
    "CASE-032": "travel",     # 酒店有窗房变无窗房
    "CASE-033": "travel",     # 旅拍虚假宣传一客一洗
    "CASE-034": "auto",       # 机动车检测不实报告
    "CASE-035": "apparel",    # 网店售侵权运动鞋
    "CASE-036": "digital",    # 硒鼓虚标生产日期已过期
    "CASE-037": "other",      # 养生馆虚构重病恐吓老人
    "CASE-038": "other",      # APP试用捆绑包年自动续费
    "CASE-039": "other",      # 小说App自动续费提示不显著
    "CASE-040": "other",      # 剪辑软件试用后自动续费
    "CASE-041": "other",      # 电商四件套大数据杀熟
    "CASE-042": "travel",     # 酒店平台强制全网最低价罚没51.79亿
    "CASE-043": "digital",    # 手机出售前已被激活维修，退一赔三
    "CASE-044": "education",  # AI短视频培训虚假宣传，退还4880元
    "CASE-045": "auto",       # 宝马轿车无故自燃，获赔49.7万元
    "CASE-046": "home",       # 装修合同纠纷，退还剩余装修款2.7万元
    "CASE-047": "other",      # 快递丢失，退还商品价款与运费809元
    "CASE-048": "apparel",    # 黄金手镯“一口价”欺诈，全额退款
    "CASE-049": "other",      # 超市拥挤致肋骨断裂，获赔66870.3元
    "CASE-050": "home",       # 房东擅自带人看房，租客提前解约押金全退
    "CASE-051": "auto",       # 二手车泡水车隐瞒，退车并获三倍赔偿
    "CASE-052": "food",       # 社区团购崇明土猪实为冷冻外地猪肉
    "CASE-053": "apparel",    # 无资质人员做医美，退费并赔偿13万元
    "CASE-054": "other",      # 宽带套餐流量超额多收费，退回405元
    "CASE-055": "travel",     # 商务舱机票被改经济舱，退款1000元
    "CASE-056": "travel",     # 机票退票费76%，平台补退差价
    "CASE-057": "other",      # 11岁孩子游戏充值12.39万元，平台先行赔付
    "CASE-058": "other",      # 宠物猫隐瞒猫癣与角膜损伤，获赔800元
    "CASE-059": "education",  # 驾校“费用全包”却让学员自付810元考试费
    "CASE-060": "food",       # 餐厅菜里吃出塑料袋异物，退还餐费并赔偿500元
    "CASE-061": "other",      # 快递酒类内件损毁只愿赔500元，邮政部门协调获赔4500元
    "CASE-062": "travel",     # 五一酒店临行被告知无法入住，获赔1109元并免费入住
    "CASE-063": "other",      # 共享充电线归还后一个月被扣199元，消协调解全额退回
    "CASE-064": "home",       # 躺椅裂纹退货运费507元由商家承担
    "CASE-065": "other",      # 闲鱼卖家卖假动漫周边，法院判退货并三倍赔偿
    "CASE-066": "auto",       # 新车三次动力受限修不好，退车并全额退还34万元
    "CASE-067": "apparel",    # 无资质工作室做胶原填充效果差，退还23500元
    "CASE-068": "other",      # 保价白酒运输碎裂只肯按市价赔，按保价额赔3000元
    "CASE-069": "digital",    # 干衣机里有绒毛疑似用过，换新机并赔偿10000元
    "CASE-070": "digital",    # 新买按摩椅越修越响，退货退款
    "CASE-071": "apparel",    # 美容院“不退不换”条款无效，退还11000元
}

# A legal provision can be relevant to several categories. Repeating it
# under each category gives each category its own self-contained index.
LEGAL_CATEGORIES = {
    "LAW-CL-008": ["general", "apparel", "other"],
    "LAW-CL-009": ["general"],
    "LAW-CL-010": ["general"],
    "LAW-CL-011": ["general"],
    "LAW-CL-018": ["general", "home", "auto"],
    "LAW-CL-019": ["digital", "auto"],
    "LAW-CL-020": ["general", "food", "apparel"],
    "LAW-CL-023": ["digital"],
    "LAW-CL-024": ["digital"],
    "LAW-CL-025": ["digital"],
    "LAW-CL-026": ["general", "prepaid", "education"],
    "LAW-CL-029": ["digital"],
    "LAW-CL-039": ["general"],
    "LAW-CL-040": ["general", "other"],
    "LAW-CL-044": ["digital"],
    "LAW-CL-045": ["food", "apparel"],
    "LAW-CL-049": ["general", "auto", "other"],
    "LAW-CL-053": ["prepaid", "education"],
    "LAW-CL-055": ["general", "food", "apparel"],
    "LAW-CR-007": ["general", "home"],
    "LAW-CR-009": ["digital"],
    "LAW-CR-010": ["digital"],
    "LAW-CR-011": ["travel", "general"],
    "LAW-CR-012": ["general", "education", "other"],
    "LAW-CR-014": ["digital", "food", "apparel"],
    "LAW-CR-015": ["food", "apparel"],
    "LAW-CR-017": ["general", "prepaid", "education"],
    "LAW-CR-019": ["digital"],
    "LAW-CR-020": ["prepaid", "travel"],
    "LAW-CR-022": ["prepaid", "education"],
    "LAW-CR-023": ["digital"],
    "LAW-CR-024": ["digital"],
    "LAW-CC-148": ["general", "food", "apparel"],
    "LAW-CC-157": ["general"],
    "LAW-CC-180": ["travel"],
    "LAW-CC-188": ["general"],
    "LAW-CC-496": ["general"],
    "LAW-CC-497": ["general"],
    "LAW-CC-509": ["general", "other"],
    "LAW-CC-563": ["prepaid", "education", "travel"],
    "LAW-CC-577": ["general", "home", "other"],
    "LAW-CC-582": ["digital"],
    "LAW-CC-587": ["travel", "auto"],
    "LAW-CC-590": ["travel"],
    "LAW-CC-617": ["digital"],
    "LAW-CC-832": ["digital"],
    "LAW-CC-1198": ["home", "travel"],
    "LAW-CC-1207": ["digital", "auto"],
    "LAW-FS-073": ["food"],
    "LAW-FS-148": ["food"],
    "LAW-PQ-040": ["digital", "auto"],
    "LAW-PQ-041": ["auto"],
    "LAW-PQ-043": ["auto"],
    "LAW-EC-018": ["digital"],
    "LAW-EC-019": ["digital", "travel"],
    "LAW-EC-020": ["digital"],
    "LAW-PR-013": ["general", "digital", "food", "apparel"],
    "LAW-PR-014": ["general", "digital", "travel"],
    "LAW-AD-028": ["general", "digital", "food", "apparel"],
    "LAW-TR-035": ["travel"],
    "LAW-FS-034": ["food"],
    "LAW-PQ-026": ["digital", "auto", "general"],
    "LAW-EC-038": ["digital"],
    "LAW-EC-049": ["digital"],
    "LAW-EC-061": ["digital"],
    "LAW-AT-018": ["auto"],
    "LAW-AT-024": ["auto"],
    "LAW-EX-027": ["digital", "other"],
    "LAW-CL-016": ["general", "apparel", "other"],
    "LAW-CL-027": ["general", "apparel"],
    "LAW-PI-069": ["digital", "general"],
    "LAW-FS-067": ["food"],
    "LAW-CC-1202": ["digital", "auto"],
    "LAW-AD-056": ["general", "digital", "food", "apparel"],
}

GUIDE_PRIMARY = {
    "GUIDE-001": "digital",   # 自动续费
    "GUIDE-002": "digital",   # 算法定价
    "GUIDE-003": "digital",   # 直播带货
    "GUIDE-004": "prepaid",   # 预付卡
    "GUIDE-005": "digital",   # 七日无理由
    "GUIDE-006": "food",      # 食品异物
    "GUIDE-007": "digital",   # 个人信息
    "GUIDE-008": "food",      # 老年保健品
}


def load_jsonl(name: str) -> list[dict]:
    return [json.loads(line) for line in (DATA / name).read_text(encoding="utf-8").splitlines() if line.strip()]


def category_header(key: str) -> str:
    c = CATEGORY_BY_KEY[key]
    return f'# {c["name"]}\n\n【类别索引】{c["name"]}（{c["key"]}）'


def case_text(row: dict, key: str) -> str:
    bases = "；".join(f'{b["law"]}{b["article"]}' for b in row["legal_bases"])
    return "\n".join([
        category_header(key),
        "",
        "【文档类型】真实案例",
        f'【案例标题】{row["title"]}',
        f'【事实经过】{row["facts"]}',
        f'【争议焦点】{row["dispute_focus"]}',
        f'【处理结果】{row["outcome"]}',
        f'【金额区间】{row["compensation_range"]}',
        f'【法律依据】{bases}',
        f'【消费者提示】{"；".join(row["consumer_tips"])}',
        f'【证据清单】{"；".join(row["evidence_list"])}',
        f'【来源机构】{row["source_org"]}（{row["source_type"]}）',
        f'【来源链接】{row["source_url"]}',
        f'【脱敏说明】{row["anonymization_notes"]}',
    ])


def legal_text(row: dict, key: str) -> str:
    parts = [
        category_header(key),
        "",
        "【文档类型】法律条文",
        f'【法条】《{row["law_name"]}》{row["article_no"]}',
        f'【主题】{row["article_title"]}',
        f'【条文要点】{row["summary"]}',
    ]
    if row.get("quote"):
        parts.append(f'【条文摘录】{row["quote"]}')
    parts.extend([
        f'【可主张】{"；".join(row["remedies"])}',
        f'【证据提示】{"；".join(row["evidence_tips"])}',
    ])
    if row.get("burden_of_proof"):
        parts.append(f'【举证责任】{row["burden_of_proof"]}')
    if row.get("timing"):
        parts.append(f'【时效/期限】{row["timing"]}')
    parts.extend([
        f'【生效日期】{row["effective_date"]}',
        f'【来源】{row["source_url"]}',
    ])
    return "\n".join(parts)


def guide_text(row: dict, key: str) -> str:
    return "\n".join([
        category_header(key),
        "",
        "【文档类型】维权指引",
        f'【标题】{row["title"]}',
        f'【适用问题】{row["issue"]}',
        f'【法律要点】{"；".join(row["legal_points"])}',
        f'【证据清单】{"；".join(row["evidence"])}',
        f'【行动步骤】{"；".join(row["steps"])}',
        f'【注意事项】{"；".join(row["pitfalls"])}',
        f'【免责声明】{row["disclaimer"]}',
    ])


def make_chunk(category_key: str, doc_type: str, source_id: str, title: str, text: str, metadata: dict) -> dict:
    cat = CATEGORY_BY_KEY[category_key]
    return {
        "chunk_id": f"{category_key}__{source_id}",
        "category_key": category_key,
        "category_name": cat["name"],
        "category_order": cat["order"],
        "category_source": cat["source"],
        "doc_type": doc_type,
        "source_id": source_id,
        "title": title,
        "text": text,
        "metadata": metadata,
    }


def main() -> None:
    CATEGORY_DIR.mkdir(parents=True, exist_ok=True)
    cases = load_jsonl("cases.jsonl")
    legal = load_jsonl("legal_provisions.jsonl")
    guides = load_jsonl("scenario_guides.jsonl")

    chunks: list[dict] = []

    for row in cases:
        key = CASE_PRIMARY[row["id"]]
        chunks.append(make_chunk(
            key, "case", row["id"], row["title"], case_text(row, key),
            {
                "scenario_tags": row["scenario_tags"],
                "source_type": row["source_type"],
                "source_org": row["source_org"],
                "source_url": row["source_url"],
                "region": row["region"],
                "published_at": row["published_at"],
                "compensation_range": row["compensation_range"],
                "is_synthetic": row["is_synthetic"],
            },
        ))

    for row in legal:
        for key in LEGAL_CATEGORIES.get(row["id"], ["general"]):
            chunks.append(make_chunk(
                key, "legal", row["id"], f'{row["law_short"]} {row["article_no"]} · {row["article_title"]}',
                legal_text(row, key),
                {
                    "law_name": row["law_name"],
                    "law_short": row["law_short"],
                    "article_no": row["article_no"],
                    "article_title": row["article_title"],
                    "tags": row["tags"],
                    "source_url": row["source_url"],
                    "effective_date": row["effective_date"],
                },
            ))

    for row in guides:
        key = GUIDE_PRIMARY[row["id"]]
        chunks.append(make_chunk(
            key, "guide", row["id"], row["title"], guide_text(row, key),
            {
                "scenario_tags": row["scenario_tags"],
                "disclaimer": row["disclaimer"],
            },
        ))

    chunks.sort(key=lambda c: (c["category_order"], {"case": 0, "legal": 1, "guide": 2}[c["doc_type"]], c["source_id"]))

    # All chunks.
    (CHUNKS / "all_chunks.jsonl").write_text(
        "\n".join(json.dumps(c, ensure_ascii=False) for c in chunks) + "\n",
        encoding="utf-8",
    )

    # Per-category JSONL + Markdown.
    per_category = []
    for cat in CATEGORIES:
        rows = [c for c in chunks if c["category_key"] == cat["key"]]
        (CATEGORY_DIR / f'{cat["order"]:02d}_{cat["key"]}.jsonl').write_text(
            "\n".join(json.dumps(c, ensure_ascii=False) for c in rows) + "\n",
            encoding="utf-8",
        )
        (CATEGORY_DIR / f'{cat["order"]:02d}_{cat["key"]}.md').write_text(
            "\n\n---\n\n".join(c["text"] for c in rows) + "\n",
            encoding="utf-8",
        )
        counts = Counter(c["doc_type"] for c in rows)
        per_category.append({
            "key": cat["key"],
            "name": cat["name"],
            "order": cat["order"],
            "source": cat["source"],
            "counts": {
                "case": counts.get("case", 0),
                "legal": counts.get("legal", 0),
                "guide": counts.get("guide", 0),
                "total": len(rows),
            },
        })

    manifest = {
        "version": "1.0",
        "generated_at": GENERATED_AT,
        "chunk_rule": "每个 chunk 的第一行是类别名称；cases 一个主分类，legal 可按适用类别重复，guides 一个主分类。",
        "total_chunks": len(chunks),
        "categories": per_category,
        "documents": {
            "case": len(cases),
            "legal": len(legal),
            "guide": len(guides),
        },
    }
    (CHUNKS / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Keep the mapping next to the source data as well.
    (DATA / "web_categories.json").write_text(
        json.dumps({"categories": CATEGORIES}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (DATA / "case_categories.json").write_text(
        json.dumps({
            cid: {"key": key, "name": CATEGORY_BY_KEY[key]["name"]}
            for cid, key in CASE_PRIMARY.items()
        }, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (DATA / "legal_categories.json").write_text(
        json.dumps({
            lid: [{"key": key, "name": CATEGORY_BY_KEY[key]["name"]} for key in keys]
            for lid, keys in LEGAL_CATEGORIES.items()
        }, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print(json.dumps({
        "total_chunks": len(chunks),
        "by_category": {c["name"]: c["counts"]["total"] for c in per_category},
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()