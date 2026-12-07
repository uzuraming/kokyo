-- 引っ越し（居住地変更）と通報の管理

-- 最後に居住地を変更した日時。変更は30日に1回まで（初回は登録日から数えない）
ALTER TABLE users ADD COLUMN city_changed_at INTEGER;

-- 通報を処理した管理者と日時
ALTER TABLE reports ADD COLUMN handled_by TEXT REFERENCES users(id);
ALTER TABLE reports ADD COLUMN handled_at INTEGER;

-- 対象ごとに通報をまとめて処理するため
CREATE INDEX idx_reports_target ON reports(target_type, target_id, status);
