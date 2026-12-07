"""login.feature のステップ定義（デモ）。

ステップ定義が「Gherkinの1文」と「実装(ここでは擬似ドメイン)」を橋渡しする。
案件では、ここが実際のAPI呼び出しやDBアクセスに置き換わる。
"""
from gherkin_runner import given, when, then


# ---- 擬似ドメイン（案件では本物の実装に差し替える） -----------------------

class UserService:
    LOCK_THRESHOLD = 5

    def __init__(self):
        self.users = {}
        self.failed = {}
        self.locked = set()

    def register(self, email, password):
        self.users[email] = password
        self.failed[email] = 0

    def login(self, email, password):
        if "@" not in email or "." not in email:
            return "入力エラー"
        if email in self.locked:
            return "ロック中"
        if self.users.get(email) == password:
            self.failed[email] = 0
            return "成功"
        self.failed[email] = self.failed.get(email, 0) + 1
        if self.failed[email] >= self.LOCK_THRESHOLD:
            self.locked.add(email)
        return "失敗"


# ---- ステップ定義 ---------------------------------------------------------

@given(r'ユーザー "(?P<email>[^"]+)" がパスワード "(?P<password>[^"]+)" で登録されている')
def register_user(ctx, email, password):
    ctx.service = UserService()
    ctx.service.register(email, password)


@when(r'"(?P<email>[^"]+)" が "(?P<pw>[^"]*)" でログインする')
def login(ctx, email, pw):
    ctx.result = ctx.service.login(email, pw)


@when(r'"(?P<email>[^"]+)" が "(?P<pw>[^"]*)" で (?P<n>\d+) 回ログインを試みる')
def login_n_times(ctx, email, pw, n):
    for _ in range(int(n)):
        ctx.result = ctx.service.login(email, pw)


@then(r'ログインに成功する')
def assert_success(ctx):
    assert ctx.result == "成功", f"期待:成功 実際:{ctx.result}"


@then(r'ログインに失敗する')
def assert_failure(ctx):
    assert ctx.result == "失敗", f"期待:失敗 実際:{ctx.result}"


@then(r'アカウントはロックされる')
def assert_locked(ctx):
    assert "yamada@example.com" in ctx.service.locked, "ロックされていない"


@then(r'結果は "(?P<expected>[^"]+)" になる')
def assert_result(ctx, expected):
    # 例テーブルの表記ゆれを吸収（成功/失敗はドメイン戻り値に合わせる）
    mapping = {"成功": "成功", "失敗": "失敗", "入力エラー": "入力エラー"}
    assert ctx.result == mapping.get(expected, expected), \
        f"期待:{expected} 実際:{ctx.result}"
