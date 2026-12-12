import { Hono, type Context } from 'hono';
import type { AppEnv, User } from '../types';
import { requireUser } from '../auth';
import { bad, now, oneOf } from '../lib/util';
import { removeBoardReply } from './board';
import { purgeThreadPages } from '../lib/pagecache';

// 通報の管理（role = 'admin' のユーザーだけ）
// 管理者は DB で直接 role を変える：
//   UPDATE users SET role = 'admin' WHERE id = '...';

const STATUSES = ['open', 'resolved', 'dismissed'] as const;
const ACTIONS = ['resolve', 'dismiss'] as const;

function requireAdmin(c: Context<AppEnv>): User {
  const me = requireUser(c);
  if (me.role !== 'admin') bad('見つかりません', 404); // 管理機能の存在を一般ユーザーに見せない
  return me;
}

type TargetType = 'post' | 'reply' | 'user' | 'board_thread' | 'board_reply';
type ReportRow = {
  id: string; target_type: TargetType; target_id: string;
  reason: string; note: string | null; status: string; created_at: number;
  handled_at: number | null;
  reporter_id: string; reporter_nickname: string;
  target_body: string | null; target_deleted_at: number | null;
  target_user_id: string | null; target_nickname: string | null; target_user_status: string | null;
  target_post_id: string | null; target_thread_id: string | null; same_target_open: number;
};

/** 対象の投稿者（ユーザーの通報ならその人）を引く表 */
const AUTHOR_TABLE: Record<Exclude<TargetType, 'user'>, string> = {
  post: 'posts', reply: 'replies', board_thread: 'board_threads', board_reply: 'board_replies',
};

export const adminRoutes = new Hono<AppEnv>();

// GET /api/admin/reports?status=open|resolved|dismissed
adminRoutes.get('/admin/reports', async (c) => {
  requireAdmin(c);
  const status = oneOf(c.req.query('status') ?? 'open', STATUSES, 'status');
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.target_type, r.target_id, r.reason, r.note, r.status, r.created_at, r.handled_at,
            r.reporter_id, ru.nickname AS reporter_nickname,
            COALESCE(p.body, rp.body, bt.title || '\n' || bt.body, br.body)            AS target_body,
            COALESCE(p.deleted_at, rp.deleted_at, bt.deleted_at, br.deleted_at)   AS target_deleted_at,
            tu.id AS target_user_id, tu.nickname AS target_nickname, tu.status AS target_user_status,
            COALESCE(p.id, rp.post_id)             AS target_post_id,
            COALESCE(bt.id, br.thread_id)          AS target_thread_id,
            (SELECT COUNT(*) FROM reports o
              WHERE o.target_type = r.target_type AND o.target_id = r.target_id AND o.status = 'open') AS same_target_open
       FROM reports r
       JOIN users ru ON ru.id = r.reporter_id
       LEFT JOIN posts p    ON r.target_type = 'post'  AND p.id = r.target_id
       LEFT JOIN replies rp ON r.target_type = 'reply' AND rp.id = r.target_id
       LEFT JOIN board_threads bt ON r.target_type = 'board_thread' AND bt.id = r.target_id
       LEFT JOIN board_replies br ON r.target_type = 'board_reply'  AND br.id = r.target_id
       LEFT JOIN users tu   ON tu.id = CASE r.target_type
                                         WHEN 'post'  THEN p.user_id
                                         WHEN 'reply' THEN rp.user_id
                                         WHEN 'board_thread' THEN bt.user_id
                                         WHEN 'board_reply'  THEN br.user_id
                                         ELSE r.target_id END
      WHERE r.status = ?
      ORDER BY r.created_at ${status === 'open' ? 'ASC' : 'DESC'}
      LIMIT 100`,
  ).bind(status).all<ReportRow>();

  return c.json({
    items: results.map((r) => ({
      id: r.id,
      target: {
        type: r.target_type,
        id: r.target_id,
        post_id: r.target_post_id,
        // 対象を開く URL（タイムラインの投稿はアプリ内、掲示板は公開ページ）
        url: r.target_post_id ? `/app/posts/${r.target_post_id}` : r.target_thread_id ? `/t/${r.target_thread_id}` : null,
        body: r.target_body,
        removed: r.target_deleted_at !== null,
        user: r.target_user_id
          ? { id: r.target_user_id, nickname: r.target_nickname, status: r.target_user_status }
          : null,
      },
      reason: r.reason,
      note: r.note,
      status: r.status,
      reporter: { id: r.reporter_id, nickname: r.reporter_nickname },
      same_target_open: r.same_target_open,
      created_at: r.created_at,
      handled_at: r.handled_at,
    })),
  });
});

// POST /api/admin/reports/:id { action: resolve|dismiss, remove_content?, suspend_user? }
// 同じ対象への未処理の通報は、まとめて同じ結果にする
adminRoutes.post('/admin/reports/:id', async (c) => {
  const me = requireAdmin(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const action = oneOf(b.action, ACTIONS, '処理');
  const removeContent = b.remove_content === true;
  const suspendUser = b.suspend_user === true;
  if (action === 'dismiss' && (removeContent || suspendUser)) bad('却下するときは削除・停止はできません');

  const db = c.env.DB;
  const report = await db.prepare('SELECT target_type, target_id, status FROM reports WHERE id = ?')
    .bind(c.req.param('id')).first<{ target_type: TargetType; target_id: string; status: string }>();
  if (!report) bad('通報が見つかりません', 404);
  if (report.status !== 'open') bad('この通報は処理済みです', 409);

  const t = now();
  const stmts: D1PreparedStatement[] = [];
  const purgeThreads: string[] = []; // 公開ページのキャッシュを消すスレッド

  if (removeContent) {
    if (report.target_type === 'post') {
      stmts.push(db.prepare('UPDATE posts SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').bind(t, report.target_id));
    } else if (report.target_type === 'reply') {
      const r = await db.prepare('SELECT post_id FROM replies WHERE id = ? AND deleted_at IS NULL')
        .bind(report.target_id).first<{ post_id: string }>();
      if (r) {
        stmts.push(
          db.prepare('UPDATE replies SET deleted_at = ? WHERE id = ?').bind(t, report.target_id),
          db.prepare('UPDATE posts SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?').bind(r.post_id),
          db.prepare('UPDATE posts SET solved_reply_id = NULL WHERE id = ? AND solved_reply_id = ?').bind(r.post_id, report.target_id),
        );
      }
    } else if (report.target_type === 'board_thread') {
      stmts.push(db.prepare('UPDATE board_threads SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').bind(t, report.target_id));
      purgeThreads.push(report.target_id);
    } else if (report.target_type === 'board_reply') {
      const r = await db.prepare('SELECT thread_id FROM board_replies WHERE id = ? AND deleted_at IS NULL')
        .bind(report.target_id).first<{ thread_id: string }>();
      if (r) {
        stmts.push(...removeBoardReply(db, report.target_id, r.thread_id));
        purgeThreads.push(r.thread_id);
      }
    } else {
      bad('ユーザーの通報では、投稿の削除ではなく利用停止を選んでください');
    }
  }

  if (suspendUser) {
    let userId: string | null = null;
    if (report.target_type === 'user') userId = report.target_id;
    else {
      const table = AUTHOR_TABLE[report.target_type];
      const row = await db.prepare(`SELECT user_id FROM ${table} WHERE id = ?`).bind(report.target_id).first<{ user_id: string }>();
      userId = row?.user_id ?? null;
    }
    if (!userId) bad('対象のユーザーが見つかりません', 404);
    if (userId === me.id) bad('自分は利用停止にできません');
    const target = await db.prepare('SELECT role FROM users WHERE id = ?').bind(userId).first<{ role: string }>();
    if (!target) bad('対象のユーザーが見つかりません', 404);
    if (target.role === 'admin') bad('管理者は利用停止にできません', 403);
    stmts.push(
      db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").bind(userId),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    );
  }

  stmts.push(
    db.prepare(
      `UPDATE reports SET status = ?, handled_by = ?, handled_at = ?
        WHERE target_type = ? AND target_id = ? AND status = 'open'`,
    ).bind(action === 'resolve' ? 'resolved' : 'dismissed', me.id, t, report.target_type, report.target_id),
  );
  await db.batch(stmts);
  await purgeThreadPages(c, purgeThreads);
  return c.json({ ok: true });
});

// 利用停止の解除
adminRoutes.post('/admin/users/:id/reinstate', async (c) => {
  requireAdmin(c);
  const res = await c.env.DB.prepare("UPDATE users SET status = 'active' WHERE id = ? AND status = 'suspended'")
    .bind(c.req.param('id')).run();
  if (!res.meta.changes) bad('利用停止中のユーザーが見つかりません', 404);
  return c.json({ ok: true });
});

// ---- 削除依頼・問い合わせ --------------------------------------------------------
// 送ってもらう窓口は公開ページ /contact。返事はメール（送り主が書いた場合）で運営から送る

adminRoutes.get('/admin/inquiries', async (c) => {
  requireAdmin(c);
  const status = oneOf(c.req.query('status') ?? 'open', ['open', 'done'] as const, '状態');
  const { results } = await c.env.DB.prepare(
    `SELECT q.id, q.kind, q.target_url, q.email, q.body, q.status, q.created_at, q.handled_at,
            u.nickname AS sender_nickname, h.nickname AS handled_by_nickname
       FROM inquiries q
       LEFT JOIN users u ON u.id = q.user_id
       LEFT JOIN users h ON h.id = q.handled_by
      WHERE q.status = ?
      ORDER BY q.created_at ${status === 'open' ? 'ASC' : 'DESC'} LIMIT 100`,
  ).bind(status).all();
  return c.json({ items: results });
});

adminRoutes.post('/admin/inquiries/:id', async (c) => {
  const me = requireAdmin(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const status = oneOf(b.status, ['open', 'done'] as const, '状態');
  const res = await c.env.DB.prepare('UPDATE inquiries SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?')
    .bind(status, status === 'done' ? me.id : null, status === 'done' ? now() : null, c.req.param('id')).run();
  if (!res.meta.changes) bad('問い合わせが見つかりません', 404);
  return c.json({ ok: true });
});
