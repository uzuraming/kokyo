import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireUser } from '../auth';
import { bad, now, uuid, oneOf, REPORT_REASONS, REPORT_TARGETS } from '../lib/util';

export const moderationRoutes = new Hono<AppEnv>();

// 通報：同じ人が同じ対象を2回通報しても1件として扱う
moderationRoutes.post('/reports', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const targetType = oneOf(b.target_type, REPORT_TARGETS, '通報の対象');
  const reason = oneOf(b.reason, REPORT_REASONS, '通報の理由');
  if (typeof b.target_id !== 'string' || b.target_id.length > 64) bad('通報の対象が不正です');
  const note = typeof b.note === 'string' ? b.note.slice(0, 400) : null;

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO reports (id, target_type, target_id, reporter_id, reason, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(uuid(), targetType, b.target_id, me.id, reason, note, now()).run();
  return c.json({ ok: true }, 201);
});

// ブロック：相手の投稿と返信が自分に表示されなくなる
moderationRoutes.post('/blocks', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  if (typeof b.user_id !== 'string' || b.user_id === me.id) bad('ブロックする相手が不正です');
  const exists = await c.env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(b.user_id).first();
  if (!exists) bad('ユーザーが見つかりません', 404);
  await c.env.DB.prepare(
    'INSERT OR IGNORE INTO blocks (user_id, blocked_user_id, created_at) VALUES (?, ?, ?)',
  ).bind(me.id, b.user_id, now()).run();
  return c.json({ ok: true }, 201);
});

moderationRoutes.delete('/blocks/:userId', async (c) => {
  const me = requireUser(c);
  await c.env.DB.prepare('DELETE FROM blocks WHERE user_id = ? AND blocked_user_id = ?')
    .bind(me.id, c.req.param('userId')).run();
  return c.json({ ok: true });
});
