import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppEnv } from '../types';
import { SESSION_COOKIE } from '../auth';
import { REGIONS, boardPath, originOf, validBoard, PREF_BY_CODE, type Origin, type Pref } from './geo';

// 公開ページのキャッシュ（Cloudflare の Cache API）。
// ログインしていない人に返す HTML は誰が見ても同じなので、データセンターごとに PAGE_CACHE_TTL 秒ためておき、
// そのあいだは D1 を読まずに返す。検索から来る人とクローラーはほぼ全員ログインしていないので、ここが一番効く。
//
// - ログインしている人（セッションの Cookie がある人）はキャッシュを使わない。ブロックの反映や投稿フォームがあるため
// - 書きこみ・削除があったら、関係するページを消す（purgeThreadPages）。ただし消せるのは書きこんだ人がつながっている
//   データセンターの分だけなので、ほかの場所では最長 PAGE_CACHE_TTL 秒、古いページが出ることがある
// - ブラウザには no-cache で返す（ログインした直後に、ログイン前のページがブラウザに残らないように）
// - *.workers.dev では Cache API が働かない。本番はカスタムドメインで動かす
// - PAGE_CACHE_TTL を "0" にすると止まる

const CACHEABLE = /^\/(?:$|from\/|to\/|t\/|terms$|privacy$|sitemap\.xml$|robots\.txt$)/;

// 開発・テスト用：キャッシュを一度に無効にするための世代番号（/auth/dev-cache-reset で進める。本番では使わない）
let generation = 0;
export const resetPageCacheForDev = () => { generation += 1; };

function cacheKey(origin: string, pathAndSearch: string) {
  const url = new URL(pathAndSearch, origin);
  url.searchParams.set('__pc', String(generation));
  return new Request(url.toString(), { method: 'GET' });
}

const ttlOf = (c: Context<AppEnv>) => {
  const n = Number(c.env.PAGE_CACHE_TTL ?? '0');
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

export const pageCache: MiddlewareHandler<AppEnv> = async (c, next) => {
  const ttl = ttlOf(c);
  const url = new URL(c.req.url);
  if (c.req.method !== 'GET' || !ttl || !CACHEABLE.test(url.pathname) || getCookie(c, SESSION_COOKIE)) {
    return next();
  }
  const key = cacheKey(c.env.APP_ORIGIN, url.pathname + url.search);
  const hit = await caches.default.match(key);
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set('Cache-Control', 'no-cache');
    res.headers.set('X-Page-Cache', 'HIT');
    return res;
  }
  await next();
  const res = c.res;
  if ((res.status === 200 || res.status === 404) && !res.headers.has('Set-Cookie') && !c.get('user')) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('Cache-Control', `public, max-age=${ttl}`);
    copy.headers.delete('Vary');
    c.executionCtx.waitUntil(caches.default.put(key, copy));
    res.headers.set('X-Page-Cache', 'MISS');
  }
};

/** スレッドが載るページ（スレッド・掲示板・ハブ・トップ・サイトマップ） */
export function threadPagePaths(threadId: string | null, originRegion: string, originPref: string | null, residencePref: string) {
  const origin = originOf(originRegion, originPref);
  const to = PREF_BY_CODE.get(residencePref);
  const paths = new Set<string>(['/', '/sitemap.xml']);
  if (threadId) paths.add(`/t/${threadId}`);
  if (!origin || !to) return [...paths];
  const board = (o: Origin, p: Pref) => { if (validBoard(o, p)) paths.add(boardPath(o, p)); };
  board(origin, to);
  if (origin.type === 'pref') {
    // 県のスレッドは、地域の掲示板にも出る（北海道は地域＝県なので除く）
    const region = REGIONS.find((r) => r.slug === origin.region.slug)!;
    const regionOrigin = originOf(region.slug, null);
    if (regionOrigin) board(regionOrigin, to);
    paths.add(`/from/${region.slug}`);
  } else {
    // 地域全体のスレッドは、その地域の各県の掲示板にも出る
    for (const code of origin.region.prefs) {
      const o = originOf(origin.region.slug, code);
      if (o) board(o, to);
    }
  }
  paths.add(`/from/${origin.slug}`);
  paths.add(`/to/${to.slug}`);
  return [...paths];
}

/** 書きこみ・削除のあとに、関係するページのキャッシュを消す（このデータセンターの分） */
export function purgePages(c: Context<AppEnv>, paths: string[]) {
  if (!ttlOf(c) || !paths.length) return;
  c.executionCtx.waitUntil(Promise.all(paths.map((p) => caches.default.delete(cacheKey(c.env.APP_ORIGIN, p)))));
}

/** スレッド ID から、そのスレッドが載るページのキャッシュを消す */
export async function purgeThreadPages(c: Context<AppEnv>, threadIds: string[]) {
  if (!ttlOf(c) || !threadIds.length) return;
  const ids = threadIds.slice(0, 100);
  const { results } = await c.env.DB.prepare(
    `SELECT id, origin_region, origin_pref, residence_pref FROM board_threads WHERE id IN (${ids.map(() => '?').join(',')})`,
  ).bind(...ids).all<{ id: string; origin_region: string; origin_pref: string | null; residence_pref: string }>();
  const paths = new Set<string>();
  for (const t of results) for (const p of threadPagePaths(t.id, t.origin_region, t.origin_pref, t.residence_pref)) paths.add(p);
  purgePages(c, [...paths]);
}
