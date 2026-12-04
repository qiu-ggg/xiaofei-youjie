#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 data/ 与 chunks/ 里的原始数据整理成前端可直接读取的资料库。

原始文件（data/*.jsonl）是唯一数据源，不要手改 library/ 下的产物；
改完 data/ 后重跑本脚本即可：

    python scripts/build_library.py

产物在 library/：
    cases.json       真实案例（作者统一为「官方」，来源机构保留在 source_org 供溯源）
    legal.json       法律条文
    guides.json      场景维权指引
    categories.json  按网页分类的归档目录
    index.json       总索引与统计
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

KB_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = KB_ROOT / "data"
CHUNKS_DIR = KB_ROOT / "chunks"
OUT_DIR = KB_ROOT / "library"

# 案例在社区里的展示作者：统一写「官方」。
# 具体来源机构仍保留在 source_org 与 source_url 里，只用于溯源和合规核查，不在界面展示。
CASE_AUTHOR = "官方"
CASE_AUTHOR_TYPE = "official"


def read_jsonl(path: Path) -> list[dict]:
    rows: list[dict] = []
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def load_case_categories() -> dict[str, dict]:
    """从切块结果里取每个案例的主分类。一个案例只有一个主分类。"""
    mapping: dict[str, dict] = {}
    path = CHUNKS_DIR / "all_chunks.jsonl"
    if not path.exists():
        return mapping
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            chunk = json.loads(line)
            if chunk.get("doc_type") != "case":
                continue
            mapping[chunk["source_id"]] = {
                "key": chunk.get("category_key", ""),
                "name": chunk.get("category_name", ""),
            }
    return mapping


def build_cases(categories: dict[str, dict]) -> list[dict]:
    rows = []
    for raw in read_jsonl(DATA_DIR / "cases.jsonl"):
        category = categories.get(raw["id"], {"key": "other", "name": "其他"})
        rows.append(
            {
                "id": raw["id"],
                "title": raw["title"],
                "author": CASE_AUTHOR,
                "authorType": CASE_AUTHOR_TYPE,
                "category": category,
                "scenarioTags": raw.get("scenario_tags", []),
                "sourceType": raw.get("source_type", ""),
                "sourceOrg": raw.get("source_org", ""),
                "sourceUrl": raw.get("source_url", ""),
                "region": raw.get("region", ""),
                "publishedAt": raw.get("published_at", ""),
                "facts": raw.get("facts", ""),
                "disputeFocus": raw.get("dispute_focus", ""),
                "outcome": raw.get("outcome", ""),
                "compensationRange": raw.get("compensation_range", ""),
                "legalBases": raw.get("legal_bases", []),
                "consumerTips": raw.get("consumer_tips", []),
                "evidenceList": raw.get("evidence_list", []),
                "privacyLevel": raw.get("privacy_level", ""),
                "qualityScore": raw.get("quality_score", 0),
                "isSynthetic": raw.get("is_synthetic", False),
            }
        )
    return rows


def build_legal() -> list[dict]:
    rows = []
    for raw in read_jsonl(DATA_DIR / "legal_provisions.jsonl"):
        rows.append(
            {
                "id": raw["id"],
                "lawName": raw.get("law_name", ""),
                "lawShort": raw.get("law_short", ""),
                "articleNo": raw.get("article_no", ""),
                "articleTitle": raw.get("article_title", ""),
                "summary": raw.get("summary", ""),
                "quote": raw.get("quote", ""),
                "fullText": raw.get("full_text", ""),
                "tags": raw.get("tags", []),
                "remedies": raw.get("remedies", []),
                "evidenceTips": raw.get("evidence_tips", []),
                "burdenOfProof": raw.get("burden_of_proof", ""),
                "timing": raw.get("timing", ""),
                "sourceUrl": raw.get("source_url", ""),
                "effectiveDate": raw.get("effective_date", ""),
                "revisionVersion": raw.get("revision_version", ""),
                "validityStatus": raw.get("validity_status", "待核实"),
                "validityNote": raw.get("validity_note", ""),
                "textType": raw.get("text_type", ""),
                "verifiedAt": raw.get("verified_at", ""),
            }
        )
    return rows


def build_guides() -> list[dict]:
    rows = []
    for raw in read_jsonl(DATA_DIR / "scenario_guides.jsonl"):
        rows.append(
            {
                "id": raw["id"],
                "title": raw.get("title", ""),
                "scenarioTags": raw.get("scenario_tags", []),
                "issue": raw.get("issue", ""),
                "legalPoints": raw.get("legal_points", []),
                "evidence": raw.get("evidence", []),
                "steps": raw.get("steps", []),
                "pitfalls": raw.get("pitfalls", []),
                "disclaimer": raw.get("disclaimer", ""),
            }
        )
    return rows


def build_categories(cases: list[dict], legal: list[dict], guides: list[dict]) -> list[dict]:
    manifest_path = CHUNKS_DIR / "manifest.json"
    if not manifest_path.exists():
        return []
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    out = []
    for item in manifest.get("categories", []):
        key = item["key"]
        out.append(
            {
                "key": key,
                "name": item["name"],
                "order": item.get("order", 0),
                "caseIds": [c["id"] for c in cases if c["category"]["key"] == key],
                "legalIds": [l["id"] for l in legal if any(t in l["tags"] for t in _category_tags(key))],
                "guideIds": [g["id"] for g in guides if any(t in g["scenarioTags"] for t in _category_tags(key))],
                "displayCounts": item.get("counts", {}),
            }
        )
    return out


def _category_tags(key: str) -> list[str]:
    """网页分类 key 与场景标签之间的对应关系，用于给分类列法条和指引。"""
    return _CATEGORY_TAG_MAP.get(key, [])


_CATEGORY_TAG_MAP = {
    "digital": ["appliance_digital", "online_shopping", "product_defect"],
    "prepaid": ["prepaid", "subscription", "format_contract"],
    "education": ["education", "minor"],
    "home": ["format_contract", "product_defect", "dating_housekeeping"],
    "travel": ["travel_hotel", "delivery_logistics"],
    "food": ["food_safety", "elderly"],
    "apparel": ["health_beauty", "minor"],
    "auto": ["auto", "product_defect", "safety"],
    "general": [
        "online_shopping",
        "prepaid",
        "education",
        "food_safety",
        "travel_hotel",
        "auto",
        "health_beauty",
    ],
    "other": ["pet", "dating_housekeeping", "elderly", "health_beauty"],
}


def write_json(name: str, payload) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    path = OUT_DIR / name
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"  {name:<16} {len(payload) if isinstance(payload, list) else 'object'}")


def main() -> None:
    print("生成资料库：")
    case_categories = load_case_categories()
    cases = build_cases(case_categories)
    legal = build_legal()
    guides = build_guides()
    categories = build_categories(cases, legal, guides)

    write_json("cases.json", cases)
    write_json("legal.json", legal)
    write_json("guides.json", guides)
    write_json("categories.json", categories)

    index = {
        "name": "消费有解 · 维权资料库",
        "version": "0.2",
        "generatedAt": date.today().isoformat(),
        "counts": {
            "cases": len(cases),
            "legal": len(legal),
            "guides": len(guides),
            "categories": len(categories),
        },
        "authors": {
            "case": CASE_AUTHOR,
            "note": "真实案例在界面上一律署名为「官方」，具体来源机构仅保留在数据里供溯源。",
        },
        "disclaimer": "资料库内容仅供参考，不构成法律意见；重大事项请咨询执业律师。",
        "sources": {
            "cases": "中消协及地方消协、消保委公开案例，每条保留 sourceUrl",
            "legal": "法律法规官方公开文本，每条保留 sourceUrl",
        },
        "files": {
            "cases": "library/cases.json",
            "legal": "library/legal.json",
            "guides": "library/guides.json",
            "categories": "library/categories.json",
        },
    }
    write_json("index.json", index)


if __name__ == "__main__":
    main()
