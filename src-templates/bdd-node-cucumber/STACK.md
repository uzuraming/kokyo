# 技術構成の型: BDD (Node.js / Cucumber.js)

JavaScript/TypeScript 主体の案件で Gherkin を実行する型。
feature ファイル(`02-behavior/*.feature`)はそのまま流用できる。

## 適用する案件特性
- 特性タグ: `gherkin, e2e, node, typescript`
- SPA/Node バックエンド案件。ブラウザE2E(Playwright)と組み合わせやすい。

## 非適用条件
- Python主体（→ `bdd-python-behave`）。

## 構成の型
| 項目 | 選定 | 備考 |
|------|------|------|
| ランナー | @cucumber/cucumber | 日本語キーワード対応 |
| ステップ配置 | `features/step_definitions/` | |
| ブラウザ駆動 | Playwright | UIシナリオの実行 |
| レポート | cucumber-html-reporter | CI連携 |

## セットアップ
```bash
npm i -D @cucumber/cucumber
# cucumber.js（設定）で features と step_definitions のパスを指定
npx cucumber-js
```

## 日本語Gherkin
Cucumber.js は `# language: ja` を解釈し、`前提/もし/ならば/かつ` を
`Given/When/Then` にマップする。ステップ定義側は英語DSLで書く:

```js
const { Given, When, Then } = require('@cucumber/cucumber');
Given(/^ユーザー "([^"]+)" が登録されている$/, function (email) { /* ... */ });
```

## feature との対応
`02-behavior/*.feature` を `features/` に置けば、タグ・シナリオアウトライン・
データテーブルをそのまま実行できる。
