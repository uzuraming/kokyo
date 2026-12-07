# bdd — Gherkin をもとにテストを実行する

`02-behavior/*.feature`（日本語Gherkin）を**実行可能なテスト**として走らせる仕組み。
本丸は特定技術を持たないため、ここには **依存ゼロ（Python標準ライブラリのみ）の軽量ランナー**
だけを置く。案件は「feature（振る舞い）＋ステップ定義（実装への橋渡し）」を供給すれば動く。

```
feature (02-behavior/*.feature)  ──┐
                                   ├─►  bdd/run.py  ─►  成功/失敗/未定義ステップ
ステップ定義 (tests/steps/*.py)  ──┘
```

## 使い方

### 同梱デモ
```bash
python3 bdd/run.py --features bdd/features --steps bdd/steps
```

### 案件の feature を実行
```bash
python3 bdd/run.py \
  --features projects/<案件>/02-behavior \
  --steps    projects/<案件>/tests/steps
```

### タグで絞る
```bash
python3 bdd/run.py --features bdd/features --steps bdd/steps --tags "@正常系,~@wip"
```
- `@x` … そのタグを含むシナリオだけ実行
- `~@x` … そのタグを除外

### 未定義ステップの確認だけしたい（仕様の網羅チェック）
```bash
python3 bdd/run.py --features projects/<案件>/02-behavior --steps projects/<案件>/tests/steps --allow-undefined
```
未定義ステップには、貼り付けるだけの `@step(...)` 雛形が提示される。

## ステップ定義の書き方
`gherkin_runner` の `given/when/then/step` デコレータに**正規表現**を渡して登録する。
`"..."` の中身を名前付きグループ `(?P<name>...)` で捕捉すると、関数に同名引数で渡る。

```python
from gherkin_runner import given, when, then

@given(r'ユーザー "(?P<email>[^"]+)" が登録されている')
def _(ctx, email):
    ctx.service = ...        # ctx はシナリオごとに新規。ステップ間の状態共有に使う

@when(r'"(?P<email>[^"]+)" が "(?P<pw>[^"]*)" でログインする')
def _(ctx, email, pw):
    ctx.result = ctx.service.login(email, pw)

@then(r'ログインに成功する')
def _(ctx):
    assert ctx.result == "成功"
```

- 種別(given/when/then)は可読性のためだけで、突き合わせはキーワードを問わず正規表現で行う。
- データテーブルは `ctx.table`（`list[dict]`）、ドキュメント文字列は `ctx.text` で参照。
- 検証は `assert`。失敗すると原因つきでレポートされる。

## この軽量ランナーの位置づけ
- **目的**: どんな案件でもまず Gherkin を実行可能にし、CIで回せるようにする最小の核。
- **成熟したランナーへの移行**: 大規模・並列実行・豊富なレポートが必要になったら、
  `src-templates/bdd-python-behave/` や `src-templates/bdd-node-cucumber/` の型に沿って
  behave / Cucumber.js へ移行する。feature ファイルはそのまま流用できる。
