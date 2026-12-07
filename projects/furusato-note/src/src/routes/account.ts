import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireUser } from '../auth';
import { bad, now, match, CITY_RE, CITY_CHANGE_INTERVAL } from '../lib/util';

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
