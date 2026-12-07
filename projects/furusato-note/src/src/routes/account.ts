import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import type { AppEnv } from '../types';
import { requireUser, SESSION_COOKIE } from '../auth';
import { bad, now, match, CITY_RE, CITY_CHANGE_INTERVAL, WITHDRAWN_NICKNAME } from '../lib/util';

export const accountRoutes = new Hono<AppEnv>();

// ---- 引っ越し（今住んでいる市の変更） ----------------------------------------
// 過去の投稿は投稿時点の市に残る（posts に市を複製して持っているため）。
// 街を渡り歩いて宣伝するのを防ぐため、変更は30日に1回まで。
accountRoutes.put('/me/city', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const city = match(b.city_code, CITY_RE, '今住んでいる場所');
  if (city === me.city_code) bad('今と同じ場所です');

  const t = now();
  if (me.city_changed_at !== null && t < me.city_changed_at + CITY_CHANGE_INTERVAL) {
    bad('住んでいる場所の変更は30日に1回までです', 429);
  }
  await c.env.DB.prepare('UPDATE users SET city_code = ?, city_changed_at = ? WHERE id = ?')
    .bind(city, t, me.id).run();
  return c.json({ ok: true, city_code: city, city_change_available_at: t + CITY_CHANGE_INTERVAL });
});

// ---- ブロック中のユーザー一覧（解除のため） -----------------------------------
accountRoutes.get('/blocks', async (c) => {
  const me = requireUser(c);
  const { results } = await c.env.DB.prepare(
    `SELECT b.blocked_user_id AS id, u.nickname, b.created_at
       FROM blocks b JOIN users u ON u.id = b.blocked_user_id
      WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 500`,
  ).bind(me.id).all<{ id: string; nickname: string; created_at: number }>();
  return c.json({ items: results });
});

// ---- 退会 -------------------------------------------------------------------
// 書いたもの（タイムラインの投稿・返信、掲示板のスレッド・返信）はすべて非公開にし、反応・ブロックを消す。
// ログイン手段とセッションを消すので、同じ Google アカウントでログインすると新しい人として登録しなおす。
// users の行は通報の記録などから参照されるので残し、ニックネームは「退会したユーザー」に置きかえる。
// 画像はスレッドが消えたものとして、毎日の掃除で R2 から消える。
accountRoutes.delete('/me', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  if (b.confirm !== true) bad('退会の確認ができませんでした');
  const t = now();
  const db = c.env.DB;
  await db.batch([
    // 自分の回答が「解決」に選ばれていたら取り消す
    db.prepare('UPDATE posts SET solved_reply_id = NULL WHERE solved_reply_id IN (SELECT id FROM replies WHERE user_id = ?)').bind(me.id),
    db.prepare('UPDATE board_threads SET solved_reply_id = NULL WHERE solved_reply_id IN (SELECT id FROM board_replies WHERE user_id = ?)').bind(me.id),
    db.prepare('UPDATE replies SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL').bind(t, me.id),
    db.prepare('UPDATE board_replies SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL').bind(t, me.id),
    db.prepare('UPDATE posts SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL').bind(t, me.id),
    db.prepare('UPDATE board_threads SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL').bind(t, me.id),
    // 返信していた投稿・スレッドの返信数を数えなおす
    db.prepare(`UPDATE posts SET reply_count = (SELECT COUNT(*) FROM replies r WHERE r.post_id = posts.id AND r.deleted_at IS NULL)
                 WHERE id IN (SELECT post_id FROM replies WHERE user_id = ?)`).bind(me.id),
    db.prepare(`UPDATE board_threads SET reply_count = (SELECT COUNT(*) FROM board_replies r WHERE r.thread_id = board_threads.id AND r.deleted_at IS NULL)
                 WHERE id IN (SELECT thread_id FROM board_replies WHERE user_id = ?)`).bind(me.id),
    db.prepare('DELETE FROM reactions WHERE user_id = ?').bind(me.id),
    db.prepare('DELETE FROM blocks WHERE user_id = ? OR blocked_user_id = ?').bind(me.id, me.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me.id),
    db.prepare('DELETE FROM auth_identities WHERE user_id = ?').bind(me.id),
    db.prepare('UPDATE users SET nickname = ?, deleted_at = ? WHERE id = ?').bind(WITHDRAWN_NICKNAME, t, me.id),
  ]);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});
