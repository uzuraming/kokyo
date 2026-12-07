import type { Child } from 'hono/jsx';
import type { User } from '../types';
import type { ThreadItem, ReplyItem } from './data';
import { boardPath, originLabel, PREFS, REGIONS } from '../lib/geo';
import { markdownToPlain } from '../lib/markdown';

export const SITE_NAME = 'ふるさとノート';
const KINDS: Record<string, string> = { migrant: '移住組', student: '学生' };

export function dateJst(t: number) {
  const d = new Date((t + 9 * 3600) * 1000);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
export const isoDate = (t: number) => new Date(t * 1000).toISOString();

/** JSON-LD を script に埋める（</script> で抜けられないよう < をエスケープ） */
function JsonLd({ data }: { data: unknown }) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

export type PageMeta = {
  title: string;
  description: string;
  path: string;            // canonical のパス（クエリ込み）
  noindex?: boolean;
  jsonLd?: unknown[];
  image?: string;          // og:image（絶対 URL）
};

export function Layout(props: {
  meta: PageMeta; origin: string; me: User | null; devLogin: boolean; children?: Child;
}) {
  const { meta, origin, me, devLogin } = props;
  const url = origin + meta.path;
  const loginHref = `/auth/google?next=${encodeURIComponent(meta.path)}`;
  return (
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#FFFBF5" />
        <title>{meta.title}</title>
        <meta name="description" content={meta.description} />
        <link rel="canonical" href={url} />
        {meta.noindex && <meta name="robots" content="noindex, follow" />}
        <meta property="og:site_name" content={SITE_NAME} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={meta.title} />
        <meta property="og:description" content={meta.description} />
        <meta property="og:url" content={url} />
        <meta property="og:locale" content="ja_JP" />
        {meta.image && <meta property="og:image" content={meta.image} />}
        <meta name="twitter:card" content={meta.image ? 'summary_large_image' : 'summary'} />
        <link rel="stylesheet" href="/style.css" />
        {(meta.jsonLd ?? []).map((d) => <JsonLd data={d} />)}
        <script type="module" src="/board.js"></script>
      </head>
      <body class="public">
        <header class="top">
          <a class="brand" href="/">{SITE_NAME}</a>
          {me
            ? <a class="me" href="/app">タイムラインへ</a>
            : <span class="row">
                <a class="me" href={loginHref}>ログイン</a>
                {devLogin && <a class="me" href={`/auth/dev-login?as=dev&next=${encodeURIComponent(meta.path)}`}>開発用</a>}
              </span>}
        </header>
        <main>{props.children}</main>
        <footer class="foot">
          <nav aria-label="出身地域から探す">
            {REGIONS.map((r) => <a href={`/from/${r.slug}`}>{r.name}出身</a>)}
          </nav>
          <nav aria-label="このサイトについて">
            <a href="/terms">利用規約</a>
            <a href="/privacy">プライバシーポリシー</a>
            <a href="/contact" rel="nofollow">削除依頼・お問い合わせ</a>
          </nav>
          <p>{SITE_NAME} — 故郷を離れて暮らす人どうしの掲示板</p>
        </footer>
        <dialog id="report" class="sheet">
          <form method="dialog">
            <h2>通報する</h2>
            <fieldset>
              <legend>理由</legend>
              {Object.entries(REPORT_REASONS).map(([v, label]) => (
                <label class="inline"><input type="radio" name="reason" value={v} />{label}</label>
              ))}
            </fieldset>
            <label>くわしく（任意）<textarea name="note" maxlength={400} rows={3}></textarea></label>
            <div class="row end">
              <button class="secondary" value="cancel" formnovalidate>やめる</button>
              <button value="send">通報する</button>
            </div>
          </form>
        </dialog>
        <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
      </body>
    </html>
  );
}

export const REPORT_REASONS: Record<string, string> = {
  spam: 'スパム・荒らし',
  ad_disguised: '宣伝なのに宣伝と書いていない',
  harassment: '嫌がらせ・攻撃的',
  personal_info: '個人情報が書かれている',
  self_harm: '自分を傷つけることをほのめかしている',
  other: 'その他',
};

export function Breadcrumb({ items }: { items: { name: string; path?: string }[] }) {
  return (
    <nav class="crumbs" aria-label="パンくずリスト">
      {items.map((it, i) => (
        <>
          {i > 0 && <span aria-hidden="true"> › </span>}
          {it.path ? <a href={it.path}>{it.name}</a> : <span>{it.name}</span>}
        </>
      ))}
    </nav>
  );
}

export function breadcrumbLd(origin: string, items: { name: string; path?: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem', position: i + 1, name: it.name, ...(it.path ? { item: origin + it.path } : {}),
    })),
  };
}

export function Author({ a, t }: { a: ThreadItem['author'] | ReplyItem['author']; t: number }) {
  return (
    <div class="meta">
      <span class="nick">{a.nickname}</span>
      {a.official ? <span class="badge official">運営</span> : <span class="kind">{KINDS[a.kind] ?? ''}</span>}
      <time datetime={isoDate(t)}>{dateJst(t)}</time>
    </div>
  );
}

export function ThreadCard({ t, showBoard = false }: { t: ThreadItem; showBoard?: boolean }) {
  return (
    <article class="card">
      <div class="badges">
        <span class={`badge ${t.kind === 'question' ? 'issue' : 'note'}`}>{t.kind === 'question' ? '質問' : '話題'}</span>
        {t.kind === 'question' && <span class={`badge ${t.solved ? 'solved' : 'open'}`}>{t.solved ? '解決' : '回答受付中'}</span>}
        <span class="badge cat">{originLabel(t.origin)}</span>
        {showBoard && <span class="badge cat">{t.residence.name}在住</span>}
      </div>
      <h3 class="thread-title"><a href={`/t/${t.id}`}>{t.title}</a></h3>
      <p class="excerpt">{excerpt(t.body, 80)}</p>
      <div class="meta">
        <span class="nick">{t.author.nickname}</span>
        {t.author.official && <span class="badge official">運営</span>}
        <span>{t.kind === 'question' ? '回答' : '返信'} {t.reply_count}</span>
        <time datetime={isoDate(t.last_activity_at)}>{dateJst(t.last_activity_at)}</time>
      </div>
    </article>
  );
}

/** 出身地 × 住んでいる都道府県 の検索フォーム（GET /search） */
export function SearchForm({ from, to }: { from?: string; to?: string }) {
  return (
    <form class="search" action="/search" method="get">
      <label>出身地
        <select name="from" required>
          <option value="">選んでください</option>
          {REGIONS.map((r) => (
            <optgroup label={r.name}>
              {r.slug !== 'hokkaido' && <option value={r.slug} selected={from === r.slug}>{r.name}地方（全体）</option>}
              {r.prefs.map((code) => {
                const p = PREFS.find((x) => x.code === code)!;
                return <option value={p.slug} selected={from === p.slug}>{p.name}</option>;
              })}
            </optgroup>
          ))}
        </select>
      </label>
      <label>住んでいるところ
        <select name="to" required>
          <option value="">選んでください</option>
          {PREFS.map((p) => <option value={p.slug} selected={to === p.slug}>{p.name}</option>)}
        </select>
      </label>
      <button type="submit">掲示板をさがす</button>
    </form>
  );
}

/** マークダウンの本文から記号を除いて、先頭 n 文字 */
export function excerpt(body: string, n: number) {
  const plain = markdownToPlain(body);
  return plain.length > n ? `${plain.slice(0, n)}…` : plain;
}

/**
 * リッチテキストエディタ（見たままに書ける入力欄）。動きは public/board.js。
 * 書いた内容は送るときにマークダウンへ書き出してテキストエリアに入れる。表示はサーバーがマークダウンから作るので、
 * エディタに何が貼られても、公開ページに出るのは決めた書式だけ。
 * JavaScript が動かない環境ではテキストエリア（マークダウン）がそのまま使える。
 */
const COLOR_CHOICES = [
  ['', '標準'], ['red', '赤'], ['blue', '青'], ['green', '緑'], ['orange', 'オレンジ'], ['gray', 'グレー'],
] as const;
// fontSize の値（エディタ）→ 表示では s-small / s-large / s-xlarge になる
const SIZE_CHOICES = [['2', '小', 'small'], ['', '標準', ''], ['5', '大', 'large'], ['6', '特大', 'xlarge']] as const;

export function RichEditor(props: { name: string; rows: number; max: number; images: boolean; label: string; placeholder?: string }) {
  const btn = (cmd: string, title: string, label: Child) => (
    <button type="button" data-cmd={cmd} title={title} aria-label={title} aria-pressed="false">{label}</button>
  );
  return (
    <div class="rte" data-editor data-max={props.max} data-images={props.images ? '1' : undefined}>
      <div class="rte-toolbar" role="toolbar" aria-label={`${props.label}の書式`} hidden>
        {btn('h2', '見出し', '見出し')}
        {btn('h3', '小見出し', '小見出し')}
        {btn('bold', '太字', <b>B</b>)}
        {btn('italic', '斜体', <i>I</i>)}
        {btn('ul', '箇条書き', '・')}
        {btn('ol', '番号つき', '1.')}
        {btn('quote', '引用', '“ ”')}
        {btn('link', 'リンク', 'リンク')}
        <button type="button" data-pop="color" title="文字の色" aria-label="文字の色" aria-expanded="false">色</button>
        <button type="button" data-pop="size" title="文字の大きさ" aria-label="文字の大きさ" aria-expanded="false">サイズ</button>
        {btn('table', '表', '表')}
        {props.images && (
          <label class="rte-upload" title="画像（図・イラスト）を追加">
            画像<input type="file" accept="image/*" multiple data-upload />
          </label>
        )}
        <div class="rte-pop" data-for="color" role="group" aria-label="文字の色" hidden>
          {COLOR_CHOICES.map(([key, label]) => (
            <button type="button" data-cmd="color" data-value={key} title={label}>
              <span class={`swatch${key ? ` c-${key}` : ''}`}>A</span>{label}
            </button>
          ))}
        </div>
        <div class="rte-pop" data-for="size" role="group" aria-label="文字の大きさ" hidden>
          {SIZE_CHOICES.map(([value, label, cls]) => (
            <button type="button" data-cmd="size" data-value={value}>
              <span class={cls ? `s-${cls}` : undefined}>{label}</span>
            </button>
          ))}
        </div>
        <div class="rte-tabletools" role="group" aria-label="表の編集" hidden>
          <span class="hint">表：</span>
          <button type="button" data-cmd="row-add">行を追加</button>
          <button type="button" data-cmd="col-add">列を追加</button>
          <button type="button" data-cmd="row-del">行を削除</button>
          <button type="button" data-cmd="col-del">列を削除</button>
          <button type="button" data-cmd="table-del">表を削除</button>
        </div>
      </div>
      <div class="rte-area md" contenteditable role="textbox" aria-multiline="true" aria-label={props.label}
        data-placeholder={props.placeholder ?? ''} style={`min-height:${props.rows * 1.7}em`} hidden></div>
      <textarea name={props.name} rows={props.rows} maxlength={props.max} required aria-label={props.label}
        placeholder={props.placeholder}></textarea>
      <p class="hint rte-hint">
        <span class="rte-count" hidden></span>
        {props.images
          ? '画像は「画像」ボタンのほか、貼り付けやドラッグでも追加できます。縮小して位置情報を消してから載せます。'
          : ''}
      </p>
    </div>
  );
}

/** サーバーで変換済みの（安全な）HTML を入れる */
export function Markdown({ html }: { html: string }) {
  return <div class="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

export const boardLink = (t: ThreadItem) => boardPath(t.origin, t.residence);
