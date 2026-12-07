"""ふるさとノートの 02-behavior/*.feature を実行するステップ定義。

ローカルの `wrangler dev`（D1 はテスト専用の一時領域）に HTTP で投げて振る舞いを確かめる。
「7日後」「管理者」などの前提は、ローカル D1 の SQLite を直接書き換えて作る。
シナリオごとに DB を空にするので、シナリオどうしは独立している。

  cd projects/furusato-note/src && npm ci     # 初回のみ
  python3 bdd/run.py --features projects/furusato-note/02-behavior --steps projects/furusato-note/tests/steps
"""
import datetime
import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from gherkin_runner import given, when, then, step  # noqa: F401

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _furusato_server import get_server  # noqa: E402

DAY = 24 * 60 * 60

CITIES = {"札幌市": "01100", "福岡市": "40130", "横浜市": "14100"}
PREFS = {
    "北海道": "01", "青森県": "02", "岩手県": "03", "宮城県": "04", "秋田県": "05", "山形県": "06", "福島県": "07",
    "茨城県": "08", "栃木県": "09", "群馬県": "10", "埼玉県": "11", "千葉県": "12", "東京都": "13", "神奈川県": "14",
    "新潟県": "15", "富山県": "16", "石川県": "17", "福井県": "18", "山梨県": "19", "長野県": "20", "岐阜県": "21",
    "静岡県": "22", "愛知県": "23", "三重県": "24", "滋賀県": "25", "京都府": "26", "大阪府": "27", "兵庫県": "28",
    "奈良県": "29", "和歌山県": "30", "鳥取県": "31", "島根県": "32", "岡山県": "33", "広島県": "34", "山口県": "35",
    "徳島県": "36", "香川県": "37", "愛媛県": "38", "高知県": "39", "福岡県": "40", "佐賀県": "41", "長崎県": "42",
    "熊本県": "43", "大分県": "44", "宮崎県": "45", "鹿児島県": "46", "沖縄県": "47",
}
KINDS = {"移住組": "migrant", "学生": "student"}
CATEGORIES = {"雪・寒さ": "snow", "病院": "hospital", "手続き": "procedure", "お金": "money", "子育て": "childcare", "暮らし": "life"}
REACTIONS = {"わかる": "wakaru", "おつかれ": "otsukare"}
AUDIENCES = {"同じ街": "city", "同郷": "hometown"}

Q = r'"(?P<%s>[^"]*)"'  # "..." を名前付きで捕まえる


def q(name):
    return Q % name


# ---- HTTP クライアント（ユーザーごとに Cookie を持つ） ------------------------------

class Response:
    def __init__(self, status, body, content_type):
        self.status = status
        self.raw = body
        self.content_type = content_type or ""
        try:
            self.data = json.loads(body) if "json" in self.content_type else None
        except ValueError:
            self.data = None

    @property
    def error(self):
        return (self.data or {}).get("error")

    def __repr__(self):
        return f"<{self.status} {self.data if self.data is not None else self.raw[:200]!r}>"


class Client:
    def __init__(self, server):
        self.server = server
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.id = None

    def request(self, method, path, body=None, origin=None):
        headers = {}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if method not in ("GET", "HEAD"):
            headers["Origin"] = origin or self.server.base_url
        req = urllib.request.Request(self.server.base_url + path, data=data, method=method, headers=headers)
        try:
            with self.opener.open(req, timeout=30) as r:
                return Response(r.status, r.read().decode("utf-8", "replace"), r.headers.get("Content-Type"))
        except urllib.error.HTTPError as e:
            return Response(e.code, e.read().decode("utf-8", "replace"), e.headers.get("Content-Type"))

    def get(self, path):
        return self.request("GET", path)

    def dev_login(self, name):
        return self.get("/auth/dev-login?" + urllib.parse.urlencode({"as": name}))


# ---- シナリオの状態 ------------------------------------------------------------

def srv(ctx):
    """最初に呼ばれたときに DB を空にする（シナリオごとに独立させる）"""
    if not getattr(ctx, "_ready", False):
        s = get_server()
        s.reset()
        ctx._ready = True
        ctx.users = {}
        ctx.posts = {}      # 本文 → 投稿ID
        ctx.authors = {}    # 本文 → 投稿者名
        ctx.replies = {}    # 本文 → (返信ID, 投稿ID)
        ctx.res = None
    return get_server()


def user(ctx, name):
    srv(ctx)
    assert name in ctx.users, f"ユーザー {name} が登録されていません"
    return ctx.users[name]


def db_exec(ctx, sql, *args):
    with srv(ctx).db() as conn:
        return conn.execute(sql, args).fetchall()


def expect_ok(res):
    assert 200 <= res.status < 300, f"成功するはずが {res}"
    return res


def today_jst(offset_days=0):
    t = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
    return (t + datetime.timedelta(days=offset_days)).strftime("%Y-%m-%d")


def register(ctx, name, city_code, pref_code, kind, is_adult=True):
    c = Client(srv(ctx))
    c.dev_login(name)
    res = c.request("POST", "/api/register", {
        "nickname": name, "hometown_pref": pref_code, "city_code": city_code,
        "kind": kind, "is_adult": is_adult,
    })
    if res.status == 201:
        c.id = res.data["id"]
        ctx.users[name] = c
    ctx.res = res
    return res


def post(ctx, name, body, type_="note", audience="city", **extra):
    payload = {"type": type_, "audience": audience, "body": body, **extra}
    res = user(ctx, name).request("POST", "/api/posts", payload)
    if res.status == 201:
        ctx.posts[body] = res.data["id"]
        ctx.authors[body] = name
    ctx.res = res
    return res


def post_id(ctx, body):
    assert body in ctx.posts, f"投稿「{body}」がありません"
    return ctx.posts[body]


def timeline(ctx, name, scope, **params):
    items = []
    cursor = None
    while True:
        qs = {"scope": scope, **params}
        if cursor:
            qs["cursor"] = cursor
        res = expect_ok(user(ctx, name).get("/api/feed?" + urllib.parse.urlencode(qs)))
        items += res.data["items"]
        cursor = res.data["next_cursor"]
        if not cursor:
            return items


def issues(ctx, name, **params):
    res = expect_ok(user(ctx, name).get("/api/issues?" + urllib.parse.urlencode(params)))
    return res.data["items"]


def detail(ctx, name, body):
    return user(ctx, name).get(f"/api/posts/{post_id(ctx, body)}")


def bodies(items):
    return [i["body"] for i in items]


# ---- 登録・ログイン ------------------------------------------------------------

@given(rf'{q("name")} が {q("city")} に住む {q("pref")} 出身の(?P<kind>移住組|学生)として登録している')
def _(ctx, name, city, pref, kind):
    expect_ok(register(ctx, name, CITIES[city], PREFS[pref], KINDS[kind]))


@then(rf'{q("name")} のプロフィールは {q("city")} に住む {q("pref")} 出身の(?P<kind>移住組|学生)である')
def _(ctx, name, city, pref, kind):
    me = expect_ok(user(ctx, name).get("/api/me")).data["user"]
    assert me["nickname"] == name
    assert me["city_code"] == CITIES[city]
    assert me["hometown_pref"] == PREFS[pref]
    assert me["kind"] == KINDS[kind]


@then(rf'{q("name")} が外部リンクを貼れるのは登録から (?P<days>\d+) 日後である')
def _(ctx, name, days):
    me = expect_ok(user(ctx, name).get("/api/me")).data["user"]
    created = db_exec(ctx, "SELECT created_at FROM users WHERE id = ?", me["id"])[0][0]
    assert me["links_allowed_at"] == created + int(days) * DAY, me


@when(rf'{q("name")} が 18歳以上の確認なしで {q("city")} に住む {q("pref")} 出身の(?P<kind>移住組|学生)として登録しようとする')
def _(ctx, name, city, pref, kind):
    register(ctx, name, CITIES[city], PREFS[pref], KINDS[kind], is_adult=False)


@when(rf'{q("name")} が 市のコード {q("code")} で登録しようとする')
def _(ctx, name, code):
    register(ctx, name, code, "39", "migrant")


@when(r'ログインしていない人が 同じ街のタイムラインを開く')
def _(ctx):
    ctx.res = Client(srv(ctx)).get("/api/feed?scope=city")


@when(rf'{q("name")} のブラウザで よそのサイトから 同じ街向けにひとこと {q("body")} を投稿させられる')
def _(ctx, name, body):
    ctx.res = user(ctx, name).request(
        "POST", "/api/posts", {"type": "note", "audience": "city", "body": body},
        origin="https://evil.example",
    )


@then(r'(?:登録|投稿)の結果は "(?P<r>成功|失敗)" である')
def _(ctx, r):
    if r == "成功":
        expect_ok(ctx.res)
    else:
        assert ctx.res.status == 400, f"入力エラー(400)のはずが {ctx.res}"


@then(rf'{q("msg")} と断られる')
def _(ctx, msg):
    assert ctx.res.status >= 400, f"断られるはずが {ctx.res}"
    assert ctx.res.error == msg, f"「{msg}」のはずが {ctx.res}"


@then(r'(?P<status>\d{3}) で断られる')
def _(ctx, status):
    assert ctx.res.status == int(status), f"{status} のはずが {ctx.res}"
    assert ctx.res.data is not None and "error" in ctx.res.data, f"JSON のエラーが返るはず: {ctx.res}"


@then(r'(?:投稿|変更)は受け付けられる')
def _(ctx):
    expect_ok(ctx.res)


# ---- 投稿 ------------------------------------------------------------------

@when(rf'{q("name")} が (?P<aud>同じ街|同郷)向けにひとこと {q("body")} を(?P<mode>投稿する|投稿している)')
def _(ctx, name, aud, body, mode):
    res = post(ctx, name, body, audience=AUDIENCES[aud])
    if mode == "投稿している":
        expect_ok(res)


@when(rf'{q("name")} が 同じ街向けに (?P<n>\d+) 文字のひとことを投稿する')
def _(ctx, name, n):
    post(ctx, name, "あ" * int(n))


@when(rf'{q("name")} が {q("body")} を削除する')
def _(ctx, name, body):
    ctx.res = expect_ok(user(ctx, name).request("DELETE", f"/api/posts/{post_id(ctx, body)}"))


@given(rf'{q("name")} は登録から (?P<days>\d+) 日たっている')
def _(ctx, name, days):
    # ちょうど N 日 + 1分前に登録したことにする
    db_exec(ctx, "UPDATE users SET created_at = ? WHERE id = ?",
            int(time.time()) - int(days) * DAY - 60, user(ctx, name).id)


@given(rf'{q("name")} が直近1時間に (?P<n>\d+) 件投稿している')
def _(ctx, name, n):
    for i in range(int(n)):
        expect_ok(post(ctx, name, f"連投 {i + 1}"))


@when(rf'{q("name")} が 期限 (?P<days>-?\d+) 日後のお得情報 {q("body")} を(?P<mode>投稿する|投稿している)')
def _(ctx, name, days, body, mode):
    res = post(ctx, name, body, type_="deal", expires_on=today_jst(int(days)))
    if mode == "投稿している":
        expect_ok(res)


@when(rf'{q("name")} が 期限なしのお得情報 {q("body")} を投稿する')
def _(ctx, name, body):
    post(ctx, name, body, type_="deal")


@when(rf'{q("name")} が カテゴリなしの困りごと {q("body")} を投稿する')
def _(ctx, name, body):
    post(ctx, name, body, type_="issue")


@when(rf'{q("name")} が {q("cat")} の困りごと {q("body")} を(?P<mode>投稿する|投稿している)')
def _(ctx, name, cat, body, mode):
    res = post(ctx, name, body, type_="issue", category=CATEGORIES[cat])
    if mode == "投稿している":
        expect_ok(res)


# ---- タイムライン ------------------------------------------------------------

@then(rf'{q("name")} の(?P<scope>同じ街|同郷)タイムラインに {q("body")} が(?P<shown>表示される|表示されない)')
def _(ctx, name, scope, body, shown):
    found = body in bodies(timeline(ctx, name, AUDIENCES[scope]))
    assert found == (shown == "表示される"), f"「{body}」が{shown}はず"


@then(rf'{q("name")} は {q("body")} を開けない')
def _(ctx, name, body):
    res = detail(ctx, name, body)
    assert res.status == 404, f"404 のはずが {res}"


@then(rf'{q("name")} の同じ街タイムラインを (?P<kind>移住組|学生) で絞り込むと {q("body")} だけが表示される')
def _(ctx, name, kind, body):
    assert bodies(timeline(ctx, name, "city", kind=KINDS[kind])) == [body]


@given(rf'{q("city")} の同じ街向けに (?P<n>\d+) 件の投稿がある')
def _(ctx, city, n):
    # 投稿数の上限（1時間10件）にかからないよう、DB に直接入れる
    uid = str(uuid.uuid4())
    t = int(time.time()) - 10_000
    db_exec(ctx, "INSERT INTO users (id, nickname, hometown_pref, city_code, kind, is_adult, created_at)"
                 " VALUES (?, 'まとめ', '01', ?, 'migrant', 1, ?)", uid, CITIES[city], t)
    with srv(ctx).db() as conn:
        for i in range(int(n)):
            conn.execute(
                "INSERT INTO posts (id, user_id, type, audience, city_code, hometown_pref, author_kind, body, created_at)"
                " VALUES (?, ?, 'note', 'city', ?, '01', 'migrant', ?, ?)",
                (str(uuid.uuid4()), uid, CITIES[city], f"まとめ投稿 {i + 1}", t + i),
            )


@then(rf'{q("name")} の同じ街タイムラインの1ページ目は (?P<n>\d+) 件で、続きがある')
def _(ctx, name, n):
    res = expect_ok(user(ctx, name).get("/api/feed?scope=city"))
    assert len(res.data["items"]) == int(n), len(res.data["items"])
    assert res.data["next_cursor"], "続きがあるはず"
    ctx.paging = (name, res.data["next_cursor"])


@then(r'続きを読むと (?P<n>\d+) 件表示され、それ以上はない')
def _(ctx, n):
    name, cursor = ctx.paging
    res = expect_ok(user(ctx, name).get("/api/feed?" + urllib.parse.urlencode({"scope": "city", "cursor": cursor})))
    assert len(res.data["items"]) == int(n), len(res.data["items"])
    assert res.data["next_cursor"] is None


# ---- 困りごと・返信 ------------------------------------------------------------

@when(rf'{q("name")} が {q("post")} に(?:回答|返信) {q("body")} を(?P<mode>する|している)')
def _(ctx, name, post, body, mode):
    pid = post_id(ctx, post)
    res = user(ctx, name).request("POST", f"/api/posts/{pid}/replies", {"body": body})
    ctx.res = res
    expect_ok(res)
    ctx.replies[body] = (res.data["id"], pid)


@when(rf'{q("name")} が 回答 {q("reply")} を解決につながった回答に選ぶ')
def _(ctx, name, reply):
    rid, pid = ctx.replies[reply]
    ctx.res = user(ctx, name).request("POST", f"/api/posts/{pid}/solve", {"reply_id": rid})


@when(rf'{q("name")} が 回答 {q("reply")} を削除する')
def _(ctx, name, reply):
    rid, _pid = ctx.replies[reply]
    ctx.res = expect_ok(user(ctx, name).request("DELETE", f"/api/replies/{rid}"))


@then(rf'{q("name")} の困りごと一覧（(?P<status>受付中|解決)）に {q("body")} が(?P<shown>表示される|表示されない)')
def _(ctx, name, status, body, shown):
    items = issues(ctx, name, status={"受付中": "open", "解決": "solved"}[status])
    assert (body in bodies(items)) == (shown == "表示される"), f"「{body}」が{shown}はず"


@then(rf'{q("post")} を開くと 回答 {q("reply")} が先頭に解決として表示される')
def _(ctx, post, reply):
    data = expect_ok(detail(ctx, ctx.authors[post], post)).data
    assert data["post"]["solved"] is True
    first = data["replies"][0]
    assert first["body"] == reply and first["is_solution"] is True, data["replies"]


@when(rf'{q("name")} の困りごと一覧を {q("cat")} で絞り込む')
def _(ctx, name, cat):
    ctx.list = issues(ctx, name, category=CATEGORIES[cat])


@then(rf'一覧に {q("body")} (?:は|が)(?P<shown>表示される|表示されない)')
def _(ctx, body, shown):
    assert (body in bodies(ctx.list)) == (shown == "表示される")


@then(rf'{q("post")} の回答数は (?P<n>\d+) 件である')
def _(ctx, post, n):
    data = expect_ok(detail(ctx, ctx.authors[post], post)).data
    assert data["post"]["reply_count"] == int(n), data["post"]
    assert len(data["replies"]) == int(n)


# ---- 反応 ------------------------------------------------------------------

@when(rf'{q("name")} が {q("post")} に "(?P<r>わかる|おつかれ)" をつける')
def _(ctx, name, post, r):
    ctx.res = expect_ok(user(ctx, name).request("PUT", f"/api/posts/{post_id(ctx, post)}/reactions/{REACTIONS[r]}"))


@when(rf'{q("name")} が {q("post")} の "(?P<r>わかる|おつかれ)" を外す')
def _(ctx, name, post, r):
    ctx.res = expect_ok(user(ctx, name).request("DELETE", f"/api/posts/{post_id(ctx, post)}/reactions/{REACTIONS[r]}"))


@then(rf'{q("name")} から見て {q("post")} には "(?P<r>わかる|おつかれ)" を(?P<on>つけている|つけていない)')
def _(ctx, name, post, r, on):
    data = expect_ok(detail(ctx, name, post)).data
    assert data["post"]["reacted"][REACTIONS[r]] is (on == "つけている"), data["post"]["reacted"]
    count = db_exec(ctx, "SELECT COUNT(*) FROM reactions WHERE post_id = ? AND kind = ?", post_id(ctx, post), REACTIONS[r])[0][0]
    assert count == (1 if on == "つけている" else 0), count


@then(rf'{q("name")} が受け取る {q("post")} の情報に反応の件数は含まれない')
def _(ctx, name, post):
    data = expect_ok(detail(ctx, name, post)).data["post"]
    for key in data:
        assert not ("count" in key and key != "reply_count"), f"件数らしき項目がある: {key}"
    assert all(isinstance(v, bool) for v in data["reacted"].values()), data["reacted"]


# ---- ブロック・通報 ------------------------------------------------------------

@when(rf'{q("name")} が {q("target")} をブロックする')
def _(ctx, name, target):
    ctx.res = user(ctx, name).request("POST", "/api/blocks", {"user_id": user(ctx, target).id})


@when(rf'{q("name")} が {q("target")} のブロックを解除する')
def _(ctx, name, target):
    ctx.res = expect_ok(user(ctx, name).request("DELETE", f"/api/blocks/{user(ctx, target).id}"))


@then(rf'{q("name")} が {q("post")} を開くと 返信 {q("reply")} は表示されない')
def _(ctx, name, post, reply):
    data = expect_ok(detail(ctx, name, post)).data
    assert reply not in bodies(data["replies"])


@then(rf'{q("name")} のブロック一覧に {q("target")} がいる')
def _(ctx, name, target):
    items = expect_ok(user(ctx, name).get("/api/blocks")).data["items"]
    assert [i["nickname"] for i in items] == [target], items


def report_target(ctx, target):
    if target in ctx.users:
        return "user", ctx.users[target].id
    if target in ctx.posts:
        return "post", ctx.posts[target]
    if target in ctx.replies:
        return "reply", ctx.replies[target][0]
    raise AssertionError(f"通報の対象「{target}」がありません")


@when(rf'{q("name")} が {q("target")} を "(?P<reason>[a-z_]+)" で通報(?P<mode>する|している)')
def _(ctx, name, target, reason, mode):
    ttype, tid = report_target(ctx, target)
    ctx.res = user(ctx, name).request("POST", "/api/reports", {"target_type": ttype, "target_id": tid, "reason": reason})
    expect_ok(ctx.res)


@then(rf'{q("target")} への未処理の通報は (?P<n>\d+) 件である')
def _(ctx, target, n):
    ttype, tid = report_target(ctx, target)
    count = db_exec(ctx, "SELECT COUNT(*) FROM reports WHERE target_type = ? AND target_id = ? AND status = 'open'", ttype, tid)[0][0]
    assert count == int(n), count


# ---- 引っ越し ----------------------------------------------------------------

@when(rf'{q("name")} が {q("city")} に引っ越す')
def _(ctx, name, city):
    ctx.res = user(ctx, name).request("PUT", "/api/me/city", {"city_code": CITIES[city]})


@given(rf'{q("name")} が前回の引っ越しから (?P<days>\d+) 日たっている')
def _(ctx, name, days):
    expect_ok(ctx.res)  # 直前の引っ越しが成功していること
    db_exec(ctx, "UPDATE users SET city_changed_at = ? WHERE id = ?",
            int(time.time()) - int(days) * DAY - 1, user(ctx, name).id)


# ---- 通報の管理 --------------------------------------------------------------

@given(rf'{q("name")} は管理者である')
def _(ctx, name):
    db_exec(ctx, "UPDATE users SET role = 'admin' WHERE id = ?", user(ctx, name).id)


@when(rf'{q("name")} が 通報一覧を開く')
def _(ctx, name):
    ctx.res = user(ctx, name).get("/api/admin/reports?status=open")


@then(rf'未処理の通報が (?P<n>\d+) 件あり、対象は {q("body")} で、同じ対象への通報は (?P<m>\d+) 件と表示される')
def _(ctx, n, body, m):
    items = expect_ok(ctx.res).data["items"]
    assert len(items) == int(n), items
    for i in items:
        assert i["target"]["body"] == body, i
        assert i["same_target_open"] == int(m), i


ADMIN_ACTIONS = {
    "削除": {"action": "resolve", "remove_content": True},
    "削除して利用停止": {"action": "resolve", "remove_content": True, "suspend_user": True},
    "利用停止": {"action": "resolve", "suspend_user": True},
    "却下": {"action": "dismiss"},
}


@when(rf'{q("name")} が {q("target")} への通報を (?P<action>削除して利用停止|削除|利用停止|却下) で処理する')
def _(ctx, name, target, action):
    ttype, tid = report_target(ctx, target)
    rows = db_exec(ctx, "SELECT id FROM reports WHERE target_type = ? AND target_id = ? AND status = 'open' ORDER BY created_at", ttype, tid)
    assert rows, "未処理の通報がありません"
    ctx.res = user(ctx, name).request("POST", f"/api/admin/reports/{rows[0][0]}", ADMIN_ACTIONS[action])


@then(rf'{q("name")} はログインしていない扱いになる')
def _(ctx, name):
    assert expect_ok(user(ctx, name).get("/api/me")).data["user"] is None
    assert user(ctx, name).get("/api/feed?scope=city").status == 401


@then(rf'{q("name")} が再びログインしようとしても入れない')
def _(ctx, name):
    c = Client(srv(ctx))
    c.dev_login(name)
    assert expect_ok(c.get("/api/me")).data["user"] is None


# ---- 期限切れ・毎日の掃除 ----------------------------------------------------------

@when(rf'{q("post")} の期限が過ぎる')
def _(ctx, post):
    db_exec(ctx, "UPDATE posts SET expires_at = ? WHERE id = ?", int(time.time()) - 1, post_id(ctx, post))


@when(r'毎日の掃除が走る')
def _(ctx):
    res = Client(srv(ctx)).get("/cdn-cgi/handler/scheduled?" + urllib.parse.urlencode({"cron": "0 19 * * *"}))
    assert res.status == 200, res


@then(rf'{q("post")} は削除済みになっている')
def _(ctx, post):
    row = db_exec(ctx, "SELECT deleted_at FROM posts WHERE id = ?", post_id(ctx, post))[0]
    assert row[0] is not None


# ---- 画面の配信 --------------------------------------------------------------

@when(rf'ブラウザで {q("path")} を開く')
def _(ctx, path):
    ctx.res = Client(srv(ctx)).get(path)


@then(r'画面が表示される')
def _(ctx):
    assert ctx.res.status == 200, ctx.res
    assert "text/html" in ctx.res.content_type, ctx.res.content_type
    assert '<div id="app">' in ctx.res.raw and "/app.js" in ctx.res.raw
