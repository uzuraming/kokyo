-- 規約への同意・退会・削除依頼（問い合わせ）

-- 利用規約とプライバシーポリシーに同意した日時と版（文面を改めたときに、どの版に同意したかが分かるように）
ALTER TABLE users ADD COLUMN terms_agreed_at INTEGER;
ALTER TABLE users ADD COLUMN terms_version   TEXT;
-- 退会した日時。ログイン手段とセッションは消し、ニックネームは「退会したユーザー」に置きかえる
ALTER TABLE users ADD COLUMN deleted_at      INTEGER;

-- 削除依頼・問い合わせ。書かれた本人がアカウントを持っていないこともあるので、ログインなしで送れる
CREATE TABLE inquiries (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('removal', 'rights', 'other')),  -- 削除依頼 / 権利侵害 / その他
  target_url  TEXT CHECK (target_url IS NULL OR length(target_url) <= 500),  -- 対象のページ
  email       TEXT CHECK (email IS NULL OR length(email) <= 254),            -- 返信先（任意）
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  user_id     TEXT REFERENCES users(id),        -- ログインしていれば
  sender_hash TEXT NOT NULL,                    -- 連投を止めるため。IP アドレスそのものは保存しない（日ごとに変わるハッシュ）
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  handled_by  TEXT REFERENCES users(id),
  handled_at  INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_inquiries_status ON inquiries(status, created_at);
CREATE INDEX idx_inquiries_sender ON inquiries(sender_hash, created_at);
