# ワークフロー詳細：要件定義 〜 納品

各ステージの「入力 / やること / 出力 / 完了条件(DoD)」を定義する。
上のステージの出力が下のステージの入力になる。前ステージが DoD を満たさないまま
次へ進まない（進む場合は「未解決事項」として明示的に持ち越す）。

---

## 00. インテーク（情報収集とリスク洗い出し）

**入力**
- 顧客からの一次情報（ヒアリングメモ、既存資料、RFP など）

**やること**
1. `00-intake/customer-profile.md` に顧客情報を整理する。
2. `00-intake/issues.md` に顧客の**課題**（現状の困りごと）を一覧化する。
3. `00-intake/requests.md` に顧客の**要求**（こうしたい）を一覧化する。
   - 課題と要求は分けて管理する。課題＝Why、要求＝What。
4. 情報の穴を `00-intake/open-questions.md` に**追加質問事項**として吐き出す。
   - 各テンプレの「未確定」「要確認」マーカーから機械的に拾えるようにする。
5. `00-intake/risk-register.md` にリスクを洗い出し、
   各リスクへ **回避策 / 軽減策 / 転嫁 / 受容** のいずれかと具体アクションを紐づける。

**出力**
- 埋まった顧客情報・課題一覧・要求一覧
- 追加質問リスト（顧客へ投げる）
- リスク台帳（対応方針つき）

**DoD**
- すべての要求が「どの課題を解くのか」に紐づいている。
- 追加質問が顧客へ送付され、回答が要求/課題へ反映されている。
- 高（発生度×影響度）のリスクに、対応方針と担当が付いている。

---

## 01. 要件定義（機能 / 非機能）

**入力**
- 00 の課題一覧・要求一覧・リスク台帳

**やること**
1. 要求を **機能要件** に落とす → `01-requirements/functional-requirements.md`
2. 品質・制約を **非機能要件** に落とす → `01-requirements/non-functional-requirements.md`
   - 非機能は ISO/IEC 25010 の品質特性（性能効率性・信頼性・セキュリティ・保守性 等）を
     チェックリストとして漏れを防ぐ。
3. `01-requirements/traceability-matrix.md` で
   **課題 → 要求 → 機能要件 → feature → テスト** の追跡関係を張る。

**出力**
- 機能要件一覧（ID付き）
- 非機能要件一覧（ID付き・測定可能な受入基準つき）
- トレーサビリティマトリクス

**DoD**
- すべての機能要件が要求に紐づく（孤立要件ゼロ）。
- 非機能要件が**測定可能**（例：「速い」ではなく「95パーセンタイルで 300ms 以内」）。

---

## 02. 振る舞い定義（Gherkin）

**入力**
- 01 の機能要件・非機能要件

**やること**
1. feature 単位で日本語 Gherkin を書く → `02-behavior/*.feature`（`# language: ja`）。
   1 feature = 1 機能要件のまとまり。シナリオは Given/When/Then（前提/もし/ならば）。
2. 非機能要件のうち **測定可能なもの** は Gherkin シナリオ化する
   （性能・可用性・セキュリティの一部）。詳細と可否の判断は
   `02-behavior/README.md` を参照。
3. Gherkin で表現しづらい非機能（保守性・コード品質など）は
   `02-behavior/nfr-verification.md` に fitness function / チェックリストとして定義する。

3. feature を **実行可能なテスト** にする。ステップ定義を `tests/steps/` に書き、
   `bdd/run.py` で実行する（詳細は [`../bdd/README.md`](../bdd/README.md)）。
   ```bash
   python3 bdd/run.py --features projects/<案件>/02-behavior --steps projects/<案件>/tests/steps
   ```

**出力**
- feature ファイル群（受入シナリオ）
- feature を実行するステップ定義（`tests/steps/`）
- 非機能の検証方法定義

**DoD**
- すべての機能要件に対応する feature が存在する。
- 各 feature の主要シナリオに正常系・異常系・境界が含まれる。
- feature がステップ定義で実行でき、未定義ステップが無い（`bdd/run.py` が緑）。

---

## 03. 工数算出

**入力**
- 02 の feature 群、01 の要件、残っているリスク・未解決事項

**やること**
1. 作業を **タスク種別**（feature / requirement / test / design / infra …）へ分解する。
2. 各タスクへ **特性タグ**（crud, api-integration, ui, batch, auth …）と
   **規模(S/M/L)** を付ける。
3. `estimation/estimate.py` で過去実績（`task-log.jsonl`）から、
   **待ち時間** と **実作業時間** を分離して見積もる。
4. 残リスク・未解決事項は**バッファ**（コンティンジェンシー）として上乗せする。

**出力**
- `03-estimation/estimate.md`（タスク別・合計、待ち/作業内訳、前提とバッファ）

**DoD**
- すべてのタスクに実績ベースの見積り、または「実績なし＝要注意」フラグが付く。
- リスク由来のバッファが明示されている。

詳細は [`estimation.md`](estimation.md)。

---

## 04. 実装

**入力**
- 02 の feature、03 の見積り

**やること**
1. `src-templates/` から案件特性に合う技術構成（型）を選ぶ。
   なければ最小構成で始め、確立できたら本丸へ還元する。
2. feature 単位で実装 → `tests/steps/` のステップ定義を実装に接続し、
   `bdd/run.py`（または behave/Cucumber.js）で feature を緑にする。
3. 実績（着手/待ち/完了）を随時 `estimation/record.py` で記録する
   → 次案件の見積り精度が上がる。

**DoD**
- すべての feature シナリオが自動テストで緑。
- 非機能の受入基準を満たす（計測結果を添付）。

---

## 05. 納品

**入力**
- 実装物、テスト結果、非機能計測結果

**やること**
1. `04-delivery/delivery-checklist.md` で最終確認。
2. `04-delivery/retrospective.md` でふりかえり（見積り vs 実績の差分分析）。
3. 実績を `task-log.jsonl` に確定記録する。
4. 汎用化できる知見・テンプレ改善・**抽象化したコード**を本丸へ PR する
   （[`fork-and-upstream.md`](fork-and-upstream.md)）。

**DoD**
- 納品チェックリスト全項目クリア。
- 見積り差分の原因が言語化され、task-log に反映済み。
- 本丸への還元 PR（あれば）が作成済み。

### 納品ドキュメントの生成
要件定義書・見積書・見積根拠は `docgen/` で生成する。
```bash
python3 docgen/build.py --project projects/<案件>   # 中間成果物を組み立て
# → _build/ を docx/pptx/xlsx スキルで清書（docgen/README.md 参照）
```
- 要件定義書(.docx) ← `_build/requirements-doc.md`（docxスキル）
- 見積書(.xlsx) ← `_build/estimate.json`（xlsxスキル）
- 見積根拠(.pptx) ← `_build/estimate.json` ＋要件サマリ（pptxスキル）
