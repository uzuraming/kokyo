import { Hono } from 'hono';
import type { AppEnv, User } from '../types';
import { requireUser } from '../auth';
import { bad, now, uuid, text, oneOf, hasLink, DAY } from '../lib/util';
import { originFromSlug, PREF_BY_SLUG, validBoard } from '../lib/geo';
import { imageIdsIn, renderMarkdown, type ImageInfo } from '../lib/markdown';

// 公開掲示板の書き込み API（読むのは SSR の公開ページ）。書けるのはログインした人だけ。
// 管理者は初期データを入れるため、連投・リンクの制限を受けない（画面には「運営」と出る）。

export const BOARD_KINDS = ['question', 'talk'] as const;
const THREADS_PER_HOUR = 10;   // タイムラインの投稿と合わせて数える
const REPLIES_PER_HOUR = 30;
const LINK_WAIT = 7 * DAY;
export const THREAD_BODY_MAX = 10000;
export const REPLY_BODY_MAX = 2000;
export const IMAGES_PER_THREAD = 10;

const isAdmin = (u: User) => u.role === 'admin';

function checkLink(me: User, ...texts: string[]) {
  if (isAdmin(me)) return;
  if (texts.some(hasLink) && now() < me.created_at + LINK_WAIT) {
    bad('外部サイトへのリンクは、登録から7日たつと貼れるようになります');
  }
}

type ThreadRow = {
  id: string; user_id: string; kind: string; solved_reply_id: string | null;
};

async function loadThread(db: D1Database, id: string) {
  const t = await db.prepare(
    'SELECT id, user_id, kind, solved_reply_id FROM board_threads WHERE id = ? AND deleted_at IS NULL',
  ).bind(id).first<ThreadRow>();
  if (!t) bad('スレッドが見つかりません', 404);
  return t;
}

export const boardRoutes = new Hono<AppEnv>();

// POST /api/board/threads { origin, to, kind, title, body }
//   origin: 出身の地域 or 都道府県の slug（例: shikoku / kochi）、to: 住んでいる都道府県の slug
boardRoutes.post('/board/threads', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const origin = typeof b.origin === 'string' ? originFromSlug(b.origin) : null;
  const to = typeof b.to === 'string' ? PREF_BY_SLUG.get(b.to) : undefined;
  if (!origin || !to || !validBoard(origin, to)) bad('掲示板が不正です');
  const kind = oneOf(b.kind, BOARD_KINDS, '種類');
  const title = text(b.title, 'タイトル', 60);
  const body = text(b.body, '本文', THREAD_BODY_MAX);
  checkLink(me, title, body);

  // 本文で使う画像は、自分がアップロードしてまだどこにも使っていないものだけ
  const imageIds = imageIdsIn(body);
  if (imageIds.length > IMAGES_PER_THREAD) bad(`画像は1つの投稿に${IMAGES_PER_THREAD}枚までです`);
  if (imageIds.length) {
    const { results } = await c.env.DB.prepare(
      `SELECT id FROM board_images WHERE user_id = ? AND thread_id IS NULL AND id IN (${imageIds.map(() => '?').join(',')})`,
    ).bind(me.id, ...imageIds).all<{ id: string }>();
    if (results.length !== imageIds.length) bad('使えない画像が含まれています。画像をもう一度アップロードしてください');
  }

  if (!isAdmin(me)) {
    const since = now() - 3600;
    const recent = await c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM posts WHERE user_id = ?1 AND created_at > ?2)
            + (SELECT COUNT(*) FROM board_threads WHERE user_id = ?1 AND created_at > ?2) AS n`,
    ).bind(me.id, since).first<{ n: number }>();
    if ((recent?.n ?? 0) >= THREADS_PER_HOUR) bad('短時間に投稿しすぎです。しばらくしてからもう一度お試しください', 429);
  }

  const id = uuid();
  const t = now();
  const db = c.env.DB;
  await db.batch([
    db.prepare(
      `INSERT INTO board_threads (id, user_id, origin_region, origin_pref, residence_pref, kind, title, body,
                                  last_activity_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, me.id, origin.region.slug, origin.type === 'pref' ? origin.pref.code : null, to.code,
      kind, title, body, t, t),
    ...imageIds.map((imageId) =>
      db.prepare('UPDATE board_images SET thread_id = ? WHERE id = ? AND user_id = ? AND thread_id IS NULL').bind(id, imageId, me.id)),
  ]);
  return c.json({ id, url: `/t/${id}` }, 201);
});

boardRoutes.delete('/board/threads/:id', async (c) => {
  const me = requireUser(c);
  const res = await c.env.DB.prepare(
    'UPDATE board_threads SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).bind(now(), c.req.param('id'), me.id).run();
  if (!res.meta.changes) bad('スレッドが見つかりません', 404);
  return c.json({ ok: true });
});

boardRoutes.post('/board/threads/:id/replies', async (c) => {
  const me = requireUser(c);
  const thread = await loadThread(c.env.DB, c.req.param('id'));
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const body = text(b.body, '返信', REPLY_BODY_MAX);
  checkLink(me, body);

  if (!isAdmin(me)) {
    const recent = await c.env.DB.prepare(
      'SELECT COUNT(*) AS n FROM board_replies WHERE user_id = ? AND created_at > ?',
    ).bind(me.id, now() - 3600).first<{ n: number }>();
    if ((recent?.n ?? 0) >= REPLIES_PER_HOUR) bad('短時間に返信しすぎです。しばらくしてからもう一度お試しください', 429);
  }

  const id = uuid();
  const t = now();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO board_replies (id, thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, thread.id, me.id, body, t),
    c.env.DB.prepare('UPDATE board_threads SET reply_count = reply_count + 1, last_activity_at = ? WHERE id = ?')
      .bind(t, thread.id),
  ]);
  return c.json({ id }, 201);
});

boardRoutes.delete('/board/replies/:id', async (c) => {
  const me = requireUser(c);
  const r = await c.env.DB.prepare(
    'SELECT thread_id FROM board_replies WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).bind(c.req.param('id'), me.id).first<{ thread_id: string }>();
  if (!r) bad('返信が見つかりません', 404);
  await c.env.DB.batch(removeBoardReply(c.env.DB, c.req.param('id'), r.thread_id));
  return c.json({ ok: true });
});

/** 返信の削除（本人・管理者共通）：件数を減らし、解決に選ばれていたら取り消す */
export function removeBoardReply(db: D1Database, replyId: string, threadId: string) {
  return [
    db.prepare('UPDATE board_replies SET deleted_at = ? WHERE id = ?').bind(now(), replyId),
    db.prepare('UPDATE board_threads SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?').bind(threadId),
    db.prepare('UPDATE board_threads SET solved_reply_id = NULL WHERE id = ? AND solved_reply_id = ?').bind(threadId, replyId),
  ];
}

// 質問を「解決した」にする（質問者だけ）。reply_id: null で取り消し
boardRoutes.post('/board/threads/:id/solve', async (c) => {
  const me = requireUser(c);
  const thread = await loadThread(c.env.DB, c.req.param('id'));
  if (thread.kind !== 'question' || thread.user_id !== me.id) bad('この操作はできません', 403);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  if (b.reply_id === null) {
    await c.env.DB.prepare('UPDATE board_threads SET solved_reply_id = NULL WHERE id = ?').bind(thread.id).run();
    return c.json({ ok: true });
  }
  const reply = await c.env.DB.prepare(
    'SELECT id FROM board_replies WHERE id = ? AND thread_id = ? AND deleted_at IS NULL',
  ).bind(String(b.reply_id), thread.id).first();
  if (!reply) bad('回答が見つかりません', 404);
  await c.env.DB.prepare('UPDATE board_threads SET solved_reply_id = ? WHERE id = ?').bind(String(b.reply_id), thread.id).run();
  return c.json({ ok: true });
});

// POST /api/board/preview { body, reply? }  投稿前のプレビュー（公開ページと同じ変換）
boardRoutes.post('/board/preview', async (c) => {
  const me = requireUser(c);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  const body = typeof b.body === 'string' ? b.body.slice(0, THREAD_BODY_MAX) : '';
  const reply = b.reply === true;
  const images = new Map<string, ImageInfo>();
  const ids = reply ? [] : imageIdsIn(body).slice(0, IMAGES_PER_THREAD);
  if (ids.length) {
    // プレビューで出せるのは、自分がアップロードしてまだ使っていない画像
    const { results } = await c.env.DB.prepare(
      `SELECT id, width, height FROM board_images WHERE user_id = ? AND thread_id IS NULL AND id IN (${ids.map(() => '?').join(',')})`,
    ).bind(me.id, ...ids).all<{ id: string; width: number; height: number }>();
    for (const r of results) images.set(r.id, { width: r.width, height: r.height });
  }
  return c.json({ html: renderMarkdown(body, { allowImages: !reply, images }) });
});
