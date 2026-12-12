"""ふるさとノートの 02-behavior/*.feature を実行するステップ定義。

ローカルの `wrangler dev`（D1 はテスト専用の一時領域）に HTTP で投げて振る舞いを確かめる。
「7日後」「管理者」などの前提は、ローカル D1 の SQLite を直接書き換えて作る。
シナリオごとに DB を空にするので、シナリオどうしは独立している。

  cd projects/furusato-note/src && npm ci     # 初回のみ
  python3 bdd/run.py --features projects/furusato-note/02-behavior --steps projects/furusato-note/tests/steps
"""
import datetime
import html as html_lib
import http.cookiejar
import json
import re
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import struct
import zlib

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

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """リダイレクト先を確かめるため、追いかけずに 3xx をそのまま返す"""
    def redirect_request(self, *args, **kwargs):
        return None


class Response:
    def __init__(self, status, body, content_type, headers=None):
        self.status = status
        self.headers = headers
        self.bytes = body
        body = body.decode("utf-8", "replace")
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
        self.no_redirect = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar), _NoRedirect)
        self.id = None

    def request(self, method, path, body=None, origin=None, follow=True, raw=None, content_type=None, form=None):
        headers = {}
        data = None
        if form is not None:
            data = urllib.parse.urlencode(form).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        elif raw is not None:
            data = raw
            headers["Content-Type"] = content_type
        elif body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if method not in ("GET", "HEAD"):
            headers["Origin"] = origin or self.server.base_url
        req = urllib.request.Request(self.server.base_url + path, data=data, method=method, headers=headers)
        opener = self.opener if follow else self.no_redirect
        try:
            with opener.open(req, timeout=30) as r:
                return Response(r.status, r.read(), r.headers.get("Content-Type"), r.headers)
        except urllib.error.HTTPError as e:
            return Response(e.code, e.read(), e.headers.get("Content-Type"), e.headers)

    def get(self, path):
        return self.request("GET", path)

    def dev_login(self, name, next_path=None):
        qs = {"as": name}
        if next_path:
            qs["next"] = next_path
        return self.get("/auth/dev-login?" + urllib.parse.urlencode(qs))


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
        ctx.threads = {}    # 掲示板のタイトル → スレッドID
        ctx.board_replies = {}  # 掲示板の返信本文 → (返信ID, スレッドID)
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


def register(ctx, name, city_code, pref_code, kind, is_adult=True, next_path=None, agree_terms=True):
    c = Client(srv(ctx))
    c.dev_login(name, next_path)
    res = c.request("POST", "/api/register", {
        "nickname": name, "hometown_pref": pref_code, "city_code": city_code,
        "kind": kind, "is_adult": is_adult, "agree_terms": agree_terms,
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


@then(r'アプリが表示される')
def _(ctx):
    assert ctx.res.status == 200, ctx.res
    assert "text/html" in ctx.res.content_type, ctx.res.content_type
    assert '<div id="app">' in ctx.res.raw and "/app.js" in ctx.res.raw


@then(r'検索エンジンには載らない')
def _(ctx):
    assert is_noindex(ctx.res.raw), "noindex のはず"


# ---- 公開掲示板（SSR） ----------------------------------------------------------

REGION_SLUGS = {"北海道": "hokkaido", "東北": "tohoku", "関東": "kanto", "中部": "chubu",
                "近畿": "kinki", "中国": "chugoku", "四国": "shikoku", "九州・沖縄": "kyushu"}
_PREF_SLUGS = (
    "hokkaido aomori iwate miyagi akita yamagata fukushima ibaraki tochigi gunma saitama chiba tokyo kanagawa "
    "niigata toyama ishikawa fukui yamanashi nagano gifu shizuoka aichi mie shiga kyoto osaka hyogo nara wakayama "
    "tottori shimane okayama hiroshima yamaguchi tokushima kagawa ehime kochi fukuoka saga nagasaki kumamoto oita "
    "miyazaki kagoshima okinawa"
).split()
PREF_SLUGS = {name: _PREF_SLUGS[int(code) - 1] for name, code in PREFS.items()}


def origin_slug(target):
    """「四国全体」→ shikoku、「高知県」→ kochi"""
    if target.endswith("全体"):
        return REGION_SLUGS[target[:-2]]
    return PREF_SLUGS[target]


def is_noindex(html):
    return bool(re.search(r'<meta name="robots" content="[^"]*noindex', html))


def page_text(ctx):
    return html_lib.unescape(ctx.res.raw)


def json_ld(ctx):
    blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', ctx.res.raw, re.S)
    return [json.loads(b) for b in blocks]


def thread_id(ctx, title):
    assert title in ctx.threads, f"スレッド「{title}」がありません"
    return ctx.threads[title]


def new_thread(ctx, client, region, pref, target, kind, title):
    # 掲示板は「地域 × 住んでいる都道府県」。region は読みやすさのための表記で、送るのは target の出身地
    assert target == f"{region}全体" or PREF_SLUGS[target], target
    res = client.request("POST", "/api/board/threads", {
        "origin": origin_slug(target), "to": PREF_SLUGS[pref],
        "kind": {"質問": "question", "話題": "talk"}[kind], "title": title, "body": f"{title} の本文",
    })
    if res.status == 201:
        ctx.threads[title] = res.data["id"]
    ctx.res = res
    return res


@when(rf'だれかが 出身地 {q("frm")} と 住んでいるところ {q("to")} で検索する')
def _(ctx, frm, to):
    ctx.res = Client(srv(ctx)).request("GET", "/search?" + urllib.parse.urlencode({"from": frm, "to": to}), follow=False)


@then(rf'{q("path")} に移動する')
def _(ctx, path):
    assert ctx.res.status == 302, ctx.res
    loc = urllib.parse.urlparse(ctx.res.headers["Location"]).path
    assert loc == path, loc


@when(rf'だれかが {q("path")} を開く')
def _(ctx, path):
    ctx.res = Client(srv(ctx)).get(path)


@when(rf'だれかが 質問 {q("title")} を開く')
def _(ctx, title):
    ctx.res = Client(srv(ctx)).get(f"/t/{thread_id(ctx, title)}")


@then(r'ページは (?P<status>\d{3}) である')
def _(ctx, status):
    assert ctx.res.status == int(status), ctx.res


@when(rf'{q("name")} が {q("region")} 出身・{q("pref")} 在住の掲示板に {q("target")} 向けの(?P<kind>質問|話題) {q("title")} を(?P<mode>立てる|立てている)')
def _(ctx, name, region, pref, target, kind, title, mode):
    res = new_thread(ctx, user(ctx, name), region, pref, target, kind, title)
    if mode == "立てている":
        expect_ok(res)


@when(rf'ログインしていない人が {q("region")} 出身・{q("pref")} 在住の掲示板に質問 {q("title")} を立てようとする')
def _(ctx, region, pref, title):
    new_thread(ctx, Client(srv(ctx)), region, pref, f"{region}全体", "質問", title)


@when(rf'{q("name")} が {q("region")} 出身・{q("pref")} 在住の掲示板に {q("target")} 向けの話題を (?P<n>\d+) 件続けて立てる')
def _(ctx, name, region, pref, target, n):
    ctx.results = [new_thread(ctx, user(ctx, name), region, pref, target, "話題", f"初期データ {i + 1}") for i in range(int(n))]


@then(r'(?P<n>\d+) 件とも受け付けられる')
def _(ctx, n):
    assert len(ctx.results) == int(n)
    for r in ctx.results:
        expect_ok(r)


@then(rf'ページのタイトルに {q("text")} が含まれる')
def _(ctx, text):
    assert ctx.res.status == 200, ctx.res
    m = re.search(r"<title>(.*?)</title>", ctx.res.raw, re.S)
    assert m and text in html_lib.unescape(m.group(1)), m and m.group(1)


@then(rf'ページに {q("text")} (?:が|は)(?P<shown>表示される|表示されない)')
def _(ctx, text, shown):
    assert ctx.res.status == 200, ctx.res
    assert (text in page_text(ctx)) == (shown == "表示される"), f"「{text}」が{shown}はず"


@then(r'ページは検索エンジンに(?P<ok>載る|載らない)')
def _(ctx, ok):
    assert ctx.res.status == 200, ctx.res
    assert is_noindex(ctx.res.raw) == (ok == "載らない"), f"検索エンジンに{ok}はず"


@then(rf'ページの構造化データは {q("type")} である')
def _(ctx, type):
    types = [d.get("@type") for d in json_ld(ctx)]
    assert type in types, types


@then(rf'ページの構造化データの採用された回答は {q("text")} である')
def _(ctx, text):
    qa = next(d for d in json_ld(ctx) if d.get("@type") == "QAPage")
    accepted = qa["mainEntity"].get("acceptedAnswer")
    assert accepted and accepted["text"] == text, qa


@then(rf'サイトマップに {q("path")} (?:が|は)(?P<inc>含まれる|含まれない)')
def _(ctx, path, inc):
    res = Client(srv(ctx)).get("/sitemap.xml")
    assert res.status == 200, res
    locs = [urllib.parse.urlparse(u).path for u in re.findall(r"<loc>(.*?)</loc>", res.raw)]
    assert (path in locs) == (inc == "含まれる"), locs


@when(rf'{q("name")} が 質問 {q("title")} に {q("body")} と回答する')
def _(ctx, name, title, body):
    tid = thread_id(ctx, title)
    res = expect_ok(user(ctx, name).request("POST", f"/api/board/threads/{tid}/replies", {"body": body}))
    ctx.board_replies[body] = (res.data["id"], tid)


@when(rf'{q("name")} が 掲示板の回答 {q("body")} を解決につながった回答に選ぶ')
def _(ctx, name, body):
    rid, tid = ctx.board_replies[body]
    ctx.res = expect_ok(user(ctx, name).request("POST", f"/api/board/threads/{tid}/solve", {"reply_id": rid}))


@when(rf'{q("name")} が 掲示板の {q("title")} を "(?P<reason>[a-z_]+)" で通報している')
def _(ctx, name, title, reason):
    expect_ok(user(ctx, name).request("POST", "/api/reports", {
        "target_type": "board_thread", "target_id": thread_id(ctx, title), "reason": reason}))


@when(rf'{q("name")} が 掲示板の {q("title")} への通報を (?P<action>削除して利用停止|削除|利用停止|却下) で処理する')
def _(ctx, name, title, action):
    rows = db_exec(ctx, "SELECT id FROM reports WHERE target_type = 'board_thread' AND target_id = ? AND status = 'open'", thread_id(ctx, title))
    assert rows, "未処理の通報がありません"
    ctx.res = expect_ok(user(ctx, name).request("POST", f"/api/admin/reports/{rows[0][0]}", ADMIN_ACTIONS[action]))


@given(rf'{q("name")} が {q("next")} からログインして {q("city")} に住む {q("pref")} 出身の(?P<kind>移住組|学生)として登録する')
def _(ctx, name, next, city, pref, kind):
    expect_ok(register(ctx, name, CITIES[city], PREFS[pref], KINDS[kind], next_path=next))


@then(rf'戻り先は {q("path")} である')
def _(ctx, path):
    assert ctx.res.data.get("next") == path, ctx.res


@then(r'戻り先は指定されない')
def _(ctx):
    assert ctx.res.data.get("next") is None, ctx.res


# ---- 地図・マークダウン・画像 ------------------------------------------------------

def tile(ctx, pref):
    """地図のタイル（<a> か <span>）の開始タグを返す"""
    assert ctx.res.status == 200, ctx.res
    m = re.search(rf'<(a|span) class="tile[^"]*"[^>]*title="{pref}[（"][^>]*>', ctx.res.raw)
    assert m, f"地図に {pref} がありません"
    return m


@then(rf'地図の {q("pref")} は {q("path")} へのリンクである')
def _(ctx, pref, path):
    m = tile(ctx, pref)
    assert m.group(1) == "a" and f'href="{path}"' in m.group(0), m.group(0)


@then(rf'地図の {q("pref")} はリンクではない')
def _(ctx, pref):
    m = tile(ctx, pref)
    assert m.group(1) == "span", m.group(0)


def png_with_location():
    """テスト用の 2x2 PNG。位置情報に見立てたテキストを tEXt チャンクに入れる"""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\xff\x00\x00" * 2 for _ in range(2))
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0))
            + chunk(b"tEXt", b"GPS\x0035.6812N 139.7671E")
            + chunk(b"IDAT", zlib.compress(raw))
            + chunk(b"IEND", b""))


def image_id(ctx, label):
    assert label in ctx.images, f"画像「{label}」がありません"
    return ctx.images[label]


def upload(ctx, client, label=None, data=None, content_type="image/png"):
    if not hasattr(ctx, "images"):
        ctx.images = {}
    res = client.request("POST", "/api/images", raw=data or png_with_location(), content_type=content_type)
    if res.status == 201 and label:
        ctx.images[label] = res.data["id"]
        ctx.image_owner = getattr(ctx, "image_owner", {})
        ctx.image_owner[label] = client
    ctx.res = res
    return res


@when(rf'{q("name")} が 位置情報入りの PNG 画像 {q("label")} を(?P<mode>アップロードする|アップロードしている)')
def _(ctx, name, label, mode):
    res = upload(ctx, user(ctx, name), label)
    if mode == "アップロードしている":
        expect_ok(res)


@when(rf'{q("name")} が SVG 画像をアップロードする')
def _(ctx, name):
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    upload(ctx, user(ctx, name), data=svg, content_type="image/svg+xml")


@when(r'ログインしていない人が PNG 画像をアップロードする')
def _(ctx):
    upload(ctx, Client(srv(ctx)))


@then(r'画像は受け付けられる')
def _(ctx):
    assert ctx.res.status == 201, ctx.res
    assert ctx.res.data["markdown"] == f"![](/img/{ctx.res.data['id']})", ctx.res


@then(rf'(?:{q("name")} には|ログインしていない人(?P<also>には|にも)) 画像 {q("label")} が(?P<seen>見える|見えない)')
def _(ctx, label, seen, name=None, also=None):
    client = user(ctx, name) if name else Client(srv(ctx))
    res = client.get(f"/img/{image_id(ctx, label)}")
    if seen == "見える":
        assert res.status == 200 and res.content_type.startswith("image/"), res
        assert res.headers.get("X-Content-Type-Options") == "nosniff"
    else:
        assert res.status == 404, res


@then(rf'画像 {q("label")} から位置情報が消えている')
def _(ctx, label):
    body = ctx.image_owner[label].get(f"/img/{image_id(ctx, label)}").bytes
    assert body.startswith(b"\x89PNG"), body[:8]
    assert b"139.7671E" not in body and b"tEXt" not in body, "メタデータが残っている"


@when(rf'{q("name")} が 画像 {q("label")} を載せて {q("pref")} 在住の {q("target")} 向けの話題 {q("title")} を立てる')
def _(ctx, name, label, pref, target, title):
    body = f"道順はこちら\n\n![図](/img/{image_id(ctx, label)})"
    res = user(ctx, name).request("POST", "/api/board/threads", {
        "origin": origin_slug(target), "to": PREF_SLUGS[pref], "kind": "talk", "title": title, "body": body})
    if res.status == 201:
        ctx.threads[title] = res.data["id"]
    ctx.res = res


@given(rf'{q("name")} が {q("pref")} 在住の {q("target")} 向けの話題 {q("title")} を次の本文で立てている')
def _(ctx, name, pref, target, title):
    res = expect_ok(user(ctx, name).request("POST", "/api/board/threads", {
        "origin": origin_slug(target), "to": PREF_SLUGS[pref], "kind": "talk", "title": title, "body": ctx.text}))
    ctx.threads[title] = res.data["id"]


@when(rf'だれかが スレッド {q("title")} を開く')
def _(ctx, title):
    ctx.res = Client(srv(ctx)).get(f"/t/{thread_id(ctx, title)}")


def article_html(ctx):
    assert ctx.res.status == 200, ctx.res
    m = re.search(r'<div class="md">(.*?)</div>', ctx.res.raw, re.S)
    assert m, "本文がありません"
    return m.group(1)


@then(rf'本文の HTML に {q("text")} が(?P<inc>含まれる|含まれない)')
def _(ctx, text, inc):
    html = article_html(ctx)
    assert (text in html) == (inc == "含まれる"), f"「{text}」が{inc}はず: {html}"


@then(rf'ページの共有画像は 画像 {q("label")} である')
def _(ctx, label):
    m = re.search(r'<meta property="og:image" content="([^"]*)"', ctx.res.raw)
    assert m and urllib.parse.urlparse(m.group(1)).path == f"/img/{image_id(ctx, label)}", m and m.group(1)


@when(rf'{q("name")} が スレッド {q("title")} を削除する')
def _(ctx, name, title):
    expect_ok(user(ctx, name).request("DELETE", f"/api/board/threads/{thread_id(ctx, title)}"))


@when(rf'画像 {q("label")} のアップロードから (?P<days>\d+) 日たつ')
def _(ctx, label, days):
    db_exec(ctx, "UPDATE board_images SET created_at = created_at - ? WHERE id = ?", int(days) * DAY, image_id(ctx, label))


@then(rf'画像 {q("a")} と 画像 {q("b")} は残っていない')
def _(ctx, a, b):
    for label in (a, b):
        rows = db_exec(ctx, "SELECT id FROM board_images WHERE id = ?", image_id(ctx, label))
        assert not rows, f"画像「{label}」が残っている"


@given(rf'{q("name")} が 位置情報入りの PNG 画像を (?P<n>\d+) 枚アップロードしている')
def _(ctx, name, n):
    for i in range(int(n)):
        expect_ok(upload(ctx, user(ctx, name), f"連番{i + 1}"))


@when(rf'{q("name")} が 画像を (?P<n>\d+) 枚載せて {q("pref")} 在住の {q("target")} 向けの話題 {q("title")} を立てる')
def _(ctx, name, n, pref, target, title):
    body = "\n\n".join(f"![図{i + 1}](/img/{image_id(ctx, f'連番{i + 1}')})" for i in range(int(n)))
    res = user(ctx, name).request("POST", "/api/board/threads", {
        "origin": origin_slug(target), "to": PREF_SLUGS[pref], "kind": "talk", "title": title, "body": body})
    if res.status == 201:
        ctx.threads[title] = res.data["id"]
    ctx.res = res


@then(rf'ページ {q("title")} に画像が (?P<n>\d+) 枚表示される')
def _(ctx, title, n):
    ctx.res = Client(srv(ctx)).get(f"/t/{thread_id(ctx, title)}")
    assert len(re.findall(r'<img src="/img/', article_html(ctx))) == int(n), article_html(ctx)


@then(rf'本文の {q("text")} は {q("cls")} で表示される')
def _(ctx, text, cls):
    html = article_html(ctx)
    assert f'<span class="{cls}">{text}</span>' in html, html



# ---- 規約・退会・削除依頼・セキュリティ用のヘッダー ------------------------------------------

@when(rf'{q("name")} が 規約に同意せずに {q("city")} に住む {q("pref")} 出身の移住組として登録しようとする')
def _(ctx, name, city, pref):
    register(ctx, name, CITIES[city], PREFS[pref], "migrant", agree_terms=False)


@then(rf'{q("name")} が同意した規約の版が記録されている')
def _(ctx, name):
    row = db_exec(ctx, "SELECT terms_agreed_at, terms_version FROM users WHERE id = ?", user(ctx, name).id)[0]
    assert row[0] and row[1], row


@when(rf'{q("name")} が退会する')
def _(ctx, name):
    ctx.withdrawn = getattr(ctx, "withdrawn", {})
    c = user(ctx, name)
    ctx.res = expect_ok(c.request("DELETE", "/api/me", {"confirm": True}))
    ctx.withdrawn[name] = c


@then(rf'{q("name")} はログインしていない状態になる')
def _(ctx, name):
    me = ctx.withdrawn[name].get("/api/me")
    assert me.data["user"] is None, me


@then(rf'{q("name")} が同じ Google アカウントでログインすると、新しく登録する画面になる')
def _(ctx, name):
    c = Client(srv(ctx))
    res = c.request("GET", f"/auth/dev-login?as={urllib.parse.quote(name)}", follow=False)
    assert res.status == 302 and res.headers["Location"].endswith("/app/register"), res


@then(rf'スレッド {q("title")} の返信は (?P<n>\d+) 件になっている')
def _(ctx, title, n):
    row = db_exec(ctx, "SELECT reply_count, solved_reply_id FROM board_threads WHERE id = ?", thread_id(ctx, title))[0]
    assert row[0] == int(n), row


@then(r'投稿者は "退会したユーザー" と表示され、区分は出ない')
def _(ctx):
    assert ctx.res.status == 200, ctx.res
    meta = re.search(r'<article class="card detail[^"]*"[^>]*>.*?<div class="meta">(.*?)</div>', ctx.res.raw, re.S)
    assert meta, "投稿者の欄がありません"
    text = html_lib.unescape(re.sub(r"<[^>]+>", " ", meta.group(1)))
    assert "退会したユーザー" in text and "移住組" not in text and "学生" not in text, text


@when(rf'(?:ログインしていない人が|(?P<name>"[^"]*") が) 削除依頼のページから {q("url")} について {q("body")} と送る')
def _(ctx, url, body, name=None):
    c = user(ctx, name.strip('"')) if name else Client(srv(ctx))
    ctx.res = c.request("POST", "/contact", form={"kind": "removal", "url": url, "body": body, "email": "me@example.com"})


@when(rf'よそのサイトから 削除依頼のページに {q("body")} と送られる')
def _(ctx, body):
    ctx.res = Client(srv(ctx)).request("POST", "/contact", form={"kind": "other", "body": body}, origin="https://evil.example")


@when(rf'ログインしていない人が 問い合わせを (?P<n>\d+) 回続けて送る')
def _(ctx, n):
    c = Client(srv(ctx))
    ctx.results = [c.request("POST", "/contact", form={"kind": "other", "body": f"問い合わせ {i + 1}"}) for i in range(int(n))]
    ctx.res = ctx.results[-1]


@then(r'(?P<n>\d+) 回目は断られる')
def _(ctx, n):
    statuses = [r.status for r in ctx.results]
    assert all(s == 200 for s in statuses[:int(n) - 1]) and statuses[int(n) - 1] == 429, statuses


@then(rf'{q("name")} の 削除依頼・問い合わせの一覧に {q("body")} が(?P<shown>ある|ない)')
def _(ctx, name, body, shown):
    res = expect_ok(user(ctx, name).get("/api/admin/inquiries?status=open"))
    bodies = [i["body"] for i in res.data["items"]]
    assert (body in bodies) == (shown == "ある"), bodies


@when(rf'{q("name")} が 問い合わせ {q("body")} を対応済みにする')
def _(ctx, name, body):
    res = expect_ok(user(ctx, name).get("/api/admin/inquiries?status=open"))
    q_id = next(i["id"] for i in res.data["items"] if i["body"] == body)
    expect_ok(user(ctx, name).request("POST", f"/api/admin/inquiries/{q_id}", {"status": "done"}))


@then(rf'{q("name")} は 削除依頼・問い合わせの一覧を見られない')
def _(ctx, name):
    res = user(ctx, name).get("/api/admin/inquiries")
    assert res.status in (403, 404), res


@then(rf'レスポンスのヘッダー {q("header")} に {q("value")} が含まれる')
def _(ctx, header, value):
    got = ctx.res.headers.get(header) or ""
    assert value in got, f"{header}: {got!r}"


@when(rf'{q("name")} が スレッド {q("title")} を削除しようとする')
def _(ctx, name, title):
    ctx.res = user(ctx, name).request("DELETE", f"/api/board/threads/{thread_id(ctx, title)}")


# ---- 公開ページのキャッシュ ------------------------------------------------------

@then(r'ページは新しく作られる')
def _(ctx):
    assert ctx.res.headers.get("X-Page-Cache") == "MISS", dict(ctx.res.headers)


@then(r'ページはためておいたものから返る')
def _(ctx):
    assert ctx.res.headers.get("X-Page-Cache") == "HIT", dict(ctx.res.headers)


@then(r'ページはためておいたものを使わない')
def _(ctx):
    assert ctx.res.headers.get("X-Page-Cache") is None, dict(ctx.res.headers)


@when(rf'{q("name")} が {q("path")} を開く')
def _(ctx, name, path):
    ctx.res = user(ctx, name).get(path)
