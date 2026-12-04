# -*- coding: utf-8 -*-
"""Validate the consumer-rights seed corpus and write a human-readable report."""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"
DOCS = BASE / "docs"

LEGAL_REQUIRED = {
    "id", "law_name", "law_short", "article_no", "article_title", "summary",
    "quote", "tags", "remedies", "evidence_tips", "source_url",
    "effective_date", "text_type", "verified_at", "jurisdiction",
}
CASE_REQUIRED = {
    "id", "title", "source_type", "source_org", "source_url", "published_at",
    "region", "scenario_tags", "facts", "dispute_focus", "outcome",
    "compensation_range", "legal_bases", "consumer_tips", "evidence_list",
    "privacy_level", "anonymization_notes", "is_synthetic", "quality_score",
    "source_language", "collected_at",
}
GUIDE_REQUIRED = {
    "id", "title", "scenario_tags", "issue", "legal_points",
    "evidence", "steps", "pitfalls", "disclaimer",
}

ARTICLE_RE = re.compile(r"^第[一二三四五六七八九十百千零]+条$")
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
ID_RE = re.compile(r"(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
CASE_NO_RE = re.compile(r"[（(]\d{4}[）)][\u4e00-\u9fa5]{1,4}\d{2,6}[\u4e00-\u9fa5]{1,8}\d+号")
HONORIFIC_RE = re.compile(r"[\u4e00-\u9fa5]{1,2}(?:先生|女士|小姐|同学)")


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with path.open(encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError as exc:
                raise SystemExit(f"{path.name}:{lineno} JSON 解析失败: {exc}") from exc
    return rows


def main() -> int:
    errors: list[str] = []
    warnings: list[str] = []

    taxonomy = json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))
    valid_tags = {c["id"] for c in taxonomy["categories"]}

    legal = load_jsonl(DATA / "legal_provisions.jsonl")
    cases = load_jsonl(DATA / "cases.jsonl")
    guides = load_jsonl(DATA / "scenario_guides.jsonl")

    # ---- legal ----
    legal_ids = set()
    legal_articles = set()
    for row in legal:
        missing = LEGAL_REQUIRED - row.keys()
        if missing:
            errors.append(f'{row.get("id", "?")}: 缺少字段 {sorted(missing)}')
        if row["id"] in legal_ids:
            errors.append(f'重复法条 id: {row["id"]}')
        legal_ids.add(row["id"])
        if not ARTICLE_RE.match(row["article_no"]):
            errors.append(f'{row["id"]}: 条号格式异常 {row["article_no"]}')
        key = (row["law_name"], row["article_no"])
        if key in legal_articles:
            errors.append(f"重复法条: {key}")
        legal_articles.add(key)
        bad_tags = set(row["tags"]) - valid_tags - {"all"}
        if bad_tags:
            errors.append(f'{row["id"]}: 未知标签 {sorted(bad_tags)}')
        if not row["source_url"].startswith("http"):
            errors.append(f'{row["id"]}: source_url 非法')
        if row["text_type"] == "excerpt" and not row["quote"]:
            errors.append(f'{row["id"]}: text_type=excerpt 但 quote 为空')

    # ---- cases ----
    case_ids = set()
    titles = set()
    case_tag_counts: Counter[str] = Counter()
    for row in cases:
        missing = CASE_REQUIRED - row.keys()
        if missing:
            errors.append(f'{row.get("id", "?")}: 缺少字段 {sorted(missing)}')
        if row["id"] in case_ids:
            errors.append(f'重复案例 id: {row["id"]}')
        case_ids.add(row["id"])
        if row["title"] in titles:
            errors.append(f'重复案例标题: {row["title"]}')
        titles.add(row["title"])
        bad_tags = set(row["scenario_tags"]) - valid_tags
        if bad_tags:
            errors.append(f'{row["id"]}: 未知标签 {sorted(bad_tags)}')
        case_tag_counts.update(row["scenario_tags"])
        if not row["source_url"].startswith("http"):
            errors.append(f'{row["id"]}: source_url 非法')
        if row["is_synthetic"]:
            warnings.append(f'{row["id"]}: 标记为合成案例，不应混入真实案例集')
        if row["quality_score"] < 3:
            warnings.append(f'{row["id"]}: quality_score 偏低')
        for base in row["legal_bases"]:
            if (base["law"], base["article"]) not in legal_articles:
                errors.append(f'{row["id"]}: 法条未收录 {base["law"]} {base["article"]}')
        # PII scan
        text = " ".join([
            row["facts"], row["dispute_focus"], row["outcome"],
            " ".join(row["consumer_tips"]), row["anonymization_notes"],
        ])
        for label, regex in [("手机号", PHONE_RE), ("身份证", ID_RE), ("邮箱", EMAIL_RE), ("案号", CASE_NO_RE)]:
            if regex.search(text):
                errors.append(f'{row["id"]}: 疑似残留{label}')
        if HONORIFIC_RE.search(row["facts"]):
            warnings.append(f'{row["id"]}: facts 中仍出现“某先生/女士”，建议统一改为“消费者”')

    # ---- guides ----
    guide_ids = set()
    for row in guides:
        missing = GUIDE_REQUIRED - row.keys()
        if missing:
            errors.append(f'{row.get("id", "?")}: 缺少字段 {sorted(missing)}')
        if row["id"] in guide_ids:
            errors.append(f'重复指引 id: {row["id"]}')
        guide_ids.add(row["id"])
        bad_tags = set(row["scenario_tags"]) - valid_tags
        if bad_tags:
            errors.append(f'{row["id"]}: 未知标签 {sorted(bad_tags)}')

    # ---- coverage ----
    covered = {tag for case in cases for tag in case["scenario_tags"]}
    uncovered = sorted(valid_tags - covered - {"safety", "format_contract", "product_defect", "delivery_logistics"})
    if uncovered:
        warnings.append(f"案例覆盖较少的场景: {', '.join(uncovered)}")

    lines = [
        "# 资料库校验报告",
        "",
        f"- 生成时间：2026-11-12",
        f"- 法条：{len(legal)} 条",
        f"- 真实案例：{len(cases)} 个",
        f"- 场景指引：{len(guides)} 个",
        f"- 场景标签：{len(valid_tags)} 个",
        f"- 案例平均质量分：{sum(c['quality_score'] for c in cases) / len(cases):.2f} / 5",
        f"- 错误：{len(errors)}",
        f"- 警告：{len(warnings)}",
        "",
        "## 案例场景分布",
        "",
        "| 场景 | 案例数 |",
        "| --- | ---: |",
    ]
    for tag, count in case_tag_counts.most_common():
        name = next((c["name"] for c in taxonomy["categories"] if c["id"] == tag), tag)
        lines.append(f"| {name} (`{tag}`) | {count} |")

    lines += ["", "## 法条来源分布", "", "| 法律 | 条数 |", "| --- | ---: |"]
    for law, count in Counter(x["law_short"] for x in legal).most_common():
        lines.append(f"| {law} | {count} |")

    lines += ["", "## 错误", ""]
    lines += [f"- {e}" for e in errors] or ["- 无"]
    lines += ["", "## 警告", ""]
    lines += [f"- {w}" for w in warnings] or ["- 无"]

    DOCS.mkdir(parents=True, exist_ok=True)
    (DOCS / "validation-report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print("\n".join(lines))
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())