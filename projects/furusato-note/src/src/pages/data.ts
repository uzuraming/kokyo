// 公開ページ用のデータ取得。公開掲示板（board_*）だけを読み、タイムラインの投稿（posts）には触れない。
import type { User } from '../types';
import {
  type Origin, type Pref, REGIONS, PREF_BY_CODE, originOf, originFromSlug, validBoard,
} from '../lib/geo';

/** これ未満のスレッド数のページは noindex にしてサイトマップにも載せない（中身の薄いページ対策） */
export const INDEX_MIN_THREADS = 1;
export const PAGE_SIZE = 30;

export type ThreadItem = {
  id: string; title: string; body: string; kind: 'question' | 'talk';
  origin: Origin; residence: Pref;
  author: { id: string; nickname: string; kind: string; official: boolean };
  solved: boolean; solved_reply_id: string | null;
  reply_count: number; last_activity_at: number; created_at: number;
};

type ThreadRow = {
  id: string; title: string; body: string; kind: 'question' | 'talk';
  origin_region: string; origin_pref: string | null; residence_pref: string;
  user_id: string; nickname: string; author_kind: string; role: string;
  solved_reply_id: string | null; reply_count: number; last_activity_at: number; created_at: number;
};

const THREAD_COLUMNS = `
  t.id, t.title, t.body, t.kind, t.origin_region, t.origin_pref, t.residence_pref,
  -- 退会した人は「退会したユーザー」とだけ出す（区分・運営の印は出さない）
  t.user_id, u.nickname, CASE WHEN u.deleted_at IS NULL THEN u.kind ELSE '' END AS author_kind, CASE WHEN u.deleted_at IS NULL THEN u.role ELSE 'user' END AS role,
  t.solved_reply_id, t.reply_count, t.last_activity_at, t.created_at`;

function toThread(r: ThreadRow): ThreadItem {
  return {
    id: r.id, title: r.title, body: r.body, kind: r.kind,
    origin: originOf(r.origin_region, r.origin_pref)!,
    residence: PREF_BY_CODE.get(r.residence_pref)!,
    author: { id: r.user_id, nickname: r.nickname, kind: r.author_kind, official: r.role === 'admin' },
    solved: r.solved_reply_id !== null, solved_reply_id: r.solved_reply_id,
    reply_count: r.reply_count, last_activity_at: r.last_activity_at, created_at: r.created_at,
  };
}

/** ログイン中ならブロックした相手を除く */
function blockClause(viewer: User | null, col: string, binds: unknown[]) {
  if (!viewer) return '';
  binds.push(viewer.id);
  return ` AND ${col} NOT IN (SELECT blocked_user_id FROM blocks WHERE user_id = ?)`;
}

/** 掲示板の条件。地域の掲示板は県単位の話題も含む。県の掲示板は地域全体の話題も含む */
function boardWhere(o: Origin, to: Pref, binds: unknown[]) {
  binds.push(to.code);
  if (o.type === 'region') {
    binds.push(o.region.slug);
    return 't.residence_pref = ? AND t.origin_region = ?';
  }
  binds.push(o.pref.code, o.region.slug);
  return 't.residence_pref = ? AND (t.origin_pref = ? OR (t.origin_pref IS NULL AND t.origin_region = ?))';
}

export async function boardThreads(db: D1Database, o: Origin, to: Pref, viewer: User | null, page: number) {
  const binds: unknown[] = [];
  let sql = `SELECT ${THREAD_COLUMNS} FROM board_threads t JOIN users u ON u.id = t.user_id
    WHERE ${boardWhere(o, to, binds)} AND t.deleted_at IS NULL`;
  sql += blockClause(viewer, 't.user_id', binds);
  sql += ' ORDER BY t.last_activity_at DESC, t.id DESC LIMIT ? OFFSET ?';
  binds.push(PAGE_SIZE + 1, (page - 1) * PAGE_SIZE);
  const { results } = await db.prepare(sql).bind(...binds).all<ThreadRow>();
  return { items: results.slice(0, PAGE_SIZE).map(toThread), hasNext: results.length > PAGE_SIZE };
}

/** 掲示板として検索に出すかどうか。県の掲示板は、その県の話題だけで数える（地域の話題の重複ページを作らない） */
export async function boardIndexable(db: D1Database, o: Origin, to: Pref) {
  const row = o.type === 'region'
    ? await db.prepare('SELECT COUNT(*) AS n FROM board_threads WHERE residence_pref = ? AND origin_region = ? AND deleted_at IS NULL')
      .bind(to.code, o.region.slug).first<{ n: number }>()
    : await db.prepare('SELECT COUNT(*) AS n FROM board_threads WHERE residence_pref = ? AND origin_pref = ? AND deleted_at IS NULL')
      .bind(to.code, o.pref.code).first<{ n: number }>();
  return (row?.n ?? 0) >= INDEX_MIN_THREADS;
}

export async function recentThreads(db: D1Database, viewer: User | null, limit = 10) {
  const binds: unknown[] = [];
  let sql = `SELECT ${THREAD_COLUMNS} FROM board_threads t JOIN users u ON u.id = t.user_id WHERE t.deleted_at IS NULL`;
  sql += blockClause(viewer, 't.user_id', binds);
  sql += ' ORDER BY t.created_at DESC, t.id DESC LIMIT ?';
  binds.push(limit);
  const { results } = await db.prepare(sql).bind(...binds).all<ThreadRow>();
  return results.map(toThread);
}

export async function loadThread(db: D1Database, id: string) {
  const r = await db.prepare(
    `SELECT ${THREAD_COLUMNS} FROM board_threads t JOIN users u ON u.id = t.user_id WHERE t.id = ? AND t.deleted_at IS NULL`,
  ).bind(id).first<ThreadRow>();
  return r ? toThread(r) : null;
}

export type ReplyItem = {
  id: string; body: string; created_at: number; is_solution: boolean;
  author: { id: string; nickname: string; kind: string; official: boolean };
};

export async function threadReplies(db: D1Database, t: ThreadItem, viewer: User | null): Promise<ReplyItem[]> {
  const binds: unknown[] = [t.id];
  let sql = `SELECT r.id, r.body, r.created_at, r.user_id, u.nickname,
      CASE WHEN u.deleted_at IS NULL THEN u.kind ELSE '' END AS kind, CASE WHEN u.deleted_at IS NULL THEN u.role ELSE 'user' END AS role
    FROM board_replies r JOIN users u ON u.id = r.user_id WHERE r.thread_id = ? AND r.deleted_at IS NULL`;
  sql += blockClause(viewer, 'r.user_id', binds);
  sql += ' ORDER BY r.created_at ASC LIMIT 500';
  const { results } = await db.prepare(sql).bind(...binds)
    .all<{ id: string; body: string; created_at: number; user_id: string; nickname: string; kind: string; role: string }>();
  const replies = results.map((r) => ({
    id: r.id, body: r.body, created_at: r.created_at, is_solution: r.id === t.solved_reply_id,
    author: { id: r.user_id, nickname: r.nickname, kind: r.kind, official: r.role === 'admin' },
  }));
  replies.sort((a, b) => Number(b.is_solution) - Number(a.is_solution));
  return replies;
}

// ---- 件数の集計（ハブページ・トップ・サイトマップ） ------------------------------------

export type BoardCount = { origin: Origin; residence: Pref; count: number; last: number };

/**
 * 掲示板ごとのスレッド数。地域の掲示板（県単位の話題を含む合計）と、県の掲示板（その県の話題だけ）を返す。
 * 件数が INDEX_MIN_THREADS 未満のものは含めない。
 */
export async function boardCounts(db: D1Database): Promise<BoardCount[]> {
  const { results } = await db.prepare(
    `SELECT residence_pref, origin_region, origin_pref, COUNT(*) AS n, MAX(last_activity_at) AS last
       FROM board_threads WHERE deleted_at IS NULL
      GROUP BY residence_pref, origin_region, origin_pref`,
  ).all<{ residence_pref: string; origin_region: string; origin_pref: string | null; n: number; last: number }>();

  const map = new Map<string, BoardCount>();
  const add = (o: Origin | null, to: Pref | undefined, n: number, last: number) => {
    if (!o || !to || !validBoard(o, to)) return;
    const key = `${o.slug}/${to.slug}`;
    const cur = map.get(key);
    if (cur) { cur.count += n; cur.last = Math.max(cur.last, last); } else map.set(key, { origin: o, residence: to, count: n, last });
  };
  for (const r of results) {
    const to = PREF_BY_CODE.get(r.residence_pref);
    if (r.origin_pref) add(originOf(r.origin_region, r.origin_pref), to, r.n, r.last);
    // 地域の掲示板へも合算（北海道は地域＝県なので地域の掲示板はない）
    if (r.origin_region !== 'hokkaido') add(originFromSlug(r.origin_region), to, r.n, r.last);
  }
  return [...map.values()].filter((b) => b.count >= INDEX_MIN_THREADS);
}

export const regionsForSelect = () => REGIONS;

/** スレッドに結びついた画像（id → 縦横） */
export async function threadImages(db: D1Database, threadId: string) {
  const { results } = await db.prepare('SELECT id, width, height FROM board_images WHERE thread_id = ?')
    .bind(threadId).all<{ id: string; width: number; height: number }>();
  return new Map(results.map((r) => [r.id, { width: r.width, height: r.height }]));
}
