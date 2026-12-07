-- 公開掲示板（出身地 × 住んでいる都道府県）
-- 読むのは誰でも（検索エンジンを含む）、書くのはログインした人だけ。
-- タイムラインの投稿（posts）とは別テーブルにして、非公開の投稿が公開ページに混ざらないようにする。

CREATE TABLE board_threads (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id),
  origin_region    TEXT NOT NULL CHECK (origin_region IN ('hokkaido', 'tohoku', 'kanto', 'chubu', 'kinki', 'chugoku', 'shikoku', 'kyushu')),
  origin_pref      TEXT,                          -- NULL = 地域全体の話題（例: 四国出身）
  residence_pref   TEXT NOT NULL,                 -- 住んでいる都道府県コード
  kind             TEXT NOT NULL CHECK (kind IN ('question', 'talk')),  -- 質問 / 雑談・情報
  title            TEXT NOT NULL CHECK (length(title) <= 60),
  body             TEXT NOT NULL CHECK (length(body) <= 10000),  -- マークダウン
  solved_reply_id  TEXT,                          -- 質問のみ：質問者が選んだ回答
  reply_count      INTEGER NOT NULL DEFAULT 0,
  last_activity_at INTEGER NOT NULL,              -- 返信があると更新（一覧の並び順）
  created_at       INTEGER NOT NULL,
  deleted_at       INTEGER,
  CHECK (origin_pref IS NULL OR origin_pref <> residence_pref),
  CHECK (origin_region <> 'hokkaido' OR origin_pref = '01')
);
-- 「地域 × 都道府県」の一覧（県単位の話題も含む）
CREATE INDEX idx_board_region ON board_threads(residence_pref, origin_region, last_activity_at DESC);
-- 「都道府県 × 都道府県」の一覧
CREATE INDEX idx_board_pref   ON board_threads(residence_pref, origin_pref, last_activity_at DESC);
CREATE INDEX idx_board_recent ON board_threads(created_at DESC);
CREATE INDEX idx_board_user   ON board_threads(user_id, created_at DESC);

CREATE TABLE board_replies (
  id          TEXT PRIMARY KEY,
  thread_id   TEXT NOT NULL REFERENCES board_threads(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL CHECK (length(body) <= 2000),  -- マークダウン（画像なし）
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX idx_board_replies_thread ON board_replies(thread_id, created_at);

-- 通報の対象に掲示板を加える（SQLite は CHECK を変えられないので作り直す）
CREATE TABLE reports_new (
  id           TEXT PRIMARY KEY,
  target_type  TEXT NOT NULL CHECK (target_type IN ('post', 'reply', 'user', 'board_thread', 'board_reply')),
  target_id    TEXT NOT NULL,
  reporter_id  TEXT NOT NULL REFERENCES users(id),
  reason       TEXT NOT NULL CHECK (reason IN ('spam', 'ad_disguised', 'harassment', 'personal_info', 'self_harm', 'other')),
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at   INTEGER NOT NULL,
  handled_by   TEXT REFERENCES users(id),
  handled_at   INTEGER,
  UNIQUE (target_type, target_id, reporter_id)
);
INSERT INTO reports_new (id, target_type, target_id, reporter_id, reason, note, status, created_at, handled_by, handled_at)
  SELECT id, target_type, target_id, reporter_id, reason, note, status, created_at, handled_by, handled_at FROM reports;
DROP TABLE reports;
ALTER TABLE reports_new RENAME TO reports;
CREATE INDEX idx_reports_open   ON reports(status, created_at);
CREATE INDEX idx_reports_target ON reports(target_type, target_id, status);
