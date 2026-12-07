import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppEnv, User } from './types';
import {
  bad, now, DAY, uuid, randomToken, sha256hex, TERMS_VERSION,
  text, match, oneOf, PREF_RE, CITY_RE, KINDS,
} from './lib/util';

export const SESSION_COOKIE = 'sid';
const SIGNUP_COOKIE = 'signup';
const STATE_COOKIE = 'oauth_state';
const NEXT_COOKIE = 'next';
const SESSION_TTL = 30 * DAY;
const SIGNUP_TTL = 30 * 60;

const isSecure = (c: Context<AppEnv>) => !c.env.APP_ORIGIN.startsWith('http://localhost');

function putCookie(c: Context<AppEnv>, name: string, value: string, maxAge: number) {
  setCookie(c, name, value, {
    path: '/', httpOnly: true, sameSite: 'Lax', secure: isSecure(c), maxAge,
  });
}

// ---- セッション -------------------------------------------------------

/** Cookie のセッションからユーザーを読み、c.var.user に入れる（未ログインなら null） */
export const loadUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('user', null);
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const user = await c.env.DB.prepare(
      `SELECT u.id, u.nickname, u.hometown_pref, u.city_code, u.kind, u.role, u.status, u.created_at, u.city_changed_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.expires_at > ? AND u.status = 'active' AND u.deleted_at IS NULL`,
    ).bind(await sha256hex(token), now()).first<User>();
    c.set('user', user ?? null);
  }
  await next();
};

/** ログイン必須 */
export function requireUser(c: Context<AppEnv>): User {
  const u = c.get('user');
  if (!u) bad('ログインしてください', 401);
  return u;
}

/** 書き込み系リクエストは自分のサイトからのものだけ受け付ける（CSRF 対策） */
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    if (c.req.header('Origin') !== c.env.APP_ORIGIN) bad('不正なリクエストです', 403);
  }
  await next();
};

/** ログイン後に戻る先。自分のサイト内のパスだけ受け付ける（オープンリダイレクト対策） */
export function safeNext(v: string | undefined | null): string | null {
  if (!v || v.length > 300 || !v.startsWith('/') || v.startsWith('//') || v.startsWith('/\\')) return null;
  return v;
}

function rememberNext(c: Context<AppEnv>) {
  const next = safeNext(c.req.query('next'));
  if (next) putCookie(c, NEXT_COOKIE, next, SIGNUP_TTL);
}

function takeNext(c: Context<AppEnv>): string | null {
  const next = safeNext(getCookie(c, NEXT_COOKIE));
  deleteCookie(c, NEXT_COOKIE, { path: '/' });
  return next;
}

async function startSession(c: Context<AppEnv>, userId: string) {
  const token = randomToken();
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256hex(token), userId, now() + SESSION_TTL).run();
  putCookie(c, SESSION_COOKIE, token, SESSION_TTL);
}

/** 外部ログインが済んだあとの共通処理：既存ユーザーならログイン、新規なら登録画面へ */
async function finishLogin(c: Context<AppEnv>, provider: 'google', sub: string) {
  const found = await c.env.DB.prepare(
    `SELECT u.id FROM auth_identities a JOIN users u ON u.id = a.user_id
      WHERE a.provider = ? AND a.provider_sub = ? AND u.status = 'active'`,
  ).bind(provider, sub).first<{ id: string }>();

  if (found) {
    await startSession(c, found.id);
    return c.redirect(takeNext(c) ?? '/app');
  }
  const ticket = randomToken();
  await c.env.DB.prepare(
    'INSERT INTO signup_tickets (id, provider, provider_sub, expires_at) VALUES (?, ?, ?, ?)',
  ).bind(await sha256hex(ticket), provider, sub, now() + SIGNUP_TTL).run();
  putCookie(c, SIGNUP_COOKIE, ticket, SIGNUP_TTL);
  return c.redirect('/app/register'); // 戻り先（next）は登録が終わるまで持ち越す
}

// ---- ルート ---------------------------------------------------------

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/google', (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) bad('Google ログインが設定されていません', 404);
  const state = randomToken();
  putCookie(c, STATE_COOKIE, state, 10 * 60);
  rememberNext(c);
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${c.env.APP_ORIGIN}/auth/google/callback`,
    response_type: 'code',
    scope: 'openid',
    state,
    prompt: 'select_account',
  });
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

authRoutes.get('/google/callback', async (c) => {
  const state = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: '/' });
  const code = c.req.query('code');
  if (!state || state !== c.req.query('state') || !code) bad('ログインをやり直してください');

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID!,
      client_secret: c.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${c.env.APP_ORIGIN}/auth/google/callback`,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) bad('Google ログインに失敗しました');
  const { access_token } = await tokenRes.json<{ access_token: string }>();

  // トークンは Google から TLS で直接受け取ったものなので、userinfo で sub を確認する
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!infoRes.ok) bad('Google ログインに失敗しました');
  const { sub } = await infoRes.json<{ sub: string }>();
  if (!sub) bad('Google ログインに失敗しました');

  return finishLogin(c, 'google', sub);
});

/** 開発用ログイン（DEV_LOGIN=1 のときだけ有効。本番では必ず 0） */
authRoutes.get('/dev-login', async (c) => {
  if (c.env.DEV_LOGIN !== '1') bad('見つかりません', 404);
  const name = c.req.query('as') ?? 'dev';
  rememberNext(c);
  return finishLogin(c, 'google', `dev:${name}`);
});

authRoutes.post('/logout', sameOrigin, async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256hex(token)).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

// ---- プロフィール登録（/api/register） ----------------------------------

export async function register(c: Context<AppEnv>) {
  const ticket = getCookie(c, SIGNUP_COOKIE);
  if (!ticket) bad('ログインからやり直してください', 401);
  const t = await c.env.DB.prepare(
    'SELECT provider, provider_sub FROM signup_tickets WHERE id = ? AND expires_at > ?',
  ).bind(await sha256hex(ticket), now()).first<{ provider: string; provider_sub: string }>();
  if (!t) bad('ログインからやり直してください', 401);

  const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const nickname = text(body.nickname, 'ニックネーム', 20);
  const hometown = match(body.hometown_pref, PREF_RE, '出身地');
  const city = match(body.city_code, CITY_RE, '今住んでいる場所');
  const kind = oneOf(body.kind, KINDS, '区分');
  if (body.is_adult !== true) bad('18歳以上の方のみ登録できます');
  if (body.agree_terms !== true) bad('利用規約とプライバシーポリシーへの同意が必要です');

  const id = uuid();
  const ts = now();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users (id, nickname, hometown_pref, city_code, kind, is_adult, created_at, terms_agreed_at, terms_version)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ).bind(id, nickname, hometown, city, kind, ts, ts, TERMS_VERSION),
      c.env.DB.prepare(
        'INSERT INTO auth_identities (provider, provider_sub, user_id, created_at) VALUES (?, ?, ?, ?)',
      ).bind(t.provider, t.provider_sub, id, ts),
      c.env.DB.prepare('DELETE FROM signup_tickets WHERE id = ?').bind(await sha256hex(ticket)),
    ]);
  } catch {
    bad('このアカウントはすでに登録されています', 409);
  }
  deleteCookie(c, SIGNUP_COOKIE, { path: '/' });
  await startSession(c, id);
  return c.json({ id, nickname, hometown_pref: hometown, city_code: city, kind, next: takeNext(c) }, 201);
}
