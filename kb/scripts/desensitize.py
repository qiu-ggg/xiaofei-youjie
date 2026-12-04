# -*- coding: utf-8 -*-
"""Rule-based Chinese PII scrubber for consumer-case text.

This is deliberately conservative and explainable: every replacement is
counted and reported. It is not a substitute for human review, but it
removes the identifiers that appear most often in case write-ups.

Usage:
    python scripts/desensitize.py --input raw.txt --output clean.txt --report report.json
    python scripts/desensitize.py --text "张三 13800138000"
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, OrderedDict
from pathlib import Path

PLACEHOLDERS = {
    "ID_CARD": "[身份证号已脱敏]",
    "BANK_CARD": "[银行卡号已脱敏]",
    "PHONE": "[手机号已脱敏]",
    "LANDLINE": "[电话已脱敏]",
    "EMAIL": "[邮箱已脱敏]",
    "CASE_NO": "[案号已脱敏]",
    "DATE": "[日期已脱敏]",
    "ADDRESS": "[地址已脱敏]",
    "PERSON": "[姓名已脱敏]",
    "COMPANY": "[主体已脱敏]",
    "PLATE": "[车牌已脱敏]",
    "SOCIAL": "[社交账号已脱敏]",
    "AMOUNT": "[金额已脱敏]",
}

PATTERNS: list[tuple[str, re.Pattern]] = [
    # 18-digit mainland ID (birth date embedded); keep before bank card.
    ("ID_CARD", re.compile(r"(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)")),
    # Bank cards, with or without separators.
    ("BANK_CARD", re.compile(r"(?<!\d)(?:\d{4}[ -]?){3,4}\d{3,4}(?!\d)")),
    # Mainland mobile numbers.
    ("PHONE", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")),
    # Landlines (area code + number, optional extension).
    ("LANDLINE", re.compile(r"(?<!\d)0\d{2,3}[ -]?\d{7,8}(?:[ -]?\d{1,6})?(?!\d)")),
    ("EMAIL", re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")),
    # Chinese case numbers, e.g. （2023）京0105民初12345号.
    ("CASE_NO", re.compile(r"[（(]\d{4}[）)][\u4e00-\u9fa5]{1,4}\d{2,6}[\u4e00-\u9fa5]{1,8}\d+号")),
    # Full dates -> keep the year only (useful for trend context).
    ("DATE", re.compile(r"(?<!\d)(20\d{2})[年\-/\.](?:0?[1-9]|1[0-2])[月\-/\.](?:0?[1-9]|[12]\d|3[01])日?(?!\d)")),
    # Addresses introduced by an explicit label.
    ("ADDRESS", re.compile(r"(?:地址|住址|家住|居住在|现住|收货地址)[:：]?\s*[^\n，。；;]{4,80}")),
    # "住北京市朝阳区..." without an explicit 地址 label.
    ("ADDRESS", re.compile(r"住(?:在)?[\u4e00-\u9fa5]{2,}(?:省|市|区|县)[^\n，。；;]{0,50}")),
    # Name at the beginning of a line, e.g. "张三，……".
    ("PERSON", re.compile(r"(?m)^([\u4e00-\u9fa5]{2,4})(?=[，,：:])")),
    # Name after a role word, e.g. "消费者张三，……".
    ("PERSON", re.compile(r"(?:消费者|投诉人|原告|被告|受害人|申请人)([\u4e00-\u9fa5]{2,3})(?=[，,。；;])")),
    # Surname + honorific, e.g. 王女士 / 欧阳先生 / 李同学.
    ("PERSON", re.compile(r"[\u4e00-\u9fa5]{1,2}(?:先生|女士|小姐|同学|阿姨|叔叔|老人)")),
    # Business entities; keep the generic suffix out of the placeholder.
    ("COMPANY", re.compile(r"([\u4e00-\u9fa5][\u4e00-\u9fa5A-Za-z0-9]{1,23})(?:股份有限公司|有限责任公司|有限公司|分公司|门店|专营店|旗舰店|美容院|美甲店|健身房|培训机构|教育科技公司|宠物医院|门诊部|修脚店|酒店|民宿|平台)")),
    # Mainland license plates.
    ("PLATE", re.compile(r"[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-Z][A-Z0-9]{4,6}")),
    # WeChat / QQ handles.
    ("SOCIAL", re.compile(r"(?:微信号?|WeChat|QQ号?|QQ)[:：]?\s*[A-Za-z0-9_\-]{5,24}", re.IGNORECASE)),
    # Amounts only in strict mode (standard keeps them for case comparison).
    ("AMOUNT", re.compile(r"(?<!\d)(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*(?:万元|万|元|块)")),
]

PERSON_RE = dict(PATTERNS)["PERSON"]
COMPANY_RE = dict(PATTERNS)["COMPANY"]

# These common role words are not names even though they match the honorific regex.
PERSON_ALLOWLIST = {
    "消费者", "经营者", "投诉人", "申请人", "当事人", "负责人", "代理人",
    "工作人", "销售人", "客服人", "医护人", "成年女", "老年女", "老年男",
}


def _mask_person(match: re.Match) -> str:
    token = match.group(0)
    role = ""
    role_match = re.match(r"^(消费者|投诉人|原告|被告|受害人|申请人)", token)
    if role_match and len(token) > len(role_match.group(0)):
        role = role_match.group(0)
        token = token[len(role):]
    if token in PERSON_ALLOWLIST or token.startswith("消费者"):
        return match.group(0)
    return role + PLACEHOLDERS["PERSON"]


def _mask_company(match: re.Match) -> str:
    token = match.group(0)
    # Do not destroy official organisation names in source citations.
    if "消费者" in token or "人民法院" in token or "人民检察院" in token or "管理局" in token:
        return token
    name = match.group(1)
    prefix = ""
    lead_re = re.compile(r"^(?:\d{2,4}年|年)?(?:与|和|在|由|向|到|为|是|被|对|从|给|跟|同|及)")
    while True:
        lead = lead_re.match(name)
        if not lead:
            break
        prefix += lead.group(0)
        name = name[lead.end():]
    return prefix + PLACEHOLDERS["COMPANY"]


def desensitize_text(
    text: str,
    strict: bool = False,
    keep_dates: bool = False,
) -> tuple[str, dict]:
    """Return (cleaned_text, report). The function is deterministic and idempotent."""
    counts: Counter[str] = Counter()
    mapping: "OrderedDict[str, str]" = OrderedDict()

    # Protect existing placeholders and (optionally) full dates so the
    # later regex passes cannot re-match text inside them.
    protected: "OrderedDict[str, str]" = OrderedDict()

    def stash(value: str) -> str:
        key = f"\x00{len(protected)}\x00"
        protected[key] = value
        return key

    text = re.sub(r"\[[^\]]{1,24}已脱敏\]", lambda m: stash(m.group(0)), text)
    if keep_dates:
        date_re = dict(PATTERNS)["DATE"]
        text = date_re.sub(lambda m: stash(m.group(0)), text)

    def replace(kind: str, match: re.Match) -> str:
        original = match.group(0)
        if kind == "DATE" and keep_dates:
            return original
        if kind == "PERSON":
            replacement = _mask_person(match)
        elif kind == "COMPANY":
            replacement = _mask_company(match)
        elif kind == "DATE":
            # Keep the year to preserve temporal context.
            replacement = f"{match.group(1)}年"
        elif kind == "ADDRESS":
            replacement = PLACEHOLDERS["ADDRESS"]
        else:
            replacement = PLACEHOLDERS[kind]
        if replacement != original:
            counts[kind] += 1
            mapping.setdefault(original, replacement)
        return replacement

    cleaned = text
    for kind, pattern in PATTERNS:
        if kind == "AMOUNT" and not strict:
            continue
        if kind == "PERSON":
            cleaned = pattern.sub(lambda m, k=kind: replace(k, m), cleaned)
        elif kind == "COMPANY":
            cleaned = pattern.sub(lambda m, k=kind: replace(k, m), cleaned)
        else:
            cleaned = pattern.sub(lambda m, k=kind: replace(k, m), cleaned)

    # Restore protected spans (placeholders and, when requested, dates).
    for key, value in reversed(list(protected.items())):
        cleaned = cleaned.replace(key, value)

    # Residual checks. These are warnings, not automatic edits.
    warnings: list[str] = []
    if re.search(r"(?<!\d)\d{11}(?!\d)", cleaned):
        warnings.append("仍有 11 位连续数字，请人工确认是否为手机号/账号")
    if re.search(r"(?<!\d)\d{17}[\dXx](?!\d)", cleaned):
        warnings.append("仍有 18 位身份证样式数字")
    if "@" in cleaned:
        warnings.append("文本仍包含 @，请确认是否为邮箱或社交账号")

    report = {
        "counts": dict(counts),
        "unique_replacements": dict(mapping),
        "warnings": warnings,
        "strict": strict,
        "keep_dates": keep_dates,
        "characters_before": len(text),
        "characters_after": len(cleaned),
    }
    return cleaned, report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="中文消费案例脱敏脚本（规则版）")
    parser.add_argument("--input", "-i", help="输入文本文件；不传则读 stdin")
    parser.add_argument("--output", "-o", help="输出文件；不传则打印到 stdout")
    parser.add_argument("--report", "-r", help="脱敏报告 JSON 路径")
    parser.add_argument("--text", "-t", help="直接处理一段文本")
    parser.add_argument("--strict", action="store_true", help="同时脱敏金额")
    parser.add_argument("--keep-dates", action="store_true", help="保留完整日期")
    args = parser.parse_args(argv)

    if args.text is not None:
        raw = args.text
    elif args.input:
        raw = Path(args.input).read_text(encoding="utf-8")
    else:
        raw = sys.stdin.read()

    cleaned, report = desensitize_text(raw, strict=args.strict, keep_dates=args.keep_dates)

    if args.output:
        Path(args.output).write_text(cleaned, encoding="utf-8")
    else:
        print(cleaned)

    if args.report:
        Path(args.report).write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2), file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())