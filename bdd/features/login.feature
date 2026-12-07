# language: ja
@authentication
機能: ログイン
  同梱デモ。bdd/steps/login_steps.py のステップ定義で実行される、
  「Gherkin をもとにテストが走る」ことを示す動く例。

  背景:
    前提 ユーザー "yamada@example.com" がパスワード "correct-pw" で登録されている

  @正常系
  シナリオ: 正しい資格情報でログインに成功する
    もし "yamada@example.com" が "correct-pw" でログインする
    ならば ログインに成功する

  @異常系
  シナリオ: 誤ったパスワードではログインに失敗する
    もし "yamada@example.com" が "wrong-pw" でログインする
    ならば ログインに失敗する

  @異常系 @境界
  シナリオ: 5回連続で失敗するとロックされる
    もし "yamada@example.com" が "wrong-pw" で 5 回ログインを試みる
    ならば アカウントはロックされる

  @データ駆動
  シナリオアウトライン: 入力値の検証
    もし "<email>" が "<pw>" でログインする
    ならば 結果は "<result>" になる

    例:
      | email              | pw         | result     |
      | yamada@example.com | correct-pw | 成功       |
      | yamada@example.com | wrong-pw   | 失敗       |
      | bad-format         | correct-pw | 入力エラー |
