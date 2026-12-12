"""テスト用に `wrangler dev`（ローカル D1）を起動・管理する。

- 既定では src/ の wrangler をテスト専用の一時ディレクトリ（--persist-to）で起動する。
  事前に `cd projects/furusato-note/src && npm ci` が必要。
- 起動済みのサーバーを使うときは環境変数で指定する:
    FURUSATO_BASE_URL=http://localhost:8787
    FURUSATO_DB_PATH=<.wrangler/state/v3/d1/miniflare-D1DatabaseObject/xxxx.sqlite>
  （DB を直接書き換えて「7日後」「管理者」などの前提を作るため、SQLite ファイルも必要）
"""
import atexit
import glob
import os
import shutil
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(HERE, "..", "..", "src"))

# 中身を消すテーブル（d1_migrations は残す）。子テーブルから順に
TABLES = [
    "inquiries", "board_replies", "board_images", "board_threads",
    "reactions", "replies", "post_images", "reports", "blocks", "posts",
    "sessions", "signup_tickets", "auth_identities", "ad_stats_daily", "ads", "users",
]

_server = None


class Server:
    def __init__(self, base_url, db_path, proc=None, tmpdir=None):
        self.base_url = base_url.rstrip("/")
        self.db_path = db_path
        self.proc = proc
        self.tmpdir = tmpdir

    def db(self):
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    def reset(self):
        with self.db() as conn:
            for t in TABLES:
                conn.execute(f"DELETE FROM {t}")
        # 公開ページのキャッシュも空にする（前のシナリオのページが残らないように）
        req = urllib.request.Request(self.base_url + "/auth/dev-cache-reset", data=b"", method="POST")
        with urllib.request.urlopen(req, timeout=30) as r:
            r.read()

    def stop(self):
        if self.proc and self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, signal.SIGTERM)
                self.proc.wait(timeout=10)
            except Exception:  # noqa: BLE001
                try:
                    os.killpg(self.proc.pid, signal.SIGKILL)
                except Exception:  # noqa: BLE001
                    pass
        if self.tmpdir:
            shutil.rmtree(self.tmpdir, ignore_errors=True)


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_ready(url, proc, log_path, timeout=120):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        try:
            with urllib.request.urlopen(url + "/api/me", timeout=2) as r:
                if r.status == 200:
                    return
        except (urllib.error.URLError, ConnectionError, OSError):
            pass
        time.sleep(0.5)
    with open(log_path, encoding="utf-8", errors="replace") as f:
        log = f.read()[-3000:]
    raise RuntimeError(f"wrangler dev が起動しませんでした:\n{log}")


def _start_local():
    wrangler = os.path.join(SRC, "node_modules", ".bin", "wrangler")
    if not os.path.exists(wrangler):
        raise RuntimeError(
            f"wrangler が見つかりません。先に `cd {SRC} && npm ci` を実行してください"
        )
    tmp = tempfile.mkdtemp(prefix="furusato-bdd-")
    persist = os.path.join(tmp, "state")
    log_path = os.path.join(tmp, "wrangler.log")
    env = dict(os.environ, WRANGLER_SEND_METRICS="false", CI="1")

    subprocess.run(
        [wrangler, "d1", "migrations", "apply", "furusato-note-db", "--local", "--persist-to", persist],
        cwd=SRC, env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    db_files = [p for p in glob.glob(os.path.join(persist, "v3", "d1", "*", "*.sqlite"))
                if not p.endswith("metadata.sqlite")]
    if len(db_files) != 1:
        raise RuntimeError(f"D1 の SQLite ファイルが特定できません: {db_files}")

    port = _free_port()
    base = f"http://localhost:{port}"
    log = open(log_path, "w", encoding="utf-8")  # noqa: SIM115 - プロセス終了まで開いておく
    proc = subprocess.Popen(
        [wrangler, "dev", "--port", str(port), "--ip", "127.0.0.1", "--persist-to", persist,
         "--test-scheduled", "--var", "DEV_LOGIN:1", "--var", f"APP_ORIGIN:{base}"],
        cwd=SRC, env=env, stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
        start_new_session=True,
    )
    server = Server(base, db_files[0], proc=proc, tmpdir=tmp)
    atexit.register(server.stop)
    _wait_ready(base, proc, log_path)
    return server


def get_server():
    global _server
    if _server is None:
        base = os.environ.get("FURUSATO_BASE_URL")
        if base:
            db = os.environ.get("FURUSATO_DB_PATH")
            if not db:
                raise RuntimeError("FURUSATO_BASE_URL を使うときは FURUSATO_DB_PATH も指定してください")
            _server = Server(base, db)
        else:
            _server = _start_local()
    return _server
