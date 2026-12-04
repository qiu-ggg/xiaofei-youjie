# -*- coding: utf-8 -*-
"""Validate category-indexed chunks and write chunks/validation-report.md."""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"
CHUNKS = BASE / "chunks"
CATEGORY_DIR = CHUNKS / "by_category"

PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
ID_RE = re.compile(r"(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
CASE_NO_RE = re.compile(r"[（(]\d{4}[）)][\u4e00-\u9fa5]{1,4}\d{2,6}[\u4e00-\u9fa5]{1,8}\d+号")


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> int:
    errors: list[str] = []
    warnings: list[str] = []

    manifest = json.loads((CHUNKS / "manifest.json").read_text(encoding="utf-8"))
    categories = {c["key"]: c for c in manifest["categories"]}
    chunks = load_jsonl(CHUNKS / "all_chunks.jsonl")
    cases = {r["id"] for r in load_jsonl(DATA / "cases.jsonl")}
    legal = {r["id"] for r in load_jsonl(DATA / "legal_provisions.jsonl")}
    guides = {r["id"] for r in load_jsonl(DATA / "scenario_guides.jsonl")}

    seen_ids = set()
    per_category: Counter[str] = Counter()
    per_type: Counter[str] = Counter()
    covered = {"case": set(), "legal": set(), "guide": set()}

    for chunk in chunks:
        cid = chunk.get("chunk_id")
        key = chunk.get("category_key")
        name = chunk.get("category_name")
        dtype = chunk.get("doc_type")
        source_id = chunk.get("source_id")
        text = chunk.get("text", "")

        if cid in seen_ids:
            errors.append(f"重复 chunk_id: {cid}")
        seen_ids.add(cid)

        if key not in categories:
            errors.append(f"{cid}: 未知分类 {key}")
            continue
        if name != categories[key]["name"]:
            errors.append(f"{cid}: 分类名不一致 {name} != {categories[key]['name']}")
        if dtype not in {"case", "legal", "guide"}:
            errors.append(f"{cid}: 未知文档类型 {dtype}")

        expected_header = f'# {name}\n\n【类别索引】{name}（{key}）'
        if not text.startswith(expected_header):
            errors.append(f"{cid}: 头部缺少类别索引")

        expected_source = {"case": cases, "legal": legal, "guide": guides}[dtype]
        if source_id not in expected_source:
            errors.append(f"{cid}: 源文档不存在 {source_id}")
        else:
            covered[dtype].add(source_id)

        for label, regex in [("手机号", PHONE_RE), ("身份证", ID_RE), ("邮箱", EMAIL_RE), ("案号", CASE_NO_RE)]:
            if regex.search(text):
                errors.append(f"{cid}: 疑似残留{label}")

        per_category[key] += 1
        per_type[dtype] += 1

    # Per-category files should match the manifest and the in-memory counts.
    for key, cat in categories.items():
        path = CATEGORY_DIR / f'{cat["order"]:02d}_{key}.jsonl'
        if not path.exists():
            errors.append(f"缺少分类文件: {path.name}")
            continue
        rows = load_jsonl(path)
        if len(rows) != per_category.get(key, 0):
            errors.append(f"{path.name}: 行数 {len(rows)} != 汇总 {per_category.get(key, 0)}")
        if len(rows) != cat["counts"]["total"]:
            errors.append(f"{path.name}: 行数 {len(rows)} != manifest {cat['counts']['total']}")

    for dtype, source in [("case", cases), ("legal", legal), ("guide", guides)]:
        missing = source - covered[dtype]
        if missing:
            errors.append(f"{dtype} 未进入任何 chunk: {sorted(missing)}")

    if set(per_type) != {"case", "legal", "guide"}:
        warnings.append(f"文档类型不完整: {sorted(per_type)}")

    lines = [
        "# 切块校验报告",
        "",
        f"- 生成时间：2026-11-13",
        f"- chunk 总数：{len(chunks)}",
        f"- 案例 chunk：{per_type.get('case', 0)}",
        f"- 法条 chunk：{per_type.get('legal', 0)}",
        f"- 指引 chunk：{per_type.get('guide', 0)}",
        f"- 覆盖案例：{len(covered['case'])} / {len(cases)}",
        f"- 覆盖法条：{len(covered['legal'])} / {len(legal)}",
        f"- 覆盖指引：{len(covered['guide'])} / {len(guides)}",
        f"- 错误：{len(errors)}",
        f"- 警告：{len(warnings)}",
        "",
        "## 分类分布",
        "",
        "| 分类 | key | 案例 | 法条 | 指引 | 合计 |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for cat in manifest["categories"]:
        c = cat["counts"]
        lines.append(f'| {cat["name"]} | `{cat["key"]}` | {c["case"]} | {c["legal"]} | {c["guide"]} | {c["total"]} |')

    lines += ["", "## 错误", ""]
    lines += [f"- {e}" for e in errors] or ["- 无"]
    lines += ["", "## 警告", ""]
    lines += [f"- {w}" for w in warnings] or ["- 无"]

    (CHUNKS / "validation-report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())