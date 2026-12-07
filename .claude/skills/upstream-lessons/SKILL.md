---
name: upstream-lessons
description: "案件横断で本丸(upstream)を改善できる教訓を棚卸しするスキル。projects/配下の全案件の knowledge / adr / retrospective / task-log を横断レビューし、横断的に効く学びだけを抽出して、本丸のテンプレ・knowledge・adr・src-templates への反映PRを提案・作成する。定期的な本丸の底上げ、案件終了時のふりかえり、『本丸に活かせる教訓はないか』を確認したいときに使う。"
---

# upstream-lessons — 案件から本丸を改善する棚卸し

各案件に閉じた学びを本丸へ還元し、次案件を強くするためのレビュースキル。
「案件横断で効くもの＝本丸へ／案件固有＝本丸には上げない」を判定し、
本丸への反映を **PR として提案** する。

## 前提の切り分け（最重要）
- **横断的（本丸へ昇格）**: 他案件でも再現する型・傾向・チェック観点・技術構成の抽象。
- **案件固有（昇格しない）**: 特定顧客の事情、固有の業務ルール、その案件だけの技術選定。
迷ったら「別案件で明日また使うか？」で判定する。Noなら昇格しない。

## 手順

### 1. 収集（全案件を横断で読む）
次を走査して学びの生データを集める。
- `projects/*/knowledge/*.md` … 案件ナレッジ（「横断性の判定」チェックに注目）
- `projects/*/adr/*.md` … 案件ADR（スコープ=横断 のもの）
- `projects/*/04-delivery/retrospective.md` … ふりかえり（「本丸へ還元するもの」節）
- `estimation/task-log.jsonl` … 特性別の傾向（手戻り率が高い特性、待ち時間が伸びる特性）

参考コマンド:
```bash
# 昇格候補として明示チェックされた学び
grep -rl "他案件にも当てはまる" projects/*/knowledge projects/*/adr 2>/dev/null
# retrospective の還元セクション
grep -rn "本丸へ還元するもの" -A 12 projects/*/04-delivery/retrospective.md 2>/dev/null
# 特性別の手戻り傾向（task-logから）
python3 - <<'PY'
import json,collections
c=collections.Counter(); r=collections.Counter()
for l in open('estimation/task-log.jsonl',encoding='utf-8'):
    l=l.strip()
    if not l: continue
    d=json.loads(l)
    for ch in d.get('characteristics',[]):
        c[ch]+=1
        if d.get('outcome')=='rework': r[ch]+=1
for ch,n in c.most_common():
    if r[ch]: print(f"{ch}: {r[ch]}/{n} rework")
PY
```

### 2. 重複排除（本丸に既にあるか）
本丸の `knowledge/`, `adr/`, `src-templates/`, 各 `templates/` と突き合わせ、
既出・既反映のものは除外する。似た学びは1件に統合する。

### 3. 横断性の判定
残った候補を「横断的／案件固有」に仕分ける。横断的なものだけ次へ。
判定理由を一言添える（例: 「3案件中2件で同傾向 → 横断」）。

### 4. 反映方針を決める（どこに効かせるか）
候補ごとに、本丸のどこを変えるかを決める。
- テンプレ改善 → `templates/**`（観点の追加、書式改善）
- 再利用ナレッジ → `knowledge/<カテゴリ>-<名前>.md`（`_template.md` に沿う）
- 決定事項 → `adr/00NN-*.md`（`0000-template.md` に沿う、索引も更新）
- 技術構成の型 → `src-templates/<特性>/STACK.md`（**抽象化必須**）
- 見積りの解釈 → `docs/estimation.md` や task-log の運用注記
- チェックリスト → `risk-register.md` / `nfr-verification.md` の項目追加

### 5. 匿名化・秘匿チェック（PR前必須）
本丸へ上げる内容から、顧客名・秘匿値・環境依存・案件固有ロジックを**除去**する。
差分を目視し、シークレットが混入していないか確認する。

### 6. PRを提案・作成
- 本丸の作業ブランチを切る（例: `upstream/lessons-YYYYMMDD`。日付はユーザーに確認するか
  リポジトリのコミット履歴から取得。日時を勝手に捏造しない）。
- 変更を小さく分けてコミットし、PR を作成する。
- PR本文に「どの案件の学びを、なぜ横断と判断し、本丸のどこに反映したか」を、
  昇格した候補ごとに列挙する。案件固有として**見送った**ものも理由付きで記載する。
- リポジトリに PRテンプレートがあれば、その見出し構成に合わせる。

## 出力（PRを作らない/作れない場合）
棚卸し結果の要約を返す:
- 昇格候補（反映先つき） / 見送り（理由つき） / 重複で除外 / task-logの傾向。
ユーザーが承認したら 6 の PR 作成へ進む。判断が割れる項目は AskUserQuestion で確認する。

## 定期実行
「定期的に本丸を改善する」用途では、このスキルを間隔実行できる:
- `/loop` で回す（例: 週次で `/upstream-lessons`）。
- または本丸リポジトリで cron/CI から起動する。
新規の昇格候補が無ければ「該当なし」を返して終了する（空PRは作らない）。
