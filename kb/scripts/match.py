# -*- coding: utf-8 -*-
"""Lightweight Chinese matcher for the seed knowledge base.

No third-party dependencies. It tokenizes Chinese into character bigrams,
builds an IDF-weighted vector per document, and ranks by cosine similarity.
This is intentionally a demo baseline, not a production retrieval model.

Usage:
    python scripts/match.py --query "健身房办卡后跑路，剩余私教课能退吗"
    python scripts/match.py --query "外卖吃出异物" --type all --top 5 --json
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"

HAN_RE = re.compile(r"[\u4e00-\u9fa5]+")
ASCII_RE = re.compile(r"[a-z0-9]+")
STOP_BIGRAMS = {
    "消费", "费者", "者权", "权益", "怎么", "么办", "如何", "可以", "是否",
    "哪些", "什么", "这个", "那个", "问题", "情况", "进行", "要求", "相关",
}

# Colloquial query terms -> taxonomy tags. A small, explainable boost is
# enough for the demo; production should learn this mapping from clicks.
TAG_HINTS = {
    "外卖": ["food_safety"],
    "吃出": ["food_safety"],
    "异物": ["food_safety"],
    "过期": ["food_safety"],
    "变质": ["food_safety"],
    "食品安全": ["food_safety"],
    "网购": ["online_shopping"],
    "气泡": ["appliance_digital", "online_shopping"],
    "瑕疵": ["product_defect", "online_shopping"],
    "七天": ["online_shopping"],
    "无理由": ["online_shopping"],
    "退货": ["online_shopping"],
    "换货": ["online_shopping"],
    "显示器": ["appliance_digital"],
    "电视": ["appliance_digital"],
    "手机": ["appliance_digital"],
    "电脑": ["appliance_digital"],
    "家电": ["appliance_digital"],
    "健身房": ["prepaid", "health_beauty"],
    "私教": ["prepaid", "health_beauty"],
    "摔伤": ["safety"],
    "摔倒": ["safety"],
    "受伤": ["safety"],
    "跑路": ["prepaid"],
    "预付": ["prepaid"],
    "办卡": ["prepaid"],
    "退费": ["prepaid", "education"],
    "培训班": ["education"],
    "课程": ["education"],
    "早教": ["education"],
    "自动续费": ["subscription"],
    "会员": ["subscription"],
    "订阅": ["subscription"],
    "杀熟": ["algorithm_pricing"],
    "大数据": ["algorithm_pricing"],
    "直播": ["livestream"],
    "主播": ["livestream"],
    "带货": ["livestream"],
    "医美": ["health_beauty"],
    "美容": ["health_beauty"],
    "整形": ["health_beauty"],
    "修脚": ["health_beauty"],
    "酒店": ["travel_hotel"],
    "民宿": ["travel_hotel"],
    "旅游": ["travel_hotel"],
    "台风": ["travel_hotel"],
    "宠物": ["pet"],
    "婚恋": ["dating_housekeeping"],
    "相亲": ["dating_housekeeping"],
    "保健品": ["elderly", "food_safety", "health_beauty"],
    "老人": ["elderly"],
    "老年": ["elderly"],
    "未成年人": ["minor"],
    "孩子": ["minor"],
    "电动车": ["auto"],
    "汽车": ["auto"],
    "个人信息": ["privacy_marketing"],
    "骚扰": ["privacy_marketing"],
    "隐私": ["privacy_marketing"],
    "格式条款": ["format_contract"],
    "霸王条款": ["format_contract"],
    "定金": ["format_contract", "travel_hotel"],
}


def tokenize(text: str) -> list[str]:
    text = text.lower()
    out: list[str] = []
    for seg in HAN_RE.findall(text):
        if len(seg) == 1:
            out.append(seg)
        else:
            for i in range(len(seg) - 1):
                bg = seg[i:i + 2]
                if bg not in STOP_BIGRAMS:
                    out.append(bg)
    out.extend(ASCII_RE.findall(text))
    return out


def load_jsonl(name: str) -> list[dict]:
    return [json.loads(line) for line in (DATA / name).read_text(encoding="utf-8").splitlines() if line.strip()]


def load_taxonomy() -> dict:
    return json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))


def tag_names(taxonomy: dict) -> dict[str, str]:
    return {c["id"]: c["name"] for c in taxonomy["categories"]}


def hinted_tags(query: str) -> set[str]:
    hints: set[str] = set()
    for phrase, tags in TAG_HINTS.items():
        if phrase in query:
            hints.update(tags)
    # Injury language should prioritize safety law over prepaid-card law.
    if any(word in query for word in ["摔伤", "摔倒", "受伤", "骨折", "烫伤", "致伤", "致残", "坏死", "失明", "人身伤害"]):
        hints = {"safety"}
    return hints


def build_documents() -> tuple[list[dict], dict]:
    taxonomy = load_taxonomy()
    names = tag_names(taxonomy)
    docs: list[dict] = []

    for row in load_jsonl("cases.jsonl"):
        tags = " ".join(names.get(t, t) for t in row["scenario_tags"])
        text = " ".join([
            row["title"] * 3,
            tags * 2,
            row["facts"],
            row["dispute_focus"],
            row["outcome"],
            " ".join(row["consumer_tips"]),
            " ".join(row["evidence_list"]),
        ])
        docs.append({
            "kind": "case",
            "id": row["id"],
            "title": row["title"],
            "tags": row["scenario_tags"],
            "text": text,
            "payload": row,
        })

    for row in load_jsonl("legal_provisions.jsonl"):
        tags = " ".join(names.get(t, t) for t in row["tags"])
        text = " ".join([
            row["article_title"] * 2,
            tags * 2,
            row["summary"],
            row["quote"],
            " ".join(row["remedies"]),
        ])
        docs.append({
            "kind": "legal",
            "id": row["id"],
            "title": f'{row["law_short"]} {row["article_no"]} · {row["article_title"]}',
            "tags": row["tags"],
            "text": text,
            "payload": row,
        })

    for row in load_jsonl("scenario_guides.jsonl"):
        tags = " ".join(names.get(t, t) for t in row["scenario_tags"])
        text = " ".join([
            row["title"] * 2,
            tags,
            row["issue"],
            " ".join(row["legal_points"]),
            " ".join(row["steps"]),
            " ".join(row["evidence"]),
        ])
        docs.append({
            "kind": "guide",
            "id": row["id"],
            "title": row["title"],
            "tags": row["scenario_tags"],
            "text": text,
            "payload": row,
        })

    return docs, names


def build_index(docs: list[dict]) -> tuple[dict[str, float], list[Counter]]:
    dfs: Counter[str] = Counter()
    tfs: list[Counter] = []
    for doc in docs:
        tf = Counter(tokenize(doc["text"]))
        tfs.append(tf)
        dfs.update(tf.keys())
    n = len(docs)
    idf = {term: math.log((n + 1) / (df + 1)) + 1.0 for term, df in dfs.items()}
    return idf, tfs


def vectorize(tf: Counter, idf: dict[str, float]) -> dict[str, float]:
    vec = {term: (1.0 + math.log(count)) * idf.get(term, 1.0) for term, count in tf.items()}
    norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
    return {k: v / norm for k, v in vec.items()}


def cosine(a: dict[str, float], b: dict[str, float]) -> float:
    if len(a) > len(b):
        a, b = b, a
    return sum(v * b.get(k, 0.0) for k, v in a.items())


def search(query: str, kind: str = "all", top: int = 5, min_score: float | None = 0.03) -> list[dict]:
    if min_score is None:
        min_score = 0.03
    docs, _ = build_documents()
    idf, tfs = build_index(docs)
    q_tf = Counter(tokenize(query))
    q_vec = vectorize(q_tf, idf)
    hints = hinted_tags(query)

    results = []
    for doc, tf in zip(docs, tfs):
        if kind != "all" and doc["kind"] != kind:
            continue
        vec = vectorize(tf, idf)
        score = cosine(q_vec, vec)
        overlap = len(hints & set(doc.get("tags", [])))
        if overlap:
            score = min(1.0, score + 0.07 * overlap)
        if score < min_score:
            continue
        contrib = sorted(
            ((term, q_vec.get(term, 0.0) * vec.get(term, 0.0)) for term in q_tf),
            key=lambda x: x[1],
            reverse=True,
        )
        matched = [term for term, value in contrib if value > 0][:6]
        results.append({
            "kind": doc["kind"],
            "id": doc["id"],
            "title": doc["title"],
            "score": round(score, 4),
            "matched_terms": matched,
            "payload": doc["payload"],
        })

    results.sort(key=lambda x: x["score"], reverse=True)
    return results[:top]


def search_grouped(query: str, per_type: int = 3, min_score: float | None = None) -> dict[str, list[dict]]:
    # Cases need a higher bar: a weak "similar" case is worse than no case.
    thresholds = {"cases": 0.10, "legal": 0.05, "guides": 0.07}
    if min_score is not None:
        thresholds = {k: min_score for k in thresholds}
    return {
        "cases": search(query, kind="case", top=per_type, min_score=thresholds["cases"]),
        "legal": search(query, kind="legal", top=per_type, min_score=thresholds["legal"]),
        "guides": search(query, kind="guide", top=per_type, min_score=thresholds["guides"]),
    }


def _render_item(item: dict) -> list[str]:
    labels = {"case": "相似案例", "legal": "法律依据", "guide": "维权指引"}
    lines = [
        f"### [{labels[item['kind']]}] {item['title']}",
        "",
        f"- 匹配度：{item['score']:.3f}",
        f"- 命中词：{'、'.join(item['matched_terms']) or '—'}",
    ]
    if item["kind"] == "case":
        p = item["payload"]
        lines.append(f"- 来源：{p['source_org']}（{p['source_type']}）")
        lines.append(f"- 结果：{p['outcome']}")
        lines.append(f"- 依据：{'；'.join(b['law'] + b['article'] for b in p['legal_bases'])}")
        lines.append(f"- 原文：{p['source_url']}")
    elif item["kind"] == "legal":
        p = item["payload"]
        lines.append(f"- 法条：{p['law_name']} {p['article_no']}")
        lines.append(f"- 要点：{p['summary']}")
        lines.append(f"- 来源：{p['source_url']}")
    else:
        p = item["payload"]
        lines.append(f"- 问题：{p['issue']}")
        lines.append(f"- 第一步：{p['steps'][0]}")
    lines.append("")
    return lines


def render_markdown(grouped: dict[str, list[dict]], query: str) -> str:
    lines = [f"## 查询：{query}", ""]
    section_titles = {
        "cases": "相似真实案例",
        "legal": "可能适用的法律依据",
        "guides": "维权行动指引",
    }
    total = 0
    for key in ("cases", "legal", "guides"):
        items = grouped.get(key, [])
        total += len(items)
        lines.append(f"### {section_titles[key]}")
        lines.append("")
        if not items:
            lines.append("_没有足够相似的条目。可以补充时间、金额、商家类型、是否签合同等信息。_")
            lines.append("")
            continue
        for item in items:
            lines.extend(_render_item(item))
    if total == 0:
        lines.append("没有匹配结果。试试更具体的场景描述，例如“健身房办卡后跑路，剩余私教课能退吗”。")
    lines.append("> 结果仅用于信息匹配，不构成法律意见。")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="消费维权资料库轻量匹配")
    parser.add_argument("--query", "-q", help="用户问题；不传则读 stdin")
    parser.add_argument("--type", "-t", default="all", choices=["all", "cases", "legal", "guides"])
    parser.add_argument("--top", "-k", type=int, default=3, help="每类返回条数")
    parser.add_argument("--min-score", type=float, default=None, help="覆盖默认最低匹配分")
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    args = parser.parse_args(argv)

    query = args.query or sys.stdin.read().strip()
    if not query:
        parser.error("缺少 --query 或 stdin 输入")

    mapping = {"cases": "cases", "legal": "legal", "guides": "guides"}
    if args.type == "all":
        grouped = search_grouped(query, per_type=args.top, min_score=args.min_score)
    else:
        key = mapping[args.type]
        grouped = {key: search(query, kind={"cases": "case", "legal": "legal", "guides": "guide"}[args.type],
                              top=args.top, min_score=args.min_score)}

    if args.json:
        print(json.dumps(grouped, ensure_ascii=False, indent=2))
    else:
        print(render_markdown(grouped, query))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())