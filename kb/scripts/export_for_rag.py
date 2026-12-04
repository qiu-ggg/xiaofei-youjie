# -*- coding: utf-8 -*-
"""Export the knowledge base as RAG-ready JSONL documents.

Each line has a stable doc_id, a single text field for embedding, and
metadata for filtering (doc_type, tags, source_url, region, etc.).

Usage:
    python scripts/export_for_rag.py
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"
INDEX = BASE / "index"


def load_jsonl(name: str) -> list[dict]:
    return [json.loads(line) for line in (DATA / name).read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> None:
    INDEX.mkdir(parents=True, exist_ok=True)
    taxonomy = json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))
    names = {c["id"]: c["name"] for c in taxonomy["categories"]}

    docs: list[dict] = []

    for row in load_jsonl("legal_provisions.jsonl"):
        text = (
            f'{row["law_name"]}{row["article_no"]}（{row["article_title"]}）\n'
            f'{row["summary"]}\n'
            f'条文摘录：{row["quote"]}\n'
            f'可主张：{"；".join(row["remedies"])}\n'
            f'证据提示：{"；".join(row["evidence_tips"])}'
        )
        docs.append({
            "doc_id": row["id"],
            "doc_type": "legal",
            "title": f'{row["law_short"]} {row["article_no"]} · {row["article_title"]}',
            "text": text,
            "tags": row["tags"],
            "tag_names": [names.get(t, t) for t in row["tags"]],
            "source_url": row["source_url"],
            "metadata": {
                "law_name": row["law_name"],
                "article_no": row["article_no"],
                "effective_date": row["effective_date"],
            },
        })

    for row in load_jsonl("cases.jsonl"):
        text = (
            f'{row["title"]}\n'
            f'场景：{"、".join(names.get(t, t) for t in row["scenario_tags"])}\n'
            f'事实：{row["facts"]}\n'
            f'争议焦点：{row["dispute_focus"]}\n'
            f'结果：{row["outcome"]}\n'
            f'消费者提示：{"；".join(row["consumer_tips"])}'
        )
        docs.append({
            "doc_id": row["id"],
            "doc_type": "case",
            "title": row["title"],
            "text": text,
            "tags": row["scenario_tags"],
            "tag_names": [names.get(t, t) for t in row["scenario_tags"]],
            "source_url": row["source_url"],
            "metadata": {
                "source_type": row["source_type"],
                "source_org": row["source_org"],
                "region": row["region"],
                "published_at": row["published_at"],
                "compensation_range": row["compensation_range"],
                "is_synthetic": row["is_synthetic"],
                "anonymization_notes": row["anonymization_notes"],
            },
        })

    for row in load_jsonl("scenario_guides.jsonl"):
        text = (
            f'{row["title"]}\n'
            f'问题：{row["issue"]}\n'
            f'法律要点：{"；".join(row["legal_points"])}\n'
            f'证据：{"；".join(row["evidence"])}\n'
            f'行动步骤：{"；".join(row["steps"])}'
        )
        docs.append({
            "doc_id": row["id"],
            "doc_type": "guide",
            "title": row["title"],
            "text": text,
            "tags": row["scenario_tags"],
            "tag_names": [names.get(t, t) for t in row["scenario_tags"]],
            "source_url": "",
            "metadata": {"disclaimer": row["disclaimer"]},
        })

    out = INDEX / "documents.jsonl"
    out.write_text("\n".join(json.dumps(d, ensure_ascii=False) for d in docs) + "\n", encoding="utf-8")

    stats = {
        "documents": len(docs),
        "by_type": dict(Counter(d["doc_type"] for d in docs)),
        "characters": sum(len(d["text"]) for d in docs),
        "avg_characters": round(sum(len(d["text"]) for d in docs) / len(docs), 1),
        "note": "可直接用于 embedding / 向量库；text 字段为建议的 embedding 输入。",
    }
    (INDEX / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()