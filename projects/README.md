# projects — 個別案件の展開先

本丸(upstream)のテンプレを **フォークのように** 展開して、案件ごとに情報を蓄積する場所。

## 新規案件を起こす
```bash
scripts/new-project.sh <案件名>
# 例: scripts/new-project.sh acme-inventory
```

`templates/` 一式が `projects/<案件名>/` にコピーされ、次の構成ができる:

```
projects/<案件名>/
├── 00-intake/        顧客情報・課題・要求・追加質問・リスク台帳
├── 01-requirements/  機能要件・非機能要件・トレーサビリティ
├── 02-behavior/      日本語Gherkin feature・非機能検証
├── 03-estimation/    見積書
├── 04-delivery/      納品チェックリスト・ふりかえり
├── adr/              この案件の決定記録（横断的なものは本丸へ昇格）
├── knowledge/        この案件の学び（横断的なものは本丸へ昇格）
├── tests/steps/      02-behavior の feature を実行するステップ定義
├── src/              src-templates から選んだ型を具体化
└── plan.json         estimate.py --batch 用のタスク一覧
```

## 案件の進め方
`docs/workflow.md` の 00→05 を順に進める。
実績は都度 `estimation/record.py --project <案件名> ...` で本丸の task-log に記録する
（見積り母集団は本丸で一元管理し、全案件で共有する）。

## フォーク運用の選択肢
- **モノレポ運用**: 本丸のこのリポジトリ内 `projects/` に案件を置く（軽量・小規模向け）。
- **別リポジトリ運用**: 案件ごとに本丸を GitHub fork し、独立リポジトリで進める（顧客分離が必要な場合）。
  この場合の上流への還元フローは `docs/fork-and-upstream.md` を参照。

> 秘匿情報・顧客の実データはコミットしない。`.gitignore` と各テンプレの記入ルールに従う。
