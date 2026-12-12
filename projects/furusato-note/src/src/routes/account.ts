import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import type { AppEnv } from '../types';
import { requireUser, SESSION_COOKIE } from '../auth';
import { purgeThreadPages } from '../lib/pagecache';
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
// 書いたもの（タイムラインの投稿・返信、掲示板のスレッド・返信）は残し、投稿者は「退会したユーザー」と表示する
// （ほかの人の役に立っている回答を消さないため。消したいものは退会前に自分で削除するか、削除依頼を送ってもらう）。
// ログイン手段とセッションを消すので、同じ Google アカウントでログインすると新しい人として登録しなおす。
// 自分がつけた反応と、自分がしていたブロックは消す（ほかの人が自分をブロックした記録は残す）。
accountRoutes.delete('/me', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  if (b.confirm !== true) bad('退会の確認ができませんでした');
  const t = now();
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM reactions WHERE user_id = ?').bind(me.id),
    db.prepare('DELETE FROM blocks WHERE user_id = ?').bind(me.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me.id),
    db.prepare('DELETE FROM auth_identities WHERE user_id = ?').bind(me.id),
    db.prepare('UPDATE users SET nickname = ?, deleted_at = ? WHERE id = ?').bind(WITHDRAWN_NICKNAME, t, me.id),
  ]);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  // 名前が「退会したユーザー」に変わるので、書いていたスレッドのページのキャッシュを消す（多い場合は残りは時間切れを待つ）
  const { results } = await db.prepare(
    `SELECT id FROM board_threads WHERE user_id = ? AND deleted_at IS NULL
     UNION SELECT thread_id FROM board_replies WHERE user_id = ? AND deleted_at IS NULL LIMIT 100`,
  ).bind(me.id, me.id).all<{ id: string }>();
  await purgeThreadPages(c, results.map((r) => r.id));
  return c.json({ ok: true });
});
