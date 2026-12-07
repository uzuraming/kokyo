# estimation — AI実績にもとづく工数算出

「勘」ではなく、**過去にAIが同種タスクへ実際に要した時間** から工数を見積もる仕組み。
待ち時間（依存・CI・回答待ち）と実作業時間（手を動かした時間）を分けて蓄積・算出する。

## ファイル
| ファイル | 役割 |
|----------|------|
| `task-log.jsonl` | 実績DB（1行1レコードの追記型）。母集団になる |
| `task-log.schema.json` | 実績1件のスキーマ定義 |
| `record.py` | 実績を1件追記する |
| `estimate.py` | 実績から見積もる（単一タスク / 案件まるごと） |
| `plan.example.json` | `estimate.py --batch` 用のタスク一覧サンプル |

## 実績を記録する

```bash
python3 estimation/record.py \
  --project acme-inventory --task-type feature \
  --characteristics crud,api-integration --complexity M \
  --wait-min 20 --hands-on-min 100 --outcome success \
  --note "在庫一覧+検索"
```

- `--wait-min` … 手が止まっていた時間（AI応答・CI・レビュー・顧客回答待ち等）
- `--hands-on-min` … 実際に手を動かした時間
- この2つを **必ず分けて** 記録するのが精度の要。

## 見積もる

### 単一タスク
```bash
python3 estimation/estimate.py --task-type feature \
  --characteristics crud,api-integration --complexity M
```

### 案件まるごと（タスク一覧の合計）
```bash
python3 estimation/estimate.py --batch estimation/plan.example.json
```

## 見積りロジック（何をしているか）

1. **母集団選択**: 同じ `task_type × complexity` の実績を集める。
   なければ全規模へフォールバックする（基準は出力に明示）。
2. **特性で優先**: `characteristics` の重なる実績があれば優先。
   十分な数（3件以上）が無ければ絞り込みを緩める。
3. **待ち/作業を分離**して、それぞれ **p50（中央値）** と **p80** を出す。
4. **信頼度**: サンプル数で判定（0=実績なし / 1-3=低 / 4-7=中 / 8+=高）。
5. **手戻り率**: `outcome=rework` の割合。高ければバッファの根拠になる。

推奨は **p80 を採用見積り** とし、リスク台帳の未解決事項ぶんのバッファを別途上乗せする。

## 運用のコツ
- タスクを実施したら**その都度** `record.py` で記録する（後回しにすると精度が落ちる）。
- 特性タグ(`characteristics`)は語彙を揃えると効く。よく使う例:
  `crud, api-integration, ui, auth, batch, realtime, search, payment,
  data-migration, e2e, gherkin, non-functional, intake`。
- 案件終了時（05-納品）に実績を確定させ、本丸へも匿名化して還元すると、
  全案件横断で見積り母集団が育つ。
