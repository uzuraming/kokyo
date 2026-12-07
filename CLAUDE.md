# CLAUDE.md

このリポジトリ(**delivery-template = 本丸/upstream**)で作業するときの運用ガイド。
要件定義から納品までを一貫して回すためのテンプレート／プロセス／ツールを提供する。

## このリポジトリの原則
- **本丸は「型」だけを持つ**: 具体的な案件コード・特定技術・顧客固有物は持ち込まない。
  抽象化されたテンプレ・プロセス・技術構成の型・匿名化した実績だけを蓄積する。
- **実績で見積もる**: 勘ではなく、AIの過去実績(`estimation/task-log.jsonl`)から見積もる。
  待ち時間と実作業時間は**必ず分けて**扱う。採用パーセンタイルは p80。
- **常に上流へ還元**: 案件で得た横断的な学びは案件に閉じず、本丸へ PR する。
- **日本語主体**: テンプレ・ドキュメントは日本語。Gherkin は `# language: ja`。
  コード識別子・スキーマキーは英語。

## ワークフロー（00→05、詳細は docs/workflow.md）
1. **00 インテーク**: 顧客情報・課題(Why)・要求(What)を埋め、`【要確認】`を追加質問へ集約、リスクを洗い出す。
2. **01 要件定義**: 機能要件・非機能要件(測定可能に)・トレーサビリティ。
3. **02 振る舞い**: feature単位の日本語Gherkin。実行可能なテストにする(下記)。
4. **03 工数算出**: 実績から見積もり、残リスク分をバッファ上乗せ。
5. **04 実装**: `src-templates`の型を選んで具体化。feature を緑にする。
6. **05 納品**: チェックリスト→ふりかえり→実績記録→本丸へ還元PR。

## よく使うコマンド
```bash
# 新規案件を展開（templates/ 一式 + adr/knowledge/tests/steps を用意）
scripts/new-project.sh <案件名>

# 追加質問の抜けを検出（【要確認】/【仮】を集約）
scripts/collect-questions.sh projects/<案件>

# Gherkin を実行（feature + ステップ定義でテスト）
python3 bdd/run.py --features projects/<案件>/02-behavior --steps projects/<案件>/tests/steps

# 実績を記録（待ち時間と実作業時間を分けて）
python3 estimation/record.py --project <案件> --task-type feature \
  --characteristics crud,api-integration --complexity M --wait-min 20 --hands-on-min 100

# 工数を見積もる（案件まるごと）
python3 estimation/estimate.py --batch projects/<案件>/plan.json

# 納品ドキュメントの中間成果物を組み立て（清書は docx/pptx/xlsx スキル）
python3 docgen/build.py --project projects/<案件>

# 同梱コードのユニットテスト（標準ライブラリのみ）
python3 -m unittest discover -s tests
```

## 学びと決定の記録（どこに書くか）
| 種類 | 横断的（他案件でも効く） | 案件固有 |
|------|--------------------------|----------|
| 決定(なぜそうしたか) | 本丸 `adr/` | `projects/<案件>/adr/` |
| 学び・ノウハウ | 本丸 `knowledge/` | `projects/<案件>/knowledge/` |

- 記録の末尾「横断性の判定」を必ず埋める。迷ったら「別案件で明日また使うか？」で判定。
- 横断的なものは抽象化・匿名化して本丸へ PR（`docs/fork-and-upstream.md`）。

## スキル
- **`/upstream-lessons`**: 全案件の knowledge/adr/retrospective/task-log を横断レビューし、
  横断的な教訓だけを抽出して本丸への反映PRを提案する。定期棚卸し(`/loop /upstream-lessons`)や
  案件終了時のふりかえりで使う。
- **docx / pptx / xlsx スキル**: `docgen/build.py` の出力(`_build/`)を清書して納品文書を作る。
  体裁仕様は `docgen/specs/`。
- **`/codemap-updater`**: コードベースの構造を素早く把握するための `CODEMAP.md` を生成/更新する。
  不慣れなコードや大きな構造変更後、コンテキスト節約に使う。
  （出所: github.com/wrightjz/claude-code-tools。環境補助スキルであり本丸の「型」ではない）

## 規約・注意
- **スクリプトは標準ライブラリのみ**で書く(`bdd/`, `estimation/`, `docgen/build.py`)。追加依存は避ける。
- **コミットしない**: 秘匿情報(.env/鍵)、顧客の生データ、`_build/` の生成物、`*.docx/*.xlsx/*.pptx`
  (`.gitignore` 済み)。PR前に差分を目視し、秘匿混入を確認する。
- **本丸へ上げる前に匿名化**: 顧客名・環境依存値・案件固有ロジックを除去する。
- 日付や版数を勝手に捏造しない。必要ならユーザーに確認するか、コミット履歴/入力から取得する。
- 変更後は関連する CI(`.github/workflows/ci.yml`) が緑になることを確認する
  (Gherkinデモと見積りスクリプトのスモーク)。

## ディレクトリ早見表
`templates/`=案件テンプレ雛形 / `projects/`=案件展開先 / `bdd/`=Gherkin実行 /
`estimation/`=見積り / `docgen/`=納品文書生成 / `src-templates/`=技術構成の型 /
`adr/`・`knowledge/`=本丸の決定・学び / `docs/`=運用ドキュメント。
