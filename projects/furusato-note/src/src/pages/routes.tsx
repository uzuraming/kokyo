import type { Child } from 'hono/jsx';
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../types';
import {
  type Origin, type Pref, PREFS, PREF_BY_SLUG, REGIONS, boardPath, boardTitle, originFromSlug, originLabel, validBoard,
} from '../lib/geo';
import {
  boardCounts, boardIndexable, boardThreads, loadThread, recentThreads, threadImages, threadReplies,
  type BoardCount,
} from './data';
import {
  Author, Breadcrumb, Layout, Markdown, RichEditor, SITE_NAME, SearchForm, ThreadCard, breadcrumbLd, excerpt, isoDate, type PageMeta,
} from './layout';
import { imageIdsIn, markdownToPlain, renderMarkdown } from '../lib/markdown';
import { JapanMap } from './map';

// 検索エンジンに見せる公開ページ（SSR）。ログインなしで読める。

export const pageRoutes = new Hono<AppEnv>();

export async function render(c: Context<AppEnv>, meta: PageMeta, body: Child, status: 200 | 400 | 403 | 404 | 429 = 200) {
  const me = c.get('user');
  const html = await (
    <Layout meta={meta} origin={c.env.APP_ORIGIN} me={me} devLogin={c.env.DEV_LOGIN === '1'}>{body}</Layout>
  ).toString();
  // 同じ URL でもログイン状態で中身が変わる（投稿フォーム・ブロックの反映）ので、ブラウザに古い版を出させない。
  // max-age をつけると、ログイン直後に戻ったページがログイン前のキャッシュのまま表示されてしまう
  c.header('Cache-Control', me ? 'private, no-store' : 'no-cache');
  c.header('Vary', 'Cookie');
  return c.html(`<!DOCTYPE html>${html}`, status);
}

function notFound(c: Context<AppEnv>) {
  return render(c, { title: `ページが見つかりません | ${SITE_NAME}`, description: '', path: new URL(c.req.url).pathname, noindex: true }, (
    <>
      <h1 class="section">ページが見つかりません</h1>
      <p>削除されたか、URL が間違っているかもしれません。</p>
      <SearchForm />
    </>
  ), 404);
}

function pageNum(c: Context<AppEnv>) {
  const n = Number(c.req.query('page') ?? '1');
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1;
}

/** 掲示板の一覧（件数つき）を出す小さなリスト */
function BoardList({ items, label }: { items: BoardCount[]; label: (b: BoardCount) => string }) {
  return (
    <ul class="boards">
      {items.map((b) => (
        <li><a href={boardPath(b.origin, b.residence)}>{label(b)}</a><span class="count">{b.count}件</span></li>
      ))}
    </ul>
  );
}

// ---- トップ ----------------------------------------------------------------------
pageRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const [recent, counts] = await Promise.all([recentThreads(db, c.get('user'), 10), boardCounts(db)]);
  const popular = counts.filter((b) => b.origin.type === 'region').sort((a, b) => b.count - a.count).slice(0, 12);
  const origin = c.env.APP_ORIGIN;
  return render(c, {
    title: `${SITE_NAME} — 地元を離れて暮らす人の掲示板（出身地×住んでいる県）`,
    description: '「高知県出身で北海道に住む人」「九州出身で東京に住む人」のように、出身地と住んでいる場所が同じ人どうしで、暮らしの質問や地元の話ができる掲示板です。',
    path: '/',
    jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` }],
  }, (
    <>
      <section class="hero">
        <h1>地元を離れて暮らす人の掲示板</h1>
        <p class="lead">出身地と、今住んでいるところを選ぶと、同じ境遇の人の質問や話題が見られます。</p>
        <JapanMap
          label="① 出身地をタップ"
          tile={(p) => ({
            href: `/from/${p.slug}`,
            count: counts.filter((b) => b.origin.type === 'pref' && b.origin.pref.code === p.code).reduce((n, b) => n + b.count, 0),
          })}
          legend="次の画面で、住んでいるところを選びます。色が濃いほど投稿があります。"
        />
        <p class="regions">地方ごと：{REGIONS.filter((r) => r.slug !== 'hokkaido').map((r) => <a class="chip" href={`/from/${r.slug}`}>{r.name}</a>)}</p>
        <details class="search-alt">
          <summary>リストから選ぶ</summary>
          <SearchForm />
        </details>
      </section>
      {popular.length > 0 && (
        <section>
          <h2 class="section">にぎわっている掲示板</h2>
          <BoardList items={popular} label={(b) => `${b.origin.name}出身 × ${b.residence.name}`} />
        </section>
      )}
      <section>
        <h2 class="section">新しい質問・話題</h2>
        {recent.length ? <div class="list">{recent.map((t) => <ThreadCard t={t} showBoard />)}</div>
          : <p class="empty">まだ投稿がありません。</p>}
      </section>
      <section>
        <h2 class="section">出身地域からさがす</h2>
        <ul class="boards">{REGIONS.map((r) => <li><a href={`/from/${r.slug}`}>{r.name}出身の人</a></li>)}</ul>
        <h2 class="section">住んでいる都道府県からさがす</h2>
        <ul class="prefs">{PREFS.map((p) => <li><a href={`/to/${p.slug}`}>{p.name}</a></li>)}</ul>
      </section>
      <section class="about">
        <h2 class="section">ふるさとノートについて</h2>
        <ul>
          <li>掲示板は誰でも読めます。質問・投稿・返信はログインした人だけができます。</li>
          <li>ログインすると、同じ市に住む人だけ・同じ出身地の人だけに届くタイムラインも使えます（こちらは公開されません）。</li>
          <li>メールアドレスや本名は受け取りません。18歳以上の方が対象です。</li>
          <li>「運営」と表示された投稿は、ふるさとノートの運営が書いたものです。</li>
        </ul>
      </section>
    </>
  ));
});

// ---- 検索：出身地 × 住んでいる都道府県 → 掲示板へ -----------------------------------------
pageRoutes.get('/search', (c) => {
  const o = originFromSlug(c.req.query('from') ?? '');
  const to = PREF_BY_SLUG.get(c.req.query('to') ?? '');
  if (!o || !to) return c.redirect('/', 302);
  if (!validBoard(o, to)) return c.redirect(`/to/${to.slug}`, 302);
  return c.redirect(boardPath(o, to), 302);
});

// ---- 掲示板：出身地 × 住んでいる都道府県 ---------------------------------------------------
pageRoutes.get('/from/:from/to/:to', async (c) => {
  const o = originFromSlug(c.req.param('from'));
  const to = PREF_BY_SLUG.get(c.req.param('to'));
  if (!o || !to || !validBoard(o, to)) return notFound(c);
  const db = c.env.DB;
  const page = pageNum(c);
  const [{ items, hasNext }, indexable, counts] = await Promise.all([
    boardThreads(db, o, to, c.get('user'), page), boardIndexable(db, o, to), boardCounts(db),
  ]);
  if (page > 1 && !items.length) return notFound(c);

  const path = boardPath(o, to) + (page > 1 ? `?page=${page}` : '');
  const title = boardTitle(o, to);
  const crumbs = [
    { name: 'トップ', path: '/' },
    { name: `${to.name}に住む人`, path: `/to/${to.slug}` },
    { name: `${o.name}出身`, path: boardPath(o, to) },
  ];
  // 関連する掲示板：同じ地域の県の掲示板 / 親の地域の掲示板 / 同じ出身地の別の県
  const regionBoard = o.type === 'pref' && o.region.slug !== 'hokkaido' ? originFromSlug(o.region.slug)! : null;
  const prefBoards = counts.filter((b) => b.residence.code === to.code && b.origin.type === 'pref'
    && b.origin.region.slug === o.region.slug && b.origin.slug !== o.slug);
  const elsewhere = counts.filter((b) => b.origin.slug === o.slug && b.residence.code !== to.code)
    .sort((a, b) => b.count - a.count).slice(0, 10);

  return render(c, {
    title: `${title}${page > 1 ? `（${page}ページ目）` : ''} | ${SITE_NAME}`,
    description: `${o.name}から${to.name}に移り住んだ人・進学した人どうしの掲示板。${to.name}での暮らしの質問や、${o.name}の話ができます。`,
    path,
    noindex: !indexable,
    jsonLd: [breadcrumbLd(c.env.APP_ORIGIN, crumbs)],
  }, (
    <>
      <Breadcrumb items={crumbs} />
      <h1 class="section">{title}</h1>
      <p class="lead">
        {o.name}出身で、いま{to.name}で暮らしている人・{to.name}に引っ越す予定の人のための掲示板です。
        {o.type === 'pref' && regionBoard && <>{regionBoard.name}出身の人向けの話題もあわせて表示しています。</>}
      </p>
      <NewThreadBox c={c} o={o} to={to} path={boardPath(o, to)} />
      {items.length
        ? <div class="list">{items.map((t) => <ThreadCard t={t} />)}</div>
        : <p class="empty">まだ質問や話題がありません。最初の質問をしてみませんか？</p>}
      <nav class="pager">
        {page > 1 && <a href={boardPath(o, to) + (page > 2 ? `?page=${page - 1}` : '')} rel="prev">前へ</a>}
        {hasNext && <a href={`${boardPath(o, to)}?page=${page + 1}`} rel="next">次へ</a>}
      </nav>
      {regionBoard && validBoard(regionBoard, to) && (
        <p><a href={boardPath(regionBoard, to)}>{regionBoard.name}出身で{to.name}に住む人の掲示板</a>も見る</p>
      )}
      {prefBoards.length > 0 && (
        <section>
          <h2 class="section">{o.type === 'region' ? `${o.name}の県ごとの掲示板` : `${o.region.name}のほかの県`}</h2>
          <BoardList items={prefBoards} label={(b) => `${b.origin.name}出身 × ${to.name}`} />
        </section>
      )}
      {elsewhere.length > 0 && (
        <section>
          <h2 class="section">{o.name}出身の人がいるほかの都道府県</h2>
          <BoardList items={elsewhere} label={(b) => `${b.residence.name}`} />
        </section>
      )}
    </>
  ));
});

/** 投稿フォーム（ログイン中）か、ログインへの案内 */
function NewThreadBox({ c, o, to, path }: { c: Context<AppEnv>; o: Origin; to: Pref; path: string }) {
  const me = c.get('user');
  if (!me) {
    return (
      <div class="cta">
        <p>質問や投稿をするにはログインが必要です（読むだけならログイン不要）。</p>
        <a class="button" href={`/auth/google?next=${encodeURIComponent(path)}`}>ログインして質問する</a>
      </div>
    );
  }
  return (
    <details class="compose">
      <summary class="button">この掲示板に書きこむ</summary>
      <form class="stack" data-form="thread" data-to={to.slug}>
        <p class="hint">この掲示板は誰でも読めます（検索結果にも出ます）。住所や勤務先など、個人が分かることは書かないでください。</p>
        {o.type === 'region'
          ? (
            <label>どこ出身の人向け？
              <select name="origin">
                <option value={o.slug}>{o.name}全体</option>
                {o.region.prefs.filter((code) => code !== to.code).map((code) => {
                  const p = PREFS.find((x) => x.code === code)!;
                  return <option value={p.slug}>{p.name}</option>;
                })}
              </select>
            </label>
          )
          : <input type="hidden" name="origin" value={o.slug} />}
        <fieldset class="segmented">
          <legend>種類</legend>
          <label><input type="radio" name="kind" value="question" checked /><span>質問</span></label>
          <label><input type="radio" name="kind" value="talk" /><span>話題・情報</span></label>
        </fieldset>
        <label>タイトル<input name="title" maxlength={60} required placeholder="例: 冬タイヤはいつ替えればいい？" /></label>
        <RichEditor name="body" rows={10} max={10000} images label="本文" />
        <div class="row end"><button type="submit">投稿する</button></div>
      </form>
    </details>
  );
}

// ---- スレッド（質問・話題） ---------------------------------------------------------
pageRoutes.get('/t/:id', async (c) => {
  if (!/^[0-9a-f-]{36}$/.test(c.req.param('id'))) return notFound(c);
  const db = c.env.DB;
  const me = c.get('user');
  const t = await loadThread(db, c.req.param('id'));
  if (!t) return notFound(c);
  if (me) {
    const blocked = await db.prepare('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_user_id = ?').bind(me.id, t.author.id).first();
    if (blocked) return notFound(c);
  }
  const [replies, images] = await Promise.all([threadReplies(db, t, me), threadImages(db, t.id)]);
  const firstImage = imageIdsIn(t.body).find((id) => images.has(id));
  const origin = c.env.APP_ORIGIN;
  const path = `/t/${t.id}`;
  const board = boardPath(t.origin, t.residence);
  const crumbs = [
    { name: 'トップ', path: '/' },
    { name: `${t.residence.name}に住む人`, path: `/to/${t.residence.slug}` },
    { name: `${t.origin.name}出身`, path: board },
    { name: t.title },
  ];
  const isQuestion = t.kind === 'question';
  const mine = me?.id === t.author.id;
  const person = (a: { nickname: string }) => ({ '@type': 'Person', name: a.nickname });
  const answer = (r: (typeof replies)[number]) => ({
    '@type': isQuestion ? 'Answer' : 'Comment', text: markdownToPlain(r.body), dateCreated: isoDate(r.created_at),
    author: person(r.author), url: `${origin}${path}#r-${r.id}`,
  });
  const solution = replies.find((r) => r.is_solution);
  const ld = isQuestion
    ? {
      '@context': 'https://schema.org', '@type': 'QAPage',
      mainEntity: {
        '@type': 'Question', name: t.title, text: markdownToPlain(t.body), answerCount: replies.length,
        dateCreated: isoDate(t.created_at), author: person(t.author),
        ...(solution ? { acceptedAnswer: answer(solution) } : {}),
        ...(replies.some((r) => !r.is_solution) ? { suggestedAnswer: replies.filter((r) => !r.is_solution).map(answer) } : {}),
      },
    }
    : {
      '@context': 'https://schema.org', '@type': 'DiscussionForumPosting', headline: t.title, text: markdownToPlain(t.body),
      ...(firstImage ? { image: `${origin}/img/${firstImage}` } : {}),
      datePublished: isoDate(t.created_at), author: person(t.author), url: origin + path,
      comment: replies.map(answer),
    };

  return render(c, {
    title: `${t.title} — ${originLabel(t.origin)}で${t.residence.name}に住む人の掲示板 | ${SITE_NAME}`,
    description: excerpt(t.body, 110),
    path,
    image: firstImage ? `${origin}/img/${firstImage}` : undefined,
    jsonLd: [ld, breadcrumbLd(origin, crumbs)],
  }, (
    <>
      <Breadcrumb items={crumbs} />
      <article class="card detail" data-thread={t.id}>
        <div class="badges">
          <span class={`badge ${isQuestion ? 'issue' : 'note'}`}>{isQuestion ? '質問' : '話題'}</span>
          {isQuestion && <span class={`badge ${t.solved ? 'solved' : 'open'}`}>{t.solved ? '解決' : '回答受付中'}</span>}
          <span class="badge cat">{originLabel(t.origin)}</span>
          <span class="badge cat">{t.residence.name}在住</span>
        </div>
        <h1 class="thread-title">{t.title}</h1>
        <Markdown html={renderMarkdown(t.body, { allowImages: true, images })} />
        <Author a={t.author} t={t.created_at} />
        {me && (
          <div class="actions">
            {mine || me.role === 'admin'
              ? <button class="secondary small" type="button" data-action="delete-thread" data-id={t.id} data-back={board}>{mine ? '削除する' : '削除する（管理者）'}</button>
              : <button class="secondary small" type="button" data-action="report" data-type="board_thread" data-id={t.id}>通報する</button>}
          </div>
        )}
      </article>

      <h2 class="section">{isQuestion ? '回答' : '返信'} {replies.length}件</h2>
      {replies.map((r) => (
        <article id={`r-${r.id}`} class={`reply${r.is_solution ? ' solution' : ''}`}>
          {r.is_solution && <div class="badges"><span class="badge solved">解決につながった回答</span></div>}
          <Markdown html={renderMarkdown(r.body, { allowImages: false })} />
          <Author a={r.author} t={r.created_at} />
          {me && (
            <div class="actions">
              {mine && isQuestion && me.id !== r.author.id && (
                <button class="secondary small" type="button" data-action="solve" data-thread={t.id} data-reply={r.is_solution ? '' : r.id}>
                  {r.is_solution ? '解決を取り消す' : 'これで解決した'}
                </button>
              )}
              {me.id === r.author.id || me.role === 'admin'
                ? <button class="secondary small" type="button" data-action="delete-reply" data-id={r.id}>{me.id === r.author.id ? '削除する' : '削除する（管理者）'}</button>
                : <button class="secondary small" type="button" data-action="report" data-type="board_reply" data-id={r.id}>通報する</button>}
            </div>
          )}
        </article>
      ))}

      {me
        ? (
          <form class="stack reply-form" data-form="reply" data-thread={t.id}>
            <RichEditor name="body" rows={4} max={2000} images={false} label="返信"
              placeholder={isQuestion ? '知っていることを教えてください（誰でも読めます）' : '返信する（誰でも読めます）'} />
            <div class="row end"><button type="submit">{isQuestion ? '回答する' : '返信する'}</button></div>
          </form>
        )
        : (
          <div class="cta">
            <p>{isQuestion ? '回答' : '返信'}するにはログインが必要です。</p>
            <a class="button" href={`/auth/google?next=${encodeURIComponent(path)}`}>ログインして{isQuestion ? '回答' : '返信'}する</a>
          </div>
        )}
      <p><a href={board}>← {originLabel(t.origin)}で{t.residence.name}に住む人の掲示板へ</a></p>
      <p class="hint">自分の個人情報が書かれているなど、このページの削除を求めるときは<a href={`/contact?kind=removal&url=${encodeURIComponent(`/t/${t.id}`)}`} rel="nofollow">削除依頼</a>からご連絡ください。</p>
    </>
  ));
});

// ---- ハブ：住んでいる都道府県 ------------------------------------------------------
pageRoutes.get('/to/:to', async (c) => {
  const to = PREF_BY_SLUG.get(c.req.param('to'));
  if (!to) return notFound(c);
  const counts = (await boardCounts(c.env.DB)).filter((b) => b.residence.code === to.code);
  const regions = counts.filter((b) => b.origin.type === 'region').sort((a, b) => b.count - a.count);
  const prefs = counts.filter((b) => b.origin.type === 'pref').sort((a, b) => b.count - a.count);
  const crumbs = [{ name: 'トップ', path: '/' }, { name: `${to.name}に住む人`, path: `/to/${to.slug}` }];
  return render(c, {
    title: `${to.name}で暮らす、ほかの地域出身の人の掲示板 | ${SITE_NAME}`,
    description: `${to.name}に移り住んだ人・進学した人の掲示板。出身地ごとに、${to.name}での暮らしの質問や地元の話ができます。`,
    path: `/to/${to.slug}`,
    noindex: counts.length === 0,
    jsonLd: [breadcrumbLd(c.env.APP_ORIGIN, crumbs)],
  }, (
    <>
      <Breadcrumb items={crumbs} />
      <h1 class="section">{to.name}で暮らす、ほかの地域出身の人の掲示板</h1>
      <JapanMap
        label="出身地をタップ"
        tile={(p) => {
          const o = originFromSlug(p.slug)!;
          return {
            href: validBoard(o, to) ? boardPath(o, to) : null,
            current: p.code === to.code,
            count: prefs.find((b) => b.origin.slug === p.slug)?.count,
          };
        }}
        legend={`枠のついたマスが${to.name}です。`}
      />
      <details class="search-alt"><summary>リストから選ぶ</summary><SearchForm to={to.slug} /></details>
      {regions.length > 0 && <><h2 class="section">出身地域ごと</h2><BoardList items={regions} label={(b) => `${b.origin.name}出身`} /></>}
      {prefs.length > 0 && <><h2 class="section">出身の都道府県ごと</h2><BoardList items={prefs} label={(b) => `${b.origin.name}出身`} /></>}
      {counts.length === 0 && (
        <>
          <p class="empty">まだ投稿がありません。出身地域を選んで最初の質問をしてみませんか？</p>
          <ul class="boards">
            {REGIONS.filter((r) => validBoard(originFromSlug(r.slug)!, to)).map((r) => (
              <li><a href={boardPath(originFromSlug(r.slug)!, to)}>{r.name}出身</a></li>
            ))}
          </ul>
        </>
      )}
    </>
  ));
});

// ---- ハブ：出身地（地域 or 都道府県） ---------------------------------------------------
pageRoutes.get('/from/:from', async (c) => {
  const o = originFromSlug(c.req.param('from'));
  if (!o) return notFound(c);
  const counts = (await boardCounts(c.env.DB)).filter((b) => b.origin.slug === o.slug).sort((a, b) => b.count - a.count);
  const crumbs = [{ name: 'トップ', path: '/' }, { name: `${o.name}出身の人`, path: `/from/${o.slug}` }];
  const prefsInRegion = o.type === 'region' ? o.region.prefs.map((code) => PREFS.find((p) => p.code === code)!) : [];
  return render(c, {
    title: `${o.name}出身で、地元を離れて暮らす人の掲示板 | ${SITE_NAME}`,
    description: `${o.name}から進学・就職・移住で地元を離れた人の掲示板。住んでいる都道府県ごとに、暮らしの質問や${o.name}の話ができます。`,
    path: `/from/${o.slug}`,
    noindex: counts.length === 0,
    jsonLd: [breadcrumbLd(c.env.APP_ORIGIN, crumbs)],
  }, (
    <>
      <Breadcrumb items={crumbs} />
      <h1 class="section">{o.name}出身で、地元を離れて暮らす人の掲示板</h1>
      <JapanMap
        label={`② ${o.name}出身。いま住んでいるところをタップ`}
        tile={(p) => ({
          href: validBoard(o, p) ? boardPath(o, p) : null,
          current: o.type === 'pref' ? p.code === o.pref.code : o.region.prefs.includes(p.code),
          count: counts.find((b) => b.residence.code === p.code)?.count,
        })}
        legend={`枠のついたマスが${o.name}です。色が濃いほど投稿があります。`}
      />
      <details class="search-alt"><summary>リストから選ぶ</summary><SearchForm from={o.slug} /></details>
      {counts.length > 0
        ? <><h2 class="section">住んでいる都道府県ごと</h2><BoardList items={counts} label={(b) => `${b.residence.name}に住む人`} /></>
        : <p class="empty">まだ投稿がありません。</p>}
      {prefsInRegion.length > 0 && (
        <>
          <h2 class="section">{o.name}の県から探す</h2>
          <ul class="prefs">{prefsInRegion.map((p) => <li><a href={`/from/${p.slug}`}>{p.name}</a></li>)}</ul>
        </>
      )}
    </>
  ));
});

// ---- robots.txt / sitemap.xml ------------------------------------------------------
pageRoutes.get('/robots.txt', (c) => {
  c.header('Content-Type', 'text/plain; charset=utf-8');
  return c.body([
    'User-agent: *',
    'Disallow: /api/',
    'Disallow: /auth/',
    'Disallow: /app',
    'Disallow: /search',
    'Allow: /',
    `Sitemap: ${c.env.APP_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n'));
});

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

pageRoutes.get('/sitemap.xml', async (c) => {
  const origin = c.env.APP_ORIGIN;
  const db = c.env.DB;
  const counts = await boardCounts(db);
  const { results: threads } = await db.prepare(
    'SELECT id, last_activity_at FROM board_threads WHERE deleted_at IS NULL ORDER BY last_activity_at DESC LIMIT 45000',
  ).all<{ id: string; last_activity_at: number }>();

  const urls = new Map<string, number | null>([['/', null]]);
  const bump = (path: string, t: number) => urls.set(path, Math.max(urls.get(path) ?? 0, t));
  for (const b of counts) {
    bump(boardPath(b.origin, b.residence), b.last);
    bump(`/to/${b.residence.slug}`, b.last);
    bump(`/from/${b.origin.slug}`, b.last);
  }
  for (const t of threads) bump(`/t/${t.id}`, t.last_activity_at);

  const body = [...urls].map(([path, t]) =>
    `<url><loc>${xmlEscape(origin + path)}</loc>${t ? `<lastmod>${isoDate(t)}</lastmod>` : ''}</url>`).join('');
  c.header('Content-Type', 'application/xml; charset=utf-8');
  c.header('Cache-Control', 'public, max-age=3600');
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`);
});

