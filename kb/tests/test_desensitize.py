# -*- coding: utf-8 -*-
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from desensitize import desensitize_text  # noqa: E402


class DesensitizeTest(unittest.TestCase):
    def setUp(self):
        self.raw = (ROOT / "tests" / "fixtures" / "raw_case.txt").read_text(encoding="utf-8")

    def test_standard_mode_removes_direct_identifiers(self):
        cleaned, report = desensitize_text(self.raw)
        for needle in [
            "13800138000",
            "110101199001011234",
            "test@example.com",
            "京A12345",
            "abc12345",
            "（2023）京0105民初12345号",
            "北京某某科技有限公司",
            "北京市朝阳区",
        ]:
            self.assertNotIn(needle, cleaned, f"residual PII: {needle}")
        self.assertIn("[手机号已脱敏]", cleaned)
        self.assertIn("[身份证号已脱敏]", cleaned)
        self.assertIn("[主体已脱敏]", cleaned)
        self.assertEqual(report["counts"].get("PHONE"), 1)

    def test_name_and_date(self):
        cleaned, _ = desensitize_text(self.raw)
        self.assertNotIn("张三", cleaned)
        self.assertIn("[姓名已脱敏]", cleaned)
        self.assertIn("2023年", cleaned)
        self.assertNotIn("5月1日", cleaned)

    def test_standard_keeps_amount_but_strict_masks_it(self):
        standard, _ = desensitize_text(self.raw)
        strict, _ = desensitize_text(self.raw, strict=True)
        self.assertIn("3万元", standard)
        self.assertNotIn("3万元", strict)
        self.assertIn("[金额已脱敏]", strict)

    def test_idempotent(self):
        once, _ = desensitize_text(self.raw)
        twice, report = desensitize_text(once)
        self.assertEqual(once, twice)
        self.assertEqual(sum(report["counts"].values()), 0)

    def test_keep_dates(self):
        cleaned, _ = desensitize_text(self.raw, keep_dates=True)
        self.assertIn("2023年5月1日", cleaned)


if __name__ == "__main__":
    unittest.main()