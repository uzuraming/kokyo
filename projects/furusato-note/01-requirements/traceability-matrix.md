# トレーサビリティマトリクス / Traceability

| 課題ID | 要求ID | 機能要件ID | 非機能要件ID | feature | テスト/シナリオ | 状態 |
|--------|--------|------------|--------------|---------|------------------|------|
| IS-01 | RQ-01 | FR-01 | NFR-03 | 01-registration.feature | 8 シナリオ（正常・異常・境界・CSRF） | 緑 |
| IS-01 | RQ-02 | FR-02 | | 02-timeline.feature | 4 シナリオ | 緑 |
| IS-01, IS-02 | RQ-03 | FR-03 | | 03-posting.feature | 14 シナリオ | 緑 |
| IS-01 | RQ-04 | FR-04 | NFR-03 | 04-issues.feature | 4 シナリオ | 緑 |
| IS-01 | RQ-05 | FR-05 | | 05-reactions.feature | 3 シナリオ | 緑 |
| IS-02 | RQ-06 | FR-06 | | 06-safety.feature | 4 シナリオ | 緑 |
| IS-01 | RQ-07 | FR-07 | | 07-moving.feature | 4 シナリオ | 緑 |
| IS-02 | RQ-08 | FR-08 | NFR-03 | 08-admin.feature | 6 シナリオ | 緑 |
| IS-01 | RQ-03 | FR-09 | | 09-expiry.feature | 2 シナリオ | 緑 |
| IS-01 | RQ-09 | FR-10 | | 10-screens.feature | 6 シナリオ（配信のみ） | 緑 |
| IS-01 | RQ-13 | FR-11 | NFR-03 | 11-public-board.feature | 14 シナリオ（SSR・noindex・sitemap・構造化データ・戻り先） | 緑 |
| IS-02 | RQ-15 | FR-13 | NFR-03 | 13-release-basics.feature | 10 シナリオ（規約・同意・退会（退会したユーザーとして残る）・削除依頼・管理者の削除・CSRF・連投の境界・ヘッダー） | 緑 |
| IS-01 | RQ-14, RQ-10 | FR-12 | NFR-03 | 12-map-markdown-images.feature | 12 シナリオ（地図・書式・表・色と大きさ・記号のエスケープ・XSS・画像のメタデータ・公開範囲・掃除・枚数の境界） | 緑 |
| IS-01 | RQ-13 | FR-11 | NFR-05 | 14-page-cache.feature | 6 シナリオ（HIT/MISS・スレッド作成/回答/削除での消しこみ・ログイン中は使わない・問い合わせはためない） | 緑 |
| 【要確認】 | RQ-10（タイムライン）〜12 | — | — | — | — | 未着手 |

## 抜け・孤立チェック
- [x] すべての要求に、対応する機能要件 or 非機能要件がある（RQ-10 のタイムライン分と RQ-11〜12 は保留として明示）
- [x] すべての機能要件に、対応する feature がある
- [x] すべての feature シナリオに、対応するテストがある（`tests/steps/steps.py`、計97シナリオ）
- [ ] 由来（課題/要求）のない要件が無い — 課題 IS-xx 自体が【要確認】

## カバレッジサマリ
| 指標 | 値 |
|------|-----|
| 要求 → 要件 カバー率 | 10 / 13（RQ-10〜12 は保留） |
| 要件 → feature カバー率 | 11 / 11 |
| feature → テスト（緑） | 69 / 69 シナリオ |
