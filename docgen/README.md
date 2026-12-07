# docgen — 要件ドキュメント / 見積根拠資料の生成

案件の記入済みテンプレ（`projects/<案件>/`）と見積り結果から、
**docx / xlsx / pptx スキルをベースに**清書された納品ドキュメントを作る仕組み。

## 2段構え

```
[1] 組み立て (依存ゼロ・自動)          [2] 清書 (docx/pptx/xlsxスキル・Claude)
 build.py が案件テンプレを統合   ──►   スキルが _build/ を読み、体裁を作り込む
   projects/<案件>/_build/               → 要件定義書.docx / 見積書.xlsx / 見積根拠.pptx
     requirements-doc.md
     estimate.json / estimate.csv
```

- **[1] 組み立て** はスクリプトで決定的に行う（内容の抜け漏れを防ぐ）。
- **[2] 清書** は見た目の作り込みなので、専用スキルに任せる（表・見出し・配色・グラフ）。

## 使い方

### 1. 中間成果物を組み立てる
```bash
python3 docgen/build.py --project projects/<案件>
# → projects/<案件>/_build/ に requirements-doc.md, estimate.json, estimate.csv
```

### 2. スキルで清書する
`_build/` を入力に、下記スキルへ「清書して」と依頼する（Claude Code / claude.ai 上で）。
各ドキュメントの構成・体裁は `docgen/specs/` に定義。

| 成果物 | 使うスキル | 入力 | 仕様 |
|--------|-----------|------|------|
| 要件定義書 (.docx) | **docx** | `_build/requirements-doc.md` | `specs/requirements-doc.md` |
| 見積書・見積根拠 (.xlsx) | **xlsx** | `_build/estimate.json` (or .csv) | `specs/estimate-workbook.md` |
| 見積根拠プレゼン (.pptx) | **pptx** | `_build/estimate.json` + 要件サマリ | `specs/estimate-deck.md` |

依頼例:
> 「docxスキルで `projects/acme/_build/requirements-doc.md` を要件定義書として清書して。
>  体裁は `docgen/specs/requirements-doc.md` に従って。」

## なぜこの形か
- **本丸は体裁の“型”だけ持つ**: 具体的な清書ロジックはスキル側にあり、
  リポジトリは「何を・どの順で・どんな体裁で」という仕様(`specs/`)と、
  抜け漏れのない中間データ(`build.py`)だけを持つ。
- **CSVフォールバック**: xlsxスキルが使えない環境でも `estimate.csv` はExcelで直接開ける。
- 生成物(`_build/`)は成果物であってソースではないため、`.gitignore` 済み。
