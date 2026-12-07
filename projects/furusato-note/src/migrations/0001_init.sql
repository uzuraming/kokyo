-- ふるさとノート（仮称） D1 / SQLite スキーマ案
-- 日時はすべて UNIX 秒（INTEGER）。ID は UUID 文字列。
-- 地域コード：都道府県は JIS 2桁（高知県 = '39'）、市は全国地方公共団体コード5桁（札幌市 = '01100'）。
-- 区や町名は持たない（公開範囲を市までにするため、そもそも保存しない）。


-- ユーザー -----------------------------------------------------------
CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  nickname       TEXT NOT NULL,
  hometown_pref  TEXT NOT NULL,                 -- 出身の都道府県コード
  city_code      TEXT NOT NULL,                 -- 今住んでいる市のコード
  kind           TEXT NOT NULL CHECK (kind IN ('migrant', 'student')),  -- 移住組 / 学生
  is_adult       INTEGER NOT NULL CHECK (is_adult = 1),  -- 18歳以上の自己申告。生年月日は持たない
  role           TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'business', 'admin')),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at     INTEGER NOT NULL               -- 外部リンク解禁は created_at + 7日 で判定
);

-- ログイン手段（Google / メール）。1ユーザーに複数持てる
CREATE TABLE auth_identities (
  provider       TEXT NOT NULL CHECK (provider IN ('google', 'email')),
  provider_sub   TEXT NOT NULL,                 -- Google の sub、またはメールアドレス
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_sub)
);
CREATE INDEX idx_auth_user ON auth_identities(user_id);

CREATE TABLE sessions (
  id             TEXT PRIMARY KEY,              -- ランダムなトークンのハッシュを保存
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at     INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- 投稿（ひとこと・お得情報・困りごと・お店からのお知らせ） ------------------
CREATE TABLE posts (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id),
  type             TEXT NOT NULL CHECK (type IN ('note', 'deal', 'issue', 'shop')),
  audience         TEXT NOT NULL CHECK (audience IN ('city', 'hometown')),  -- 同じ街 / 同郷
  -- 投稿時点の投稿者の属性を複製して持つ（タイムライン取得をインデックスだけで済ませるため）
  city_code        TEXT NOT NULL,
  hometown_pref    TEXT NOT NULL,
  author_kind      TEXT NOT NULL CHECK (author_kind IN ('migrant', 'student')),
  body             TEXT NOT NULL CHECK (length(body) <= 400),
  category         TEXT,                        -- 困りごとのみ：snow / hospital / procedure / money / childcare / life
  expires_at       INTEGER,                     -- お得情報・お店のお知らせのみ（必須）
  solved_reply_id  TEXT,                        -- 困りごとのみ：質問者が選んだ回答
  reply_count      INTEGER NOT NULL DEFAULT 0,  -- 返信を追加・削除するときに同じバッチで更新
  created_at       INTEGER NOT NULL,
  deleted_at       INTEGER,
  CHECK (type <> 'issue' OR category IS NOT NULL),
  CHECK (type NOT IN ('deal', 'shop') OR expires_at IS NOT NULL)
);
-- 「同じ街」タイムライン
CREATE INDEX idx_posts_city_feed     ON posts(audience, city_code, created_at DESC);
-- 「同郷」タイムライン
CREATE INDEX idx_posts_hometown_feed ON posts(audience, hometown_pref, created_at DESC);
-- 困りごと一覧（街 × 種類、カテゴリ絞り込み）
CREATE INDEX idx_posts_issues        ON posts(type, city_code, category, created_at DESC);
-- 期限切れの掃除用
CREATE INDEX idx_posts_expires       ON posts(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX idx_posts_user          ON posts(user_id, created_at DESC);

-- 画像（実体は R2。ここにはキーだけ） ---------------------------------
CREATE TABLE post_images (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  r2_key     TEXT NOT NULL,
  width      INTEGER NOT NULL,
  height     INTEGER NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_images_post ON post_images(post_id, sort);

-- 返信（困りごとでは「回答」として表示） --------------------------------
CREATE TABLE replies (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL CHECK (length(body) <= 400),
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX idx_replies_post ON replies(post_id, created_at);

-- 反応（わかる / おつかれ）。件数は画面に出さない --------------------------
CREATE TABLE reactions (
  post_id     TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('wakaru', 'otsukare')),
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, kind)
);
CREATE INDEX idx_reactions_user ON reactions(user_id, created_at DESC);

-- ブロック・通報 ----------------------------------------------------
CREATE TABLE blocks (
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (user_id, blocked_user_id)
);

CREATE TABLE reports (
  id           TEXT PRIMARY KEY,
  target_type  TEXT NOT NULL CHECK (target_type IN ('post', 'reply', 'user')),
  target_id    TEXT NOT NULL,
  reporter_id  TEXT NOT NULL REFERENCES users(id),
  reason       TEXT NOT NULL CHECK (reason IN ('spam', 'ad_disguised', 'harassment', 'personal_info', 'self_harm', 'other')),
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at   INTEGER NOT NULL,
  UNIQUE (target_type, target_id, reporter_id)
);
CREATE INDEX idx_reports_open ON reports(status, created_at);

-- 広告（ユーザー投稿とは別テーブル。画面では必ず「広告」と表示） --------------
CREATE TABLE ads (
  id                    TEXT PRIMARY KEY,
  advertiser_name       TEXT NOT NULL,
  title                 TEXT NOT NULL,
  body                  TEXT NOT NULL,
  image_key             TEXT,                   -- R2 のキー
  link_url              TEXT NOT NULL,
  target_city_code      TEXT,                   -- NULL = 街で絞らない
  target_hometown_pref  TEXT,                   -- NULL = 出身地で絞らない
  starts_at             INTEGER NOT NULL,
  ends_at               INTEGER NOT NULL,
  status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'ended')),
  created_at            INTEGER NOT NULL
);
CREATE INDEX idx_ads_city     ON ads(status, target_city_code, ends_at);
CREATE INDEX idx_ads_hometown ON ads(status, target_hometown_pref, ends_at);

-- 広告の表示・クリックは日別に集計して持つ（1回ごとに書くと書き込み枠を使い切るため）
CREATE TABLE ad_stats_daily (
  ad_id        TEXT NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  day          TEXT NOT NULL,                   -- 'YYYY-MM-DD'（JST）
  impressions  INTEGER NOT NULL DEFAULT 0,
  clicks       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ad_id, day)
);

-- 登録待ちチケット（Google ログイン後、プロフィール登録が終わるまでの一時データ）
CREATE TABLE signup_tickets (
  id            TEXT PRIMARY KEY,              -- トークンの SHA-256
  provider      TEXT NOT NULL,
  provider_sub  TEXT NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
CREATE INDEX idx_tickets_expires ON signup_tickets(expires_at);
