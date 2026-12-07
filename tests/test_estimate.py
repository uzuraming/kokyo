"""estimation/estimate.py のユニットテスト（標準ライブラリのみ）。"""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "estimation"))
import estimate as est  # noqa: E402


def rec(task_type="feature", complexity="M", chars=None, wait=10, hands=90,
        total=None, outcome="success"):
    r = {
        "task_type": task_type, "complexity": complexity,
        "characteristics": chars or [], "wait_minutes": wait,
        "hands_on_minutes": hands, "outcome": outcome,
    }
    if total is not None:
        r["total_minutes"] = total
    return r


class HelperTest(unittest.TestCase):
    def test_percentile_interpolation(self):
        self.assertEqual(est.percentile([10, 20, 30, 40], 50), 25.0)
        self.assertAlmostEqual(est.percentile([10, 20, 30, 40], 80), 34.0)

    def test_percentile_edge(self):
        self.assertEqual(est.percentile([], 50), 0.0)
        self.assertEqual(est.percentile([5], 50), 5.0)

    def test_total_of(self):
        self.assertEqual(est.total_of(rec(wait=10, hands=90)), 100)          # 合算
        self.assertEqual(est.total_of(rec(wait=10, hands=90, total=200)), 200)  # 明示優先

    def test_confidence_thresholds(self):
        self.assertEqual(est.confidence(0), "実績なし")
        self.assertEqual(est.confidence(3), "低（サンプル少・要注意）")
        self.assertEqual(est.confidence(7), "中")
        self.assertEqual(est.confidence(8), "高")


class SelectSampleTest(unittest.TestCase):
    def test_filters_by_task_type_and_complexity(self):
        records = [rec("feature", "M"), rec("feature", "S"), rec("test", "M")]
        pool, basis = est.select_sample(records, "feature", "M", None)
        self.assertEqual(len(pool), 1)
        self.assertIn("complexity=M", basis)

    def test_complexity_fallback_when_no_match(self):
        records = [rec("feature", "M"), rec("feature", "M")]
        pool, basis = est.select_sample(records, "feature", "L", None)
        self.assertEqual(len(pool), 2)            # 全規模へフォールバック
        self.assertIn("フォールバック", basis)

    def test_characteristics_no_overlap_falls_back(self):
        records = [rec("feature", "M", ["crud"]), rec("feature", "M", ["crud"])]
        pool, basis = est.select_sample(records, "feature", "M", ["auth"])
        self.assertEqual(len(pool), 2)            # 重なり無し→種別/規模のみ
        self.assertIn("重なり無し", basis)

    def test_characteristics_overlap_preferred(self):
        records = [
            rec("feature", "M", ["crud"]),
            rec("feature", "M", ["crud"]),
            rec("feature", "M", ["crud"]),
            rec("feature", "M", ["auth"]),
        ]
        pool, basis = est.select_sample(records, "feature", "M", ["crud"])
        self.assertEqual(len(pool), 3)            # crud を含むものだけ
        self.assertIn("characteristics", basis)


class EstimateOneTest(unittest.TestCase):
    def test_stats_and_rework(self):
        records = [
            rec("feature", "M", ["crud"], wait=10, hands=80, outcome="rework"),
            rec("feature", "M", ["crud"], wait=20, hands=100),
            rec("feature", "M", ["crud"], wait=30, hands=120),
        ]
        e = est.estimate_one(records, "feature", "M", ["crud"])
        self.assertEqual(e["sample_size"], 3)
        self.assertEqual(e["hands_on"]["p50"], 100)     # 中央値
        self.assertEqual(e["wait"]["p50"], 20)
        self.assertEqual(e["total"]["p50"], 120)        # 20+100
        self.assertAlmostEqual(e["rework_rate"], round(1 / 3, 2))

    def test_no_data(self):
        e = est.estimate_one([], "feature", "M", ["crud"])
        self.assertEqual(e["sample_size"], 0)
        self.assertEqual(e["confidence"], "実績なし")
        self.assertIsNone(e["rework_rate"])


class LoadRecordsTest(unittest.TestCase):
    def test_load_skips_blank_and_bad_lines(self):
        tmp = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False, encoding="utf-8")
        tmp.write('{"task_type":"feature","complexity":"M","wait_minutes":1,"hands_on_minutes":2}\n')
        tmp.write("\n")
        tmp.write("これはJSONではない\n")
        tmp.write('{"task_type":"test","complexity":"S","wait_minutes":3,"hands_on_minutes":4}\n')
        tmp.close()
        records = est.load_records(tmp.name)
        self.assertEqual(len(records), 2)

    def test_load_missing_file(self):
        self.assertEqual(est.load_records("/no/such/file.jsonl"), [])


if __name__ == "__main__":
    unittest.main()
