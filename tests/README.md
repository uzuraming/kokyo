# tests — 同梱コードのユニットテスト

本丸が配る実行コード（`bdd/` `estimation/` `docgen/`）の回帰テスト。
リポジトリの方針どおり **標準ライブラリ(`unittest`)のみ**で、追加依存はない。

## 実行
```bash
python3 -m unittest discover -s tests           # 全部
python3 -m unittest tests.test_gherkin_runner   # 個別
python3 -m unittest discover -s tests -v        # 詳細
```

## 対象
| ファイル | 対象 | 主な検証 |
|----------|------|----------|
| `test_gherkin_runner.py` | `bdd/gherkin_runner.py` | パース(背景/アウトライン展開/テーブル/文字列/タグ継承)、実行(成功/失敗/未定義/タグ絞り/位置・名前付き引数/コンテキスト独立性) |
| `test_estimate.py` | `estimation/estimate.py` | パーセンタイル、total算出、母集団選択とフォールバック、統計と手戻り率、ログ読み込み |
| `test_docgen_build.py` | `docgen/build.py` | feature要約、見出し降格、要件定義書の綴じ込み/欠損注記、見積りJSON/CSV出力 |

CI(`.github/workflows/ci.yml`)の `unit-tests` ジョブで自動実行される。
