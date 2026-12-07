import { Hono } from 'hono';
import type { AppEnv, Env } from '../types';
import { requireUser } from '../auth';
import { bad, now, uuid, DAY } from '../lib/util';
import { cleanImage, ImageError } from '../lib/image';

// 掲示板の画像（図・イラスト）。
// 画面側で縮小・再エンコードしてから送ってくるが、サーバーでも必ず形式を確かめ、位置情報などを取り除く。

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UPLOADS_PER_HOUR = 30;

export const imageApi = new Hono<AppEnv>();

// POST /api/images  本文は画像のバイト列そのまま（Content-Type は見ない）
imageApi.post('/images', async (c) => {
  const me = requireUser(c);
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > MAX_IMAGE_BYTES) bad('画像は5MBまでです');

  if (me.role !== 'admin') {
    const recent = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM board_images WHERE user_id = ? AND created_at > ?')
      .bind(me.id, now() - 3600).first<{ n: number }>();
    if ((recent?.n ?? 0) >= UPLOADS_PER_HOUR) bad('短時間に画像を送りすぎです。しばらくしてからもう一度お試しください', 429);
  }

  const raw = new Uint8Array(await c.req.arrayBuffer());
  if (!raw.length) bad('画像を選んでください');
  if (raw.length > MAX_IMAGE_BYTES) bad('画像は5MBまでです');
  let img;
  try {
    img = cleanImage(raw);
  } catch (e) {
    if (e instanceof ImageError) bad(e.message);
    throw e;
  }

  const id = uuid();
  const key = `board/${id}.${img.ext}`;
  await c.env.IMAGES.put(key, img.bytes, { httpMetadata: { contentType: img.type } });
  await c.env.DB.prepare(
    `INSERT INTO board_images (id, user_id, r2_key, content_type, size, width, height, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, me.id, key, img.type, img.bytes.length, img.width, img.height, now()).run();

  return c.json({ id, url: `/img/${id}`, markdown: `![](/img/${id})`, width: img.width, height: img.height }, 201);
});

// ---- 配信 ---------------------------------------------------------------------
// スレッドに結びついた画像は誰でも見られる（スレッドが削除されたら 404）。
// まだ結びついていない画像は、アップロードした本人だけ（投稿前のプレビュー用）。
export const imageServe = new Hono<AppEnv>();

imageServe.get('/img/:id', async (c) => {
  const id = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/.test(id)) return c.notFound();
  const row = await c.env.DB.prepare(
    `SELECT i.r2_key, i.content_type, i.user_id, i.thread_id, t.deleted_at AS thread_deleted_at
       FROM board_images i LEFT JOIN board_threads t ON t.id = i.thread_id WHERE i.id = ?`,
  ).bind(id).first<{ r2_key: string; content_type: string; user_id: string; thread_id: string | null; thread_deleted_at: number | null }>();
  if (!row) return c.notFound();

  const me = c.get('user');
  const isPublic = row.thread_id !== null && row.thread_deleted_at === null;
  if (!isPublic && !(row.thread_id === null && me?.id === row.user_id)) return c.notFound();

  const obj = await c.env.IMAGES.get(row.r2_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      'Content-Type': row.content_type,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      // 削除・通報への対応を早く反映させるため、長くはキャッシュさせない
      'Cache-Control': isPublic ? 'public, max-age=3600' : 'private, no-store',
    },
  });
});

/** 毎日の掃除：結びつかないまま1日たった画像と、削除されたスレッドの画像を R2 と DB から消す */
export async function cleanupImages(env: Env, t: number) {
  const { results } = await env.DB.prepare(
    `SELECT i.id, i.r2_key FROM board_images i LEFT JOIN board_threads th ON th.id = i.thread_id
      WHERE (i.thread_id IS NULL AND i.created_at <= ?) OR th.deleted_at IS NOT NULL
      LIMIT 1000`,
  ).bind(t - DAY).all<{ id: string; r2_key: string }>();
  if (!results.length) return 0;
  await env.IMAGES.delete(results.map((r) => r.r2_key));
  await env.DB.batch(results.map((r) => env.DB.prepare('DELETE FROM board_images WHERE id = ?').bind(r.id)));
  return results.length;
}
