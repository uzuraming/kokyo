# ふるさとノート（仮称）

故郷を離れて暮らす人（移住組・学生）向けSNS。Cloudflare Workers + D1 + Hono。

- **公開掲示板**（`/`, `/from/<出身地>/to/<都道府県>`, `/t/<id>`）: ログインなしで読める SSR ページ。検索エンジン向け
- **アプリ**（`/app`）: ログイン後のタイムライン。同じ市・同じ出身地の人だけに届く（公開しない）

## ローカルで動かす

```bash
npm install
cp .dev.vars.example .dev.vars        # DEV_LOGIN=1 のままでOK
npm run db:migrate:local
npm run dev                           # http://localhost:8787
```

Google の設定がなくても、開発用ログインで試せます。

1. ブラウザで `http://localhost:8787/app` を開き、「開発用ログイン」に名前を入れる
   （`/auth/dev-login?as=taro` を直接開いても同じ。`as` を変えると別ユーザー。公開ページのヘッダーの「開発用」でも入れる）
2. 初回はプロフィール登録画面に進むので、登録するとタイムライン（または見ていた公開ページ）が開く

管理者（通報の管理画面）を試すときは、ローカル D1 で role を変える:

```bash
npx wrangler d1 execute furusato-note-db --local \
  --command "UPDATE users SET role = 'admin' WHERE nickname = 'たろう'"
```

curl で叩くときは、書き込み系に `Origin: http://localhost:8787` ヘッダーが必要です（CSRF 対策）。

## 本番に出す

```bash
npx wrangler d1 create furusato-note-db     # 出た database_id を wrangler.jsonc に書く
npx wrangler r2 bucket create furusato-note-images   # 掲示板の画像（図・イラスト）
npm run db:migrate:remote
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
# wrangler.jsonc の vars.APP_ORIGIN を本番URLに変更（DEV_LOGIN は "0" のまま）
npm run deploy
```

ページのキャッシュは `*.workers.dev` では効かないため、カスタムドメインを割り当てて公開する（下の「ページのキャッシュ」）。

公開したら Google Search Console にサイトを登録し、`<APP_ORIGIN>/sitemap.xml` を送信する。

公開の前に `src/pages/legal.tsx` の `OPERATOR`（運営者名・制定日・管轄裁判所）と、プライバシーポリシーの保存期間を埋め、
利用規約・プライバシーポリシーの文面（案）について法務の確認を受ける。文面を改めたら `src/lib/util.ts` の `TERMS_VERSION` を上げる。

### 初期データ（運営の投稿）を入れる

1. 本番で Google ログインし、プロフィールを登録する
2. そのユーザーを管理者にする
   ```bash
   npx wrangler d1 execute furusato-note-db --remote \
     --command "UPDATE users SET role = 'admin' WHERE nickname = '<ニックネーム>'"
   ```
3. 公開ページ（例: `/from/shikoku/to/tokyo`）の「この掲示板に書きこむ」から投稿する。
   管理者は連投・リンクの制限を受けず、投稿には「運営」と表示される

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
| POST | /api/board/threads | 公開掲示板にスレッドを立てる `{origin, to, kind: question\|talk, title, body}`（origin は地域か県の slug、to は県の slug） |
| DELETE | /api/board/threads/:id | 自分のスレッドを削除 |
| POST | /api/board/threads/:id/replies | 返信・回答 `{body}` |
| DELETE | /api/board/replies/:id | 自分の返信を削除 |
| POST | /api/board/threads/:id/solve | 質問を解決済みにする `{reply_id}`（`null` で取り消し） |
| POST | /api/images | 画像をアップロード（本文は画像そのもの。JPEG/PNG/WebP、5MBまで）→ `{id, url, markdown}` |
| GET | /img/:id | 画像の配信。スレッドに使われるまでは本人だけ、使われたら誰でも、スレッドが消えたら 404 |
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
| DELETE | /api/me | 退会 `{confirm: true}`。書いたものは「退会したユーザー」として残し、ログイン手段とセッションを消す |
| PUT | /api/me/city | 引っ越し（住んでいる市の変更）`{city_code}`。30日に1回まで |
| GET | /api/admin/reports?status=open\|resolved\|dismissed | 通報一覧（管理者のみ。それ以外には 404） |
| POST | /api/admin/reports/:id | 通報の処理 `{action: resolve\|dismiss, remove_content?, suspend_user?}`。同じ対象への未処理の通報はまとめて処理 |
| POST | /api/admin/users/:id/reinstate | 利用停止の解除（管理者のみ） |
| GET | /api/admin/inquiries?status=open\|done | 削除依頼・問い合わせの一覧（管理者のみ） |
| POST | /api/admin/inquiries/:id | 対応済みにする / 戻す `{status: done\|open}`（管理者のみ） |

## 公開ページ（SSR・検索エンジン向け）

`src/pages/` で Hono JSX を使ってサーバー側で HTML を作る。書きこみ操作だけ `public/board.js` が受け持つ。

| パス | ページ | 検索に載せる条件 |
|---|---|---|
| / | トップ（日本地図で出身地を選ぶ、検索フォーム、新着、にぎわっている掲示板） | 常に |
| /search?from=&to= | 検索 → 掲示板の URL へ 302 | 載せない（robots.txt） |
| /from/:地域/to/:県 | 地域 × 都道府県の掲示板（例: `/from/shikoku/to/hokkaido`）。県単位の話題も含む | スレッドが1件以上 |
| /from/:県/to/:県 | 都道府県 × 都道府県の掲示板（例: `/from/kochi/to/hokkaido`）。その地域全体の話題もあわせて表示 | **その県の**スレッドが1件以上（地域の話題だけでは載せない） |
| /to/:県 | 住んでいる都道府県のハブ（日本地図で出身地を選ぶ） | 掲示板が1つ以上 |
| /from/:地域 または /from/:県 | 出身地のハブ（日本地図で住んでいるところを選ぶ） | 掲示板が1つ以上 |
| /t/:id | 質問・話題（質問は QAPage、話題は DiscussionForumPosting の構造化データ） | 常に |
| /terms, /privacy | 利用規約・プライバシーポリシー（文面は案。運営者情報は【要確認】） | 常に |
| /contact | 削除依頼・お問い合わせ（JS なしで送れるフォーム、ログイン不要、1時間5回まで） | 載せない |
| /sitemap.xml, /robots.txt | 上の「載せる」ページだけを列挙 / `/app` `/api` `/auth` `/search` を除外 | — |

- 地方区分は8区分（北海道・東北・関東・中部・近畿・中国・四国・九州沖縄）。北海道は地域＝県なので `/from/hokkaido` は県として扱う
- 出身地と同じ県の組み合わせ（`/from/hokkaido/to/hokkaido`）は 404
- 中身のないページは `noindex, follow`。しきい値は `src/pages/data.ts` の `INDEX_MIN_THREADS`
- 公開ページには投稿者のニックネームと区分（移住組/学生）だけを出し、住んでいる市は出さない
- ログイン中はブロックした相手の投稿を出さない。そのため HTML はブラウザにためさせない（`no-cache` / `private, no-store`）

### ページのキャッシュ（費用と速さ）

ログインしていない人（検索エンジンを含む）が見る公開ページは、Cloudflare の Cache API（`caches.default`）に
ためて返す。D1 を読まず Worker の CPU もほぼ使わないので、検索から人が来ても費用が増えにくい（`src/lib/pagecache.ts`）。

- 対象: `/`、`/from/…`、`/to/…`、`/t/…`、`/terms`、`/privacy`、`/sitemap.xml`、`/robots.txt`。200 と 404 だけをためる
- ためない: ログイン中（`sid` クッキーあり）、GET 以外、`/contact` `/search` `/app` `/api` `/auth` `/img`
- ためる時間: `wrangler.jsonc` の `vars.PAGE_CACHE_TTL`（秒、【仮】300）。`"0"` でキャッシュを切る
- ブラウザ側は `no-cache` のまま。ためるのはエッジだけ
- 書きこみ・削除・解決・管理者の削除・退会のときは、関係するページ（スレッド、掲示板、地域の掲示板、ハブ、トップ、sitemap）をその場で消す
- 応答ヘッダー `X-Page-Cache: HIT / MISS` で確かめられる
- **注意 1**: Cache API は `*.workers.dev` では動かない。カスタムドメインで公開する
- **注意 2**: 消すのは書きこみを受けたデータセンターの分だけ。ほかの地域のデータセンターには最大 `PAGE_CACHE_TTL` 秒、古いページが残る。
  これは許容すると決めた（Q-15）。保持時間を延ばすときや、すぐ全体から消す必要が出たときは Cloudflare の purge API を呼ぶ処理を足す
- 開発用: `DEV_LOGIN=1` のときだけ `POST /auth/dev-cache-reset` でキャッシュをまとめて捨てられる（テストのリセット用）

### 日本地図

`src/pages/map.tsx` のタイル地図（1県 = 1マス、12×12 のグリッド、地方ごとに色分け）。各マスはただのリンクなので、
JavaScript なしでも検索エンジンでもたどれる。投稿が多い県ほど色が濃い。トップ → 出身地 → 住んでいるところ の2段階で選ぶ。

### リッチテキストエディタと画像

- 質問・話題の本文と返信は、見たままに書けるエディタ（`RichEditor`、`public/board.js`）で書く。ボタンは
  見出し・小見出し・太字・斜体・箇条書き・番号つき・引用・リンク・文字の色・文字の大きさ・表・画像（本文だけ）。
  画像は貼り付けやドラッグでも追加できる
- 表は「表」ボタンで 3列×3行（1行目が見出し）を入れ、表の中にいる間は「行を追加・列を追加・行を削除・列を削除・表を削除」が出る。
  Tab で次のセル、Enter で下のセルへ移り、最後のセルで Tab を押すと行が増える
- 色は 赤・青・緑・オレンジ・グレー、大きさは 小・大・特大 だけ（`TEXT_COLORS` / `TEXT_SIZES`）。マークダウンでは独自の
  `{red large:文字}` と書き、サーバーは決まった名前だけを `class="c-red s-large"` にする（style 属性は出さない）
- エディタは contenteditable で、送る直前に中身を**マークダウンに書き出して**送る。保存も表示もマークダウンが元で、
  公開ページの HTML はサーバーが作り直す。よそのページから貼り付けた書式は落として文字だけにする
- 文字として打った `*` `#` `{` `|` などはエスケープして書き出すので、書式にならずそのまま表示される
- JavaScript が動かない環境では、同じ欄がテキストエリアになり、マークダウンで直接書ける
- サーバー側で使える記法は `# 見出し`（表示は h2〜）、`**太字**`、`*斜体*`、`` `コード` ``、
  ```` ``` ```` のコードブロック、`- 箇条書き`、`1. 番号つき`、`> 引用`、`---`、`[文字](URL)`、URL の自動リンク、`![説明](/img/…)`、
  `| 表 | の行 |`（2行目は `| --- | --- |`）、`{red large:文字}`（色・大きさ）
- 変換は `src/lib/markdown.ts`（依存なしの自前実装）。HTML はすべてエスケープしてから組み立てるので、生の HTML は文字として出る。
  リンクは `http(s)` とサイト内のパスだけ。外部リンクには `rel="nofollow ugc noopener"` をつける
- 画像は本文（スレッドの最初の投稿）だけに載せられる。返信には載せられない
- ブラウザで長辺 1600px に縮小して WebP にしてから送る（SVG などもここで画像になる）。サーバーでも先頭のバイトで形式を判定し、
  JPEG の EXIF/XMP/IPTC/コメント、PNG のテキスト・EXIF・時刻、WebP の EXIF/XMP を消してから R2 に保存する（`src/lib/image.ts`）
- 使われなかった画像（1日以上）と、消されたスレッドの画像は毎日の掃除で R2 と DB から消す
- 最初の画像はページの `og:image`（SNS で共有したときのサムネイル）になる

## アプリ（/app、ログイン後）

`public/` にビルド不要の素の JS（ES modules）で作っている。利用者の入力は必ず `textContent` で表示する。検索には載せない（`noindex`）。

| パス | 画面 |
|---|---|
| /app | 同じ街のタイムライン（未ログインならログイン画面） |
| /app/hometown | 同郷のタイムライン |
| /app/issues | 同じ街の困りごと一覧（受付中 / 解決、カテゴリで絞り込み） |
| /app/new | 投稿する（ひとこと / お得情報 / 困りごと） |
| /app/posts/:id | 投稿の詳細・返信・解決にする |
| /app/me | マイページ（引っ越し、ブロック解除、ログアウト） |
| /app/register | プロフィール登録 |
| /app/admin | 通報の管理（管理者のみ。掲示板の通報も含む） |

登録には利用規約とプライバシーポリシーへの同意が必要（同意した日時と版を `users` に残す）。
管理者は `/app/admin` で通報と、削除依頼・問い合わせを扱う。

ログインは `/auth/google?next=<戻り先>` で、登録が済むと戻り先（自分のサイト内のパスだけ）に戻る。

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
- 公開掲示板は誰でも読めるが、書きこめるのはログインした人だけ。出身地・住んでいる県が違う人でも書ける
- 退会しても書いたもの（タイムラインの投稿・返信、掲示板のスレッド・返信）は残し、投稿者は「退会したユーザー」と表示する
  （区分・「運営」の印は出さない）。自分の反応・自分がしていたブロック・ログイン手段・セッションは消す。
  同じ Google アカウントで来ると新しく登録しなおす。退会後に消したいものは削除依頼で受けて管理者が削除する
- 管理者は、削除依頼への対応のため、公開ページから誰のスレッド・返信でも削除できる
- ページにはセキュリティ用のヘッダー（CSP・nosniff・埋めこみ禁止など）をつける。Worker が返すものは `src/index.ts`、静的ファイルは `public/_headers`。
  外部のスクリプト・画像・フォーム送信先は許していないので、広告やアクセス解析を入れるときは CSP を両方とも直す
- スレッドはタイムラインの投稿と合わせて1時間に10件まで、掲示板の返信は1時間に30件まで。管理者は制限なし（「運営」と表示）
- 掲示板の本文は10000字（書き出したマークダウンの字数）、返信は2000字、タイトルは60字まで
- 画像は JPEG・PNG・WebP の静止画、1枚5MB・長辺8000pxまで、1つのスレッドに10枚まで、アップロードは1時間に30枚まで（管理者は制限なし）

## コード構成

```
src/index.ts             ルーティングと毎日の掃除処理
src/auth.ts              Google ログイン、セッション、登録、CSRF 対策
src/routes/posts.ts      タイムライン、困りごと、投稿、返信、解決、反応
src/routes/moderation.ts 通報、ブロック
src/routes/account.ts    引っ越し、ブロック一覧
src/routes/admin.ts      通報の管理（管理者のみ）
src/routes/board.ts      公開掲示板の書きこみ API
src/routes/images.ts     画像のアップロード・配信・掃除（R2）
src/pages/               公開ページの SSR（routes.tsx / layout.tsx / map.tsx / data.ts / legal.tsx＝規約・ポリシー・問い合わせ）
src/lib/markdown.ts      マークダウン → HTML（安全な記法だけ）
src/lib/image.ts         画像の形式判定とメタデータの除去
src/lib/geo.ts           都道府県・地方区分・URL の slug
src/lib/util.ts          入力チェックと共通処理
src/lib/pagecache.ts     公開ページのキャッシュと、書きこみ時の消しこみ
migrations/              テーブル定義（0001 初期、0002 引っ越し・通報の管理、0003 公開掲示板、0004 掲示板の画像、0005 規約への同意・退会・問い合わせ）
public/                  アプリ（index.html / app.js / labels.js）、公開ページ用の board.js、共通の style.css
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

- タイムラインの投稿への画像（`post_images` テーブルはあるが未使用）、広告、事業者の「お店からのお知らせ」（仕様の確認待ち。`../00-intake/open-questions.md`）
- 市区町村マスタ（今は政令指定都市だけを選択肢に出し、ほかは地方公共団体コードを直接入力）
- 画面のデザインはモック未受領のため仮。モックを受け取ったら合わせる
