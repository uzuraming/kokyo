"""docgen/build.py のユニットテスト（標準ライブラリのみ）。"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "docgen"))
import build  # noqa: E402


def read(path, encoding="utf-8"):
    with open(path, encoding=encoding) as f:
        return f.read()


def make_project(tmp):
    """最小の案件ディレクトリを作る。"""
    os.makedirs(os.path.join(tmp, "00-intake"))
    os.makedirs(os.path.join(tmp, "01-requirements"))
    os.makedirs(os.path.join(tmp, "02-behavior"))
    with open(os.path.join(tmp, "00-intake", "customer-profile.md"), "w", encoding="utf-8") as f:
        f.write("# 顧客情報\n\n## 基本情報\n顧客名: テスト社\n")
    with open(os.path.join(tmp, "02-behavior", "login.feature"), "w", encoding="utf-8") as f:
        f.write("# language: ja\n機能: ログイン\n  シナリオ: A\n    もし x\n  シナリオ: B\n    もし y\n")
    with open(os.path.join(tmp, "plan.json"), "w", encoding="utf-8") as f:
        json.dump([{"task_type": "feature", "complexity": "M",
                    "characteristics": ["crud"], "count": 2}], f)
    return tmp


class BuildTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.project = make_project(self._tmp.name)
        self.out = os.path.join(self.project, "_build")
        os.makedirs(self.out, exist_ok=True)

    def tearDown(self):
        self._tmp.cleanup()

    def test_collect_features(self):
        feats = build.collect_features(self.project)
        self.assertEqual(len(feats), 1)
        fname, name, n = feats[0]
        self.assertEqual(name, "ログイン")
        self.assertEqual(n, 2)             # シナリオ2件

    def test_demote_headings(self):
        self.assertEqual(build.demote_headings("# A\n本文\n## B"), "## A\n本文\n### B")

    def test_requirements_doc_contains_content_and_missing_note(self):
        path, n_feats = build.build_requirements_doc(self.project, self.out)
        self.assertTrue(os.path.exists(path))
        self.assertEqual(n_feats, 1)
        text = read(path)
        self.assertIn("要件定義書：", text)
        self.assertIn("テスト社", text)        # 綴じ込まれた本文
        self.assertIn("（未作成: 00-intake/issues.md）", text)  # 欠損ファイルの注記
        self.assertIn("| login.feature | ログイン | 2 |", text)  # feature一覧

    def test_estimate_outputs(self):
        json_path, csv_path = build.build_estimate(self.project, self.out)
        self.assertTrue(os.path.exists(json_path))
        self.assertTrue(os.path.exists(csv_path))
        payload = json.loads(read(json_path))
        self.assertEqual(len(payload["tasks"]), 1)
        self.assertEqual(payload["tasks"][0]["count"], 2)
        self.assertIn("totals", payload)
        # CSV は Excel 用に BOM 付き + 合計行
        raw = read(csv_path, encoding="utf-8-sig")
        self.assertIn("合計", raw)

    def test_estimate_skipped_without_plan(self):
        os.remove(os.path.join(self.project, "plan.json"))
        json_path, csv_path = build.build_estimate(self.project, self.out)
        self.assertIsNone(json_path)
        self.assertIsNone(csv_path)


if __name__ == "__main__":
    unittest.main()
