import { Hono } from 'hono';
import type { AppEnv, User } from '../types';
import { requireUser } from '../auth';
import {
  bad, now, DAY, uuid, text, oneOf, hasLink, parseCursor,
  KINDS, POST_TYPES, AUDIENCES, CATEGORIES, REACTIONS,
} from '../lib/util';

const PAGE = 20;
const POSTS_PER_HOUR = 10;
const LINK_WAIT = 7 * DAY;

type PostRow = {
  id: string; author_id: string; nickname: string; author_kind: string;
  type: string; audience: string; city_code: string; hometown_pref: string;
  body: string; category: string | null; expires_at: number | null;
  solved_reply_id: string | null; reply_count: number; created_at: number;
  my_wakaru: number; my_otsukare: number;
};

const POST_COLUMNS = `
  p.id, p.user_id AS author_id, u.nickname, CASE WHEN u.deleted_at IS NULL THEN p.author_kind ELSE '' END AS author_kind, p.type, p.audience,
  p.city_code, p.hometown_pref, p.body, p.category, p.expires_at,
  p.solved_reply_id, p.reply_count, p.created_at,
  EXISTS(SELECT 1 FROM reactions r WHERE r.post_id = p.id AND r.user_id = ? AND r.kind = 'wakaru')   AS my_wakaru,
  EXISTS(SELECT 1 FROM reactions r WHERE r.post_id = p.id AND r.user_id = ? AND r.kind = 'otsukare') AS my_otsukare`;

const NOT_BLOCKED = 'p.user_id NOT IN (SELECT blocked_user_id FROM blocks WHERE user_id = ?)';

function toPost(r: PostRow, me: User) {
  return {
    id: r.id,
    author: { id: r.author_id, nickname: r.nickname, kind: r.author_kind },
    type: r.type,
    audience: r.audience,
    body: r.body,
    category: r.category,
    expires_at: r.expires_at,
    solved: r.solved_reply_id !== null,
    solved_reply_id: r.solved_reply_id,
    reply_count: r.reply_count,
    created_at: r.created_at,
    reacted: { wakaru: r.my_wakaru === 1, otsukare: r.my_otsukare === 1 },
    mine: r.author_id === me.id,
  };
}

function page<T extends { created_at: number; id: string }>(rows: T[]) {
  const more = rows.length > PAGE;
  const items = more ? rows.slice(0, PAGE) : rows;
  const last = items[items.length - 1];
  return { items, next_cursor: more && last ? `${last.created_at}_${last.id}` : null };
}

function cursorClause(cursor: string | undefined, binds: unknown[]): string {
  const cur = parseCursor(cursor);
  if (!cur) return '';
  binds.push(cur.t, cur.t, cur.id);
  return ' AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))';
}

/** 自分に見える投稿だけを返す（同じ街向けなら同じ市、同郷向けなら同じ出身県。期限切れのお得情報は掃除前でも見せない） */
async function loadVisiblePost(db: D1Database, me: User, id: string) {
  const row = await db.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.id = ? AND p.deleted_at IS NULL AND ${NOT_BLOCKED}
        AND (p.expires_at IS NULL OR p.expires_at > ?)`,
  ).bind(me.id, me.id, id, me.id, now()).first<PostRow>();
  if (!row) bad('投稿が見つかりません', 404);
  const visible = row.audience === 'city' ? row.city_code === me.city_code : row.hometown_pref === me.hometown_pref;
  if (!visible) bad('投稿が見つかりません', 404);
  return row;
}

function checkLink(me: User, body: string) {
  if (hasLink(body) && now() < me.created_at + LINK_WAIT) {
    bad('外部サイトへのリンクは、登録から7日たつと貼れるようになります');
  }
}

/** 'YYYY-MM-DD'（日本時間のその日の終わりまで有効）を UNIX 秒に */
function endOfDayJst(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) bad('期限を入力してください');
  const [y, m, d] = value.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d, 15, 0, 0) / 1000; // 翌日 0:00 JST = 当日 15:00 UTC
  if (Number.isNaN(t) || t <= now()) bad('期限は今日以降の日付にしてください');
  if (t > now() + 90 * DAY) bad('期限は90日以内にしてください');
  return t;
}

export const postRoutes = new Hono<AppEnv>();

// ---- タイムライン ---------------------------------------------------------
// GET /api/feed?scope=city|hometown&kind=migrant|student&cursor=...
postRoutes.get('/feed', async (c) => {
  const me = requireUser(c);
  const scope = oneOf(c.req.query('scope') ?? 'city', AUDIENCES, 'scope');
  const kindQ = c.req.query('kind');

  const binds: unknown[] = [me.id, me.id];
  let sql = `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
    WHERE p.audience = ? AND ${scope === 'city' ? 'p.city_code' : 'p.hometown_pref'} = ?
      AND p.deleted_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > ?)`;
  binds.push(scope, scope === 'city' ? me.city_code : me.hometown_pref, now());
  if (kindQ) {
    sql += ' AND p.author_kind = ?';
    binds.push(oneOf(kindQ, KINDS, 'kind'));
  }
  sql += cursorClause(c.req.query('cursor'), binds);
  sql += ` AND ${NOT_BLOCKED} ORDER BY p.created_at DESC, p.id DESC LIMIT ?`;
  binds.push(me.id, PAGE + 1);

  const { results } = await c.env.DB.prepare(sql).bind(...binds).all<PostRow>();
  const { items, next_cursor } = page(results);
  return c.json({ items: items.map((r) => toPost(r, me)), next_cursor });
});

// ---- 困りごと一覧（同じ街向けの困りごと） ------------------------------------
// GET /api/issues?status=open|solved&category=snow&cursor=...
postRoutes.get('/issues', async (c) => {
  const me = requireUser(c);
  const binds: unknown[] = [me.id, me.id];
  let sql = `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
    WHERE p.type = 'issue' AND p.city_code = ? AND p.audience = 'city' AND p.deleted_at IS NULL`;
  binds.push(me.city_code);

  const category = c.req.query('category');
  if (category) {
    sql += ' AND p.category = ?';
    binds.push(oneOf(category, CATEGORIES, 'category'));
  }
  const status = c.req.query('status');
  if (status === 'open') sql += ' AND p.solved_reply_id IS NULL';
  else if (status === 'solved') sql += ' AND p.solved_reply_id IS NOT NULL';
  else if (status) bad('status が不正です');

  sql += cursorClause(c.req.query('cursor'), binds);
  sql += ` AND ${NOT_BLOCKED} ORDER BY p.created_at DESC, p.id DESC LIMIT ?`;
  binds.push(me.id, PAGE + 1);

  const { results } = await c.env.DB.prepare(sql).bind(...binds).all<PostRow>();
  const { items, next_cursor } = page(results);
  return c.json({ items: items.map((r) => toPost(r, me)), next_cursor });
});

// ---- 投稿する ------------------------------------------------------------
postRoutes.post('/posts', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const type = oneOf(b.type, POST_TYPES, '投稿の種類');
  const audience = oneOf(b.audience, AUDIENCES, '届け先');
  const body = text(b.body, '本文', 400);
  checkLink(me, body);

  const category = type === 'issue' ? oneOf(b.category, CATEGORIES, 'カテゴリ') : null;
  const expiresAt = type === 'deal' ? endOfDayJst(b.expires_on) : null;

  // 公開掲示板のスレッドと合わせて数える
  const recent = await c.env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM posts WHERE user_id = ?1 AND created_at > ?2)
          + (SELECT COUNT(*) FROM board_threads WHERE user_id = ?1 AND created_at > ?2) AS n`,
  ).bind(me.id, now() - 3600).first<{ n: number }>();
  if ((recent?.n ?? 0) >= POSTS_PER_HOUR) bad('短時間に投稿しすぎです。しばらくしてからもう一度お試しください', 429);

  const id = uuid();
  await c.env.DB.prepare(
    `INSERT INTO posts (id, user_id, type, audience, city_code, hometown_pref, author_kind,
                        body, category, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, me.id, type, audience, me.city_code, me.hometown_pref, me.kind,
    body, category, expiresAt, now()).run();

  return c.json({ id }, 201);
});

// ---- 投稿の詳細（返信つき） -------------------------------------------------
postRoutes.get('/posts/:id', async (c) => {
  const me = requireUser(c);
  const post = await loadVisiblePost(c.env.DB, me, c.req.param('id'));
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.user_id AS author_id, u.nickname, CASE WHEN u.deleted_at IS NULL THEN u.kind ELSE '' END AS author_kind, r.body, r.created_at
       FROM replies r JOIN users u ON u.id = r.user_id
      WHERE r.post_id = ? AND r.deleted_at IS NULL
        AND r.user_id NOT IN (SELECT blocked_user_id FROM blocks WHERE user_id = ?)
      ORDER BY r.created_at ASC LIMIT 200`,
  ).bind(post.id, me.id).all<{ id: string; author_id: string; nickname: string; author_kind: string; body: string; created_at: number }>();

  const replies = results.map((r) => ({
    id: r.id,
    author: { id: r.author_id, nickname: r.nickname, kind: r.author_kind },
    body: r.body,
    created_at: r.created_at,
    is_solution: r.id === post.solved_reply_id,
    mine: r.author_id === me.id,
  }));
  // 解決につながった回答を先頭に
  replies.sort((a, b) => Number(b.is_solution) - Number(a.is_solution));
  return c.json({ post: toPost(post, me), replies });
});

postRoutes.delete('/posts/:id', async (c) => {
  const me = requireUser(c);
  const res = await c.env.DB.prepare(
    'UPDATE posts SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).bind(now(), c.req.param('id'), me.id).run();
  if (!res.meta.changes) bad('投稿が見つかりません', 404);
  return c.json({ ok: true });
});

// ---- 返信 ---------------------------------------------------------------
postRoutes.post('/posts/:id/replies', async (c) => {
  const me = requireUser(c);
  const post = await loadVisiblePost(c.env.DB, me, c.req.param('id'));
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const body = text(b.body, '返信', 400);
  checkLink(me, body);

  const id = uuid();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO replies (id, post_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, post.id, me.id, body, now()),
    c.env.DB.prepare('UPDATE posts SET reply_count = reply_count + 1 WHERE id = ?').bind(post.id),
  ]);
  return c.json({ id }, 201);
});

postRoutes.delete('/replies/:id', async (c) => {
  const me = requireUser(c);
  const r = await c.env.DB.prepare(
    'SELECT post_id FROM replies WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).bind(c.req.param('id'), me.id).first<{ post_id: string }>();
  if (!r) bad('返信が見つかりません', 404);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE replies SET deleted_at = ? WHERE id = ?').bind(now(), c.req.param('id')),
    c.env.DB.prepare('UPDATE posts SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?').bind(r.post_id),
    // 解決済みに選ばれていた回答なら、解決を取り消す
    c.env.DB.prepare('UPDATE posts SET solved_reply_id = NULL WHERE id = ? AND solved_reply_id = ?')
      .bind(r.post_id, c.req.param('id')),
  ]);
  return c.json({ ok: true });
});

// ---- 困りごとを「解決した」にする（質問者だけ） ---------------------------------
postRoutes.post('/posts/:id/solve', async (c) => {
  const me = requireUser(c);
  const post = await loadVisiblePost(c.env.DB, me, c.req.param('id'));
  if (post.type !== 'issue' || post.author_id !== me.id) bad('この操作はできません', 403);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));

  if (b.reply_id === null) {
    await c.env.DB.prepare('UPDATE posts SET solved_reply_id = NULL WHERE id = ?').bind(post.id).run();
    return c.json({ ok: true });
  }
  const reply = await c.env.DB.prepare(
    'SELECT id FROM replies WHERE id = ? AND post_id = ? AND deleted_at IS NULL',
  ).bind(String(b.reply_id), post.id).first();
  if (!reply) bad('回答が見つかりません', 404);
  await c.env.DB.prepare('UPDATE posts SET solved_reply_id = ? WHERE id = ?').bind(String(b.reply_id), post.id).run();
  return c.json({ ok: true });
});

// ---- 反応（わかる / おつかれ） -----------------------------------------------
postRoutes.put('/posts/:id/reactions/:kind', async (c) => {
  const me = requireUser(c);
  const kind = oneOf(c.req.param('kind'), REACTIONS, '反応');
  const post = await loadVisiblePost(c.env.DB, me, c.req.param('id'));
  await c.env.DB.prepare(
    'INSERT OR IGNORE INTO reactions (post_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)',
  ).bind(post.id, me.id, kind, now()).run();
  return c.json({ ok: true });
});

postRoutes.delete('/posts/:id/reactions/:kind', async (c) => {
  const me = requireUser(c);
  const kind = oneOf(c.req.param('kind'), REACTIONS, '反応');
  await c.env.DB.prepare('DELETE FROM reactions WHERE post_id = ? AND user_id = ? AND kind = ?')
    .bind(c.req.param('id'), me.id, kind).run();
  return c.json({ ok: true });
});
