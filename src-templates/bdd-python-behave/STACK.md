# 技術構成の型: BDD (Python / behave)

同梱の軽量ランナー(`bdd/`)から、成熟したPython BDDへ移行するときの型。
feature ファイル(`02-behavior/*.feature`)はそのまま流用できる。

## 適用する案件特性
- 特性タグ: `gherkin, e2e, python`
- Pythonバックエンド案件で、豊富なレポート/フック/並列実行が必要になったとき。

## 非適用条件
- 案件がPython以外主体（→ `bdd-node-cucumber` などを検討）。
- ごく小規模で同梱ランナーで十分なとき（移行しない）。

## 構成の型
| 項目 | 選定 | 備考 |
|------|------|------|
| ランナー | behave | 日本語Gherkin対応(`# language: ja`) |
| ステップ配置 | `features/steps/` | behave既定 |
| フック | `features/environment.py` | before/after scenario |
| レポート | JUnit/allure | CI連携 |

## セットアップ
```bash
pip install behave
# ディレクトリ構成（behave既定）
# features/
#   *.feature           ← 02-behavior/*.feature をコピー/シンボリックリンク
#   steps/steps.py      ← ステップ定義
#   environment.py      ← フック
behave
```

## ステップ定義の対応
同梱ランナーの `@given/@when/@then` は behave と同じ書き味なので移植は容易。
- 同梱: `from gherkin_runner import given, when, then`
- behave: `from behave import given, when, then`
- `ctx.xxx` → behave では `context.xxx`（引数名を `context` にするだけ）。

## feature との対応
`02-behavior/*.feature` を `features/` 配下へ置けば、タグ・アウトライン・
データテーブルすべて behave が解釈する。
