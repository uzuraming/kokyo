"""bdd/gherkin_runner.py のユニットテスト（標準ライブラリのみ）。"""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "bdd"))
import gherkin_runner as gr  # noqa: E402


def write_feature(text):
    tmp = tempfile.NamedTemporaryFile("w", suffix=".feature", delete=False, encoding="utf-8")
    tmp.write(text)
    tmp.close()
    return tmp.name


class ParseTest(unittest.TestCase):
    def test_parse_basic(self):
        path = write_feature(
            "# language: ja\n"
            "@feat\n"
            "機能: ログイン\n"
            "  説明行はスキップされる\n"
            "  背景:\n"
            "    前提 前準備\n"
            "  @正常系\n"
            "  シナリオ: 成功する\n"
            "    もし 実行する\n"
            "    ならば 成功\n"
        )
        f = gr.parse_feature(path)
        self.assertEqual(f.name, "ログイン")
        self.assertEqual(len(f.background), 1)
        self.assertEqual(len(f.scenarios), 1)
        sc = f.scenarios[0]
        self.assertEqual(len(sc.steps), 2)
        # シナリオタグに feature タグが継承される
        self.assertIn("@feat", sc.tags)
        self.assertIn("@正常系", sc.tags)

    def test_outline_expansion(self):
        path = write_feature(
            "# language: ja\n"
            "機能: 計算\n"
            "  シナリオアウトライン: 加算\n"
            "    もし <a> と <b> を足す\n"
            "    ならば 結果は <r>\n"
            "    例:\n"
            "      | a | b | r |\n"
            "      | 1 | 2 | 3 |\n"
            "      | 4 | 5 | 9 |\n"
        )
        f = gr.parse_feature(path)
        self.assertEqual(len(f.scenarios), 2)
        self.assertIn("(例1)", f.scenarios[0].name)
        # プレースホルダが置換されている
        self.assertEqual(f.scenarios[0].steps[0].text, "1 と 2 を足す")
        self.assertEqual(f.scenarios[1].steps[1].text, "結果は 9")

    def test_data_table_and_docstring(self):
        path = write_feature(
            "# language: ja\n"
            "機能: データ\n"
            "  シナリオ: テーブルと文字列\n"
            "    前提 次の表\n"
            "      | key | val |\n"
            "      | a   | 1   |\n"
            "      | b   | 2   |\n"
            "    もし 本文\n"
            '      """\n'
            "      複数行\n"
            "      テキスト\n"
            '      """\n'
            "    ならば OK\n"
        )
        f = gr.parse_feature(path)
        sc = f.scenarios[0]
        self.assertEqual(sc.steps[0].table, [{"key": "a", "val": "1"}, {"key": "b", "val": "2"}])
        self.assertEqual(sc.steps[1].text_block, "複数行\nテキスト")

    def test_missing_feature_raises(self):
        path = write_feature("# コメントだけ\n")
        with self.assertRaises(SyntaxError):
            gr.parse_feature(path)

    def test_unknown_line_after_steps_raises(self):
        path = write_feature(
            "機能: x\n"
            "  シナリオ: s\n"
            "    もし 何か\n"
            "    解釈できない素の行\n"
        )
        with self.assertRaises(SyntaxError):
            gr.parse_feature(path)


class RunTest(unittest.TestCase):
    def setUp(self):
        gr.reset_registry()

    def _register_calc(self):
        @gr.given(r'値 (?P<n>\d+) がある')
        def _(ctx, n):
            ctx.n = int(n)

        @gr.when(r'(?P<m>\d+) を足す')
        def _(ctx, m):
            ctx.n += int(m)

        @gr.then(r'結果は (?P<r>\d+)')
        def _(ctx, r):
            assert ctx.n == int(r), f"{ctx.n} != {r}"

    def test_pass(self):
        self._register_calc()
        path = write_feature(
            "機能: 計算\n"
            "  シナリオ: 加算\n"
            "    前提 値 2 がある\n"
            "    もし 3 を足す\n"
            "    ならば 結果は 5\n"
        )
        res = gr.run([path], verbose=False)
        self.assertEqual((res.passed, res.failed), (1, 0))

    def test_fail_assertion(self):
        self._register_calc()
        path = write_feature(
            "機能: 計算\n"
            "  シナリオ: 誤り\n"
            "    前提 値 2 がある\n"
            "    もし 3 を足す\n"
            "    ならば 結果は 99\n"
        )
        res = gr.run([path], verbose=False)
        self.assertEqual((res.passed, res.failed), (0, 1))
        self.assertTrue(res.failures)

    def test_undefined_step(self):
        # 何も登録しない
        path = write_feature(
            "機能: 未定義\n"
            "  シナリオ: s\n"
            "    もし 定義のないステップ\n"
        )
        res = gr.run([path], verbose=False)
        self.assertEqual(res.failed, 1)
        self.assertIn("定義のないステップ", res.undefined)

    def test_and_but_matched_regardless_of_keyword(self):
        @gr.step(r'状態A')
        def _(ctx):
            ctx.a = True

        @gr.step(r'状態B')
        def _(ctx):
            assert getattr(ctx, "a", False)

        path = write_feature(
            "機能: かつ\n"
            "  シナリオ: s\n"
            "    前提 状態A\n"
            "    かつ 状態B\n"
        )
        res = gr.run([path], verbose=False)
        self.assertEqual((res.passed, res.failed), (1, 0))

    def test_positional_groups(self):
        @gr.when(r'(\d+) たす (\d+)')
        def _(ctx, a, b):
            ctx.r = int(a) + int(b)

        @gr.then(r'合計 (\d+)')
        def _(ctx, total):
            assert ctx.r == int(total)

        path = write_feature(
            "機能: 位置引数\n"
            "  シナリオ: s\n"
            "    もし 2 たす 3\n"
            "    ならば 合計 5\n"
        )
        res = gr.run([path], verbose=False)
        self.assertEqual((res.passed, res.failed), (1, 0))

    def test_tag_filter(self):
        @gr.step(r'.*')
        def _(ctx):
            pass

        path = write_feature(
            "機能: タグ\n"
            "  @a\n"
            "  シナリオ: A\n"
            "    もし x\n"
            "  @b\n"
            "  シナリオ: B\n"
            "    もし y\n"
        )
        inc = gr.run([path], includes=["@a"], verbose=False)
        self.assertEqual(inc.passed, 1)
        exc = gr.run([path], excludes=["@a"], verbose=False)
        self.assertEqual(exc.passed, 1)  # B のみ

    def test_context_is_fresh_per_scenario(self):
        @gr.given(r'カウンタ設定')
        def _(ctx):
            ctx.count = 1

        @gr.then(r'カウンタは 1')
        def _(ctx):
            assert ctx.count == 1

        path = write_feature(
            "機能: 独立性\n"
            "  シナリオ: 一回目\n"
            "    前提 カウンタ設定\n"
            "    ならば カウンタは 1\n"
            "  シナリオ: 二回目\n"
            "    前提 カウンタ設定\n"
            "    ならば カウンタは 1\n"
        )
        res = gr.run([path], verbose=False)
        self.assertEqual((res.passed, res.failed), (2, 0))


if __name__ == "__main__":
    unittest.main()
