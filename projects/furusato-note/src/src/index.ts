import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, Env } from './types';
import { authRoutes, loadUser, register, sameOrigin } from './auth';
import { postRoutes } from './routes/posts';
import { moderationRoutes } from './routes/moderation';
import { accountRoutes } from './routes/account';
import { adminRoutes } from './routes/admin';
import { boardRoutes } from './routes/board';
import { pageRoutes } from './pages/routes';
import { imageApi, imageServe, cleanupImages } from './routes/images';
import { now, DAY, CITY_CHANGE_INTERVAL } from './lib/util';

const app = new Hono<AppEnv>();

app.use('*', loadUser);
app.route('/auth', authRoutes);

const api = new Hono<AppEnv>();
api.use('*', sameOrigin);

api.get('/me', (c) => {
  const u = c.get('user');
  if (!u) return c.json({ user: null });
  return c.json({
    user: {
      id: u.id, nickname: u.nickname, hometown_pref: u.hometown_pref,
      city_code: u.city_code, kind: u.kind, role: u.role,
      links_allowed_at: u.created_at + 7 * DAY,
      city_change_available_at: u.city_changed_at === null ? 0 : u.city_changed_at + CITY_CHANGE_INTERVAL,
    },
  });
});
api.post('/register', register);
api.route('/', postRoutes);
api.route('/', moderationRoutes);
api.route('/', accountRoutes);
api.route('/', adminRoutes);
api.route('/', boardRoutes);
api.route('/', imageApi);

app.route('/api', api);
// 検索エンジンに見せる公開ページ（SSR）
app.route('/', pageRoutes);
app.route('/', imageServe);

app.notFound((c) => c.json({ error: '見つかりません' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'サーバーでエラーが起きました' }, 500);
});

export default {
  fetch: app.fetch,

  // 毎日の掃除：期限切れのお得情報を非表示に、期限切れのセッションと登録チケットを削除、
  // 使われなかった画像・削除されたスレッドの画像を R2 から削除
  async scheduled(_event: ScheduledController, env: Env) {
    const t = now();
    await env.DB.batch([
      env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE expires_at IS NOT NULL AND expires_at <= ? AND deleted_at IS NULL').bind(t, t),
      env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(t),
      env.DB.prepare('DELETE FROM signup_tickets WHERE expires_at <= ?').bind(t),
    ]);
    await cleanupImages(env, t);
  },
} satisfies ExportedHandler<Env>;
