-- 掲示板の画像（図・イラスト）。実体は R2、ここには場所と縦横だけ。
-- アップロード直後はどのスレッドにも属さず（thread_id = NULL）、本人だけが見られる。
-- スレッドを立てたときに本文で参照している画像が、そのスレッドに結びつく。
-- 結びつかないまま1日たった画像と、削除されたスレッドの画像は、毎日の掃除で R2 からも消す。

CREATE TABLE board_images (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  thread_id     TEXT REFERENCES board_threads(id),
  r2_key        TEXT NOT NULL,
  content_type  TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size          INTEGER NOT NULL,
  width         INTEGER NOT NULL,
  height        INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_board_images_thread ON board_images(thread_id);
CREATE INDEX idx_board_images_user   ON board_images(user_id, created_at DESC);
CREATE INDEX idx_board_images_orphan ON board_images(created_at) WHERE thread_id IS NULL;
