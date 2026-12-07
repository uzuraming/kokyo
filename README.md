# delivery-template

要件定義から納品までを **1つのワークフロー** として回すためのテンプレートリポジトリ。

顧客情報・課題・要求を入力すると、追加質問の洗い出し → リスク分析 → 要件定義（機能/非機能）→
Gherkin による振る舞い定義 → **AI実績にもとづく工数算出** → 実装 → 納品、までを
一貫したフォーマットで進められる。

このリポジトリ（＝**本丸 / upstream**）をひな型として、案件ごとに `projects/<案件名>/` へ
フォークのように展開して蓄積し、汎用化できた知見・改善はこの本丸へ PR で還元する。

---

## 全体フロー

```
[00 インテーク]           顧客情報・課題・要求(テンプレmd)を入力
     │                    → 追加質問事項を吐き出す
     │                    → リスクを洗い出し、回避策/解決策を整理
     ▼
[01 要件定義]             機能要件 / 非機能要件を一覧化
     │                    要求 ⇄ 要件のトレーサビリティを張る
     ▼
[02 振る舞い定義]         feature 単位で日本語 Gherkin を書く
     │                    非機能は「測定可能なものは Gherkin、それ以外は fitness/チェックリスト」
     ▼
[03 工数算出]             残リスク・未解決事項を踏まえ、
     │                    AIの過去実績(task-log)から工数を見積もる
     │                    （待ち時間 と 実作業時間 を分離して算出）
     ▼
[04 実装]                 feature が固まったら実装へ。
     │                    具体技術は案件依存 → src-templates から特性に合う構成を選ぶ
     ▼
[05 納品]                 納品チェックリスト → 実績を task-log に記録
                          → 汎用化できる知見/コードを本丸へ PR
```

各ステージの詳細は [`docs/workflow.md`](docs/workflow.md) を参照。

---

## ディレクトリ構成

| パス | 役割 |
|------|------|
| `docs/` | ワークフロー・見積り・fork/上流PR の運用ドキュメント |
| `bdd/` | 日本語Gherkinを実行する依存ゼロのBDDランナー（feature→テスト） |
| `docgen/` | 要件定義書(docx)・見積書(xlsx)・見積根拠(pptx)を生成（docx/pptx/xlsxスキルベース） |
| `adr/` | 本丸(横断)のアーキテクチャ決定記録 |
| `knowledge/` | 本丸(横断)の学び・ナレッジ |
| `.claude/skills/upstream-lessons/` | 案件横断の教訓を棚卸しし本丸へ還元PRを提案するスキル |
| `templates/00-intake/` | 顧客情報・課題・要求・追加質問・リスク台帳のテンプレ |
| `templates/01-requirements/` | 機能要件・非機能要件・トレーサビリティ |
| `templates/02-behavior/` | 日本語 Gherkin の feature テンプレ、非機能検証の指針 |
| `templates/03-estimation/` | 見積書テンプレ |
| `templates/04-delivery/` | 納品チェックリスト・ふりかえり |
| `estimation/` | 実績蓄積(JSONL) と 見積り/記録スクリプト |
| `src-templates/` | 案件特性ごとの技術構成（フレームワーク）の蓄積 |
| `projects/` | 個別案件をフォークのように展開する場所 |

---

## 使い方（クイックスタート）

### 1. 新規案件を起こす

```bash
# 本丸のテンプレを案件フォルダへ展開
scripts/new-project.sh acme-inventory
# → projects/acme-inventory/ に 00〜04 のテンプレ一式がコピーされる
```

### 2. インテーク → 要件定義 → 振る舞い定義

`projects/<案件名>/00-intake/` から順に md を埋める。
埋めながら「追加質問事項」「リスク台帳」を更新していく。
`02-behavior/*.feature`（日本語Gherkin）はステップ定義を書いて**実行可能なテスト**にする：

```bash
python3 bdd/run.py --features projects/<案件名>/02-behavior --steps projects/<案件名>/tests/steps
```

### 3. 工数を見積もる

```bash
# 実績を1件記録する
python3 estimation/record.py \
  --project acme-inventory --task-type feature \
  --characteristics crud,api-integration --complexity M \
  --wait-min 20 --hands-on-min 100 --note "在庫一覧+検索"

# 特性から工数を見積もる（過去実績の統計）
python3 estimation/estimate.py --task-type feature \
  --characteristics crud,api-integration --complexity M
```

詳細は [`docs/estimation.md`](docs/estimation.md)。

### 4. 実装

`src-templates/` から案件特性に合う技術構成を選び、`projects/<案件名>/src/` へ展開する。
本丸は具体技術を持たない — 蓄積された「型」だけを持つ。

### 5. 納品と還元

`templates/04-delivery/` のチェックリストで締め、実績を `task-log.jsonl` に記録。
汎用化できた知見・テンプレ改善・抽象化コードは本丸へ PR する
（[`docs/fork-and-upstream.md`](docs/fork-and-upstream.md)）。

---

## 設計の原則

- **本丸は「型」だけを持つ** — 具体的な案件コードや特定技術は持ち込まず、抽象化された
  テンプレ・プロセス・技術構成の型だけを蓄積する。
- **実績で見積もる** — 勘ではなく、過去にAIが同種タスクへ要した時間（待ち/作業を分離）で見積もる。
- **常に上流へ還元** — 案件で得た改善は案件に閉じず、本丸へ PR して次案件を強くする。
