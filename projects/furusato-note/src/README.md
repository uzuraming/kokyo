# ふるさとノート（仮称）

故郷を離れて暮らす人（移住組・学生）向けSNSのAPI。Cloudflare Workers + D1 + Hono。

## ローカルで動かす

```bash
npm install
cp .dev.vars.example .dev.vars        # DEV_LOGIN=1 のままでOK
npm run db:migrate:local
npm run dev                           # http://localhost:8787
```

Google の設定がなくても、開発用ログインで試せます。

1. ブラウザで `http://localhost:8787/` を開き、「開発用ログイン」に名前を入れる
   （`/auth/dev-login?as=taro` を直接開いても同じ。`as` を変えると別ユーザー）
2. 初回はプロフィール登録画面に進むので、登録するとタイムラインが開く

管理者（通報の管理画面）を試すときは、ローカル D1 で role を変える:

```bash
npx wrangler d1 execute furusato-note-db --local \
  --command "UPDATE users SET role = 'admin' WHERE nickname = 'たろう'"
```

curl で叩くときは、書き込み系に `Origin: http://localhost:8787` ヘッダーが必要です（CSRF 対策）。

## 本番に出す

```bash
npx wrangler d1 create furusato-note-db     # 出た database_id を wrangler.jsonc に書く
npm run db:migrate:remote
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
# wrangler.jsonc の vars.APP_ORIGIN を本番URLに変更（DEV_LOGIN は "0" のまま）
npm run deploy
```

Google Cloud Console で OAuth クライアント（ウェブアプリ）を作り、
承認済みリダイレクト URI に `<APP_ORIGIN>/auth/google/callback` を登録します。
スコープは `openid` だけで、メールアドレスも名前も受け取りません。

## API

| メソッド | パス | 内容 |
|---|---|---|
| GET | /auth/google | Google ログイン開始 |
| GET | /auth/dev-login?as=名前 | 開発用ログイン（DEV_LOGIN=1 のときだけ） |
| POST | /auth/logout | ログアウト |
| GET | /api/me | ログイン中のユーザー（未ログインなら `user: null`） |
| POST | /api/register | プロフィール登録 `{nickname, hometown_pref, city_code, kind, is_adult}` |
| GET | /api/feed?scope=city\|hometown&kind=&cursor= | タイムライン（20件ずつ） |
| GET | /api/issues?status=open\|solved&category=&cursor= | 同じ街の困りごと一覧 |
| POST | /api/posts | 投稿 `{type, audience, body, category?, expires_on?}` |
| GET | /api/posts/:id | 投稿の詳細と返信 |
| DELETE | /api/posts/:id | 自分の投稿を削除 |
| POST | /api/posts/:id/replies | 返信 `{body}` |
| DELETE | /api/replies/:id | 自分の返信を削除 |
| POST | /api/posts/:id/solve | 困りごとを解決済みにする `{reply_id}`（`null` で取り消し） |
| PUT / DELETE | /api/posts/:id/reactions/wakaru\|otsukare | 反応をつける / 外す |
| POST | /api/reports | 通報 `{target_type, target_id, reason, note?}` |
| GET | /api/blocks | ブロック中のユーザー一覧 |
| POST | /api/blocks | ブロック `{user_id}` |
| DELETE | /api/blocks/:userId | ブロック解除 |
| PUT | /api/me/city | 引っ越し（住んでいる市の変更）`{city_code}`。30日に1回まで |
| GET | /api/admin/reports?status=open\|resolved\|dismissed | 通報一覧（管理者のみ。それ以外には 404） |
| POST | /api/admin/reports/:id | 通報の処理 `{action: resolve\|dismiss, remove_content?, suspend_user?}`。同じ対象への未処理の通報はまとめて処理 |
| POST | /api/admin/users/:id/reinstate | 利用停止の解除（管理者のみ） |

## 画面

`public/` にビルド不要の素の JS（ES modules）で作っている。利用者の入力は必ず `textContent` で表示する。

| パス | 画面 |
|---|---|
| / | 同じ街のタイムライン（未ログインならログイン画面） |
| /hometown | 同郷のタイムライン |
| /issues | 同じ街の困りごと一覧（受付中 / 解決、カテゴリで絞り込み） |
| /new | 投稿する（ひとこと / お得情報 / 困りごと） |
| /posts/:id | 投稿の詳細・返信・解決にする |
| /me | マイページ（引っ越し、ブロック解除、ログアウト） |
| /register | プロフィール登録 |
| /admin | 通報の管理（管理者のみ） |

## 決めてあるルール

- 公開される場所は市まで。区や町名は保存しない
- 18歳以上のみ登録できる（生年月日は保存しない）
- 外部リンクは登録から7日後に解禁
- 投稿は1時間に10件まで
- お得情報は期限が必須（90日以内）。期限を過ぎると一覧から消え、毎日 JST 4:00 に非表示処理が走る
- 投稿は「同じ街向け」なら同じ市の人だけ、「同郷向け」なら同じ出身県の人だけが見られる
- ブロックした相手の投稿と返信は表示しない
- 期限切れのお得情報は、毎日の掃除の前でも一覧・詳細に出さない
- 引っ越し（住んでいる市の変更）は30日に1回まで。過去の投稿は投稿したときの街に残る
- 通報の処理は同じ対象への未処理の通報をまとめて同じ結果にする。管理者自身・他の管理者は利用停止にできない

## コード構成

```
src/index.ts             ルーティングと毎日の掃除処理
src/auth.ts              Google ログイン、セッション、登録、CSRF 対策
src/routes/posts.ts      タイムライン、困りごと、投稿、返信、解決、反応
src/routes/moderation.ts 通報、ブロック
src/routes/account.ts    引っ越し、ブロック一覧
src/routes/admin.ts      通報の管理（管理者のみ）
src/lib/util.ts          入力チェックと共通処理
migrations/              テーブル定義（0001 初期、0002 引っ越し・通報の管理）
public/                  画面（index.html / app.js / labels.js / style.css）
```

## テスト

受入テストは `../02-behavior/*.feature`（日本語 Gherkin）。ステップ定義 `../tests/steps/steps.py` が
テスト専用の一時 D1 で `wrangler dev` を起動し、HTTP で振る舞いを確かめる。

```bash
npm ci                     # 初回のみ
cd ../../..                # リポジトリのルートへ
python3 bdd/run.py --features projects/furusato-note/02-behavior --steps projects/furusato-note/tests/steps
```

## まだないもの

- 画像投稿（R2）、広告、事業者の「お店からのお知らせ」（仕様の確認待ち。`../00-intake/open-questions.md`）
- 市区町村マスタ（今は政令指定都市だけを選択肢に出し、ほかは地方公共団体コードを直接入力）
- 画面のデザインはモック未受領のため仮。モックを受け取ったら合わせる
