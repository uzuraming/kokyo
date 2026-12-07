// 掲示板のマークダウン（依存なしの小さな実装）。
// 利用者が書いたものなので、出力は「すべてエスケープしたうえで、決めたタグだけを組み立てる」作りにしている。
// 生の HTML は書いても文字として表示される。
//
// 使える書き方：
//   # 見出し（ページの h1 はタイトルなので1段下げて h2〜h6）
//   段落（改行はそのまま改行）、--- 区切り線、> 引用、- / * / 1. 箇条書き、``` コード ```
//   **太字**、*斜体*、`コード`、[文字](URL)、URL の自動リンク、![説明](/img/<id>)
//   \* のようにバックスラッシュをつけた記号はそのままの文字（リッチテキストエディタが書き出すときに使う）
//   | 表 | の | 行 |（2行目は | --- | --- |。1行目が見出し）
//   {red large:文字} 文字の色・大きさ（独自の書き方。決まった色・大きさの名前だけ。class にして出す）
// 制限：
//   - リンクは http / https と、このサイト内のパス（/...）だけ。外部リンクには nofollow ugc をつける
//   - 画像はこのサイトにアップロードしたもの（/img/<id>）だけ。返信では画像を出さない

export const IMAGE_PATH_RE = /^\/img\/([0-9a-f-]{36})$/;
const IMAGE_REF_RE = /\/img\/([0-9a-f-]{36})/g;

export type ImageInfo = { width: number; height: number };
type Opts = { allowImages: boolean; images?: Map<string, ImageInfo> };

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ESC[ch]);

const isExternal = (url: string) => /^https?:\/\/[^\s]+$/i.test(url);
const isInternal = (url: string) => /^\/(?!\/)[^\s\\]*$/.test(url);

// ---- インライン ----------------------------------------------------------------

// 文字の色と大きさ（エディタのパレットと同じ。ここにない名前は書式にしない）
export const TEXT_COLORS = ['red', 'blue', 'green', 'orange', 'gray'] as const;
export const TEXT_SIZES = ['small', 'large', 'xlarge'] as const;
const STYLE_KEY = `(?:${[...TEXT_COLORS, ...TEXT_SIZES].join('|')})`;
const STYLE_SRC = `\\{(${STYLE_KEY}(?: ${STYLE_KEY})*):((?:\\\\[{}]|[^{}\\n])+)\\}`;

const ESCAPABLE = /\\([\\`*_{}[\]()#+\-.!>|~])/;

// 先に出てきたものから順に解釈する
const INLINE_RE = new RegExp([
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/.source,               // 1,2: `code`
  /!\[([^\]\n]*)\]\(([^)\s]+)\)/.source,                       // 3,4: ![alt](src)
  /\[([^\]\n]+)\]\(([^)\s]+)\)/.source,                        // 5,6: [text](href)
  /\*\*(?=\S)([\s\S]*?\S)\*\*/.source,                         // 7:   **strong**
  /\*(?=[^\s*])([\s\S]*?[^\s*])\*/.source,                     // 8:   *em*
  /(https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&*+,;=%()]+)/.source, // 9:   bare URL（URL に使える ASCII だけ。日本語が続いても区切れる）
  ESCAPABLE.source,                                            // 10:  \* などの記号そのもの
  STYLE_SRC,                                                   // 11,12: {red large:文字}
].join('|'), 'g');

function linkHtml(href: string, inner: string) {
  if (isExternal(href)) return `<a href="${escapeHtml(href)}" rel="nofollow ugc noopener" target="_blank">${inner}</a>`;
  if (isInternal(href)) return `<a href="${escapeHtml(href)}">${inner}</a>`;
  return inner; // 使えない URL は文字だけ
}

function inline(src: string, opts: Opts, inLink = false): string {
  let out = '';
  let last = 0;
  const re = new RegExp(INLINE_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    out += escapeHtml(src.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] !== undefined) {
      out += `<code>${escapeHtml(m[2])}</code>`;
    } else if (m[4] !== undefined) {
      out += imageHtml(m[3], m[4], opts);
    } else if (m[6] !== undefined) {
      const text = inline(m[5], opts, true);
      out += inLink ? text : linkHtml(m[6], text);
    } else if (m[7] !== undefined) {
      out += `<strong>${inline(m[7], opts, inLink)}</strong>`;
    } else if (m[8] !== undefined) {
      out += `<em>${inline(m[8], opts, inLink)}</em>`;
    } else if (m[9] !== undefined) {
      // 文末の句読点や閉じかっこは URL に含めない
      const url = m[9].replace(/[.,!?;:)\]、。]+$/, '');
      const rest = m[9].slice(url.length);
      out += (inLink ? escapeHtml(url) : linkHtml(url, escapeHtml(url))) + escapeHtml(rest);
    } else if (m[10] !== undefined) {
      out += escapeHtml(m[10]);
    } else if (m[12] !== undefined) {
      out += styledHtml(m[11], inline(m[12], opts, inLink));
    }
  }
  return out + escapeHtml(src.slice(last));
}

/** 色・大きさは1つずつ。class は決まった名前からしか作らない */
function styledHtml(keys: string, inner: string) {
  const list = keys.split(' ');
  const color = list.filter((k) => (TEXT_COLORS as readonly string[]).includes(k)).pop();
  const size = list.filter((k) => (TEXT_SIZES as readonly string[]).includes(k)).pop();
  const cls = [color && `c-${color}`, size && `s-${size}`].filter(Boolean).join(' ');
  return cls ? `<span class="${cls}">${inner}</span>` : inner;
}

function imageHtml(alt: string, src: string, opts: Opts) {
  const m = IMAGE_PATH_RE.exec(src);
  const info = m ? opts.images?.get(m[1]) : undefined;
  // 画像を出さない場所・よその画像・存在しない画像は、代わりの文字だけ
  if (!opts.allowImages || !info) return alt ? `<span class="img-alt">[画像: ${escapeHtml(alt)}]</span>` : '';
  return `<img src="${src}" alt="${escapeHtml(alt)}" width="${info.width}" height="${info.height}" loading="lazy" decoding="async">`;
}

// ---- ブロック ----------------------------------------------------------------

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const HR = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
const UL = /^[ \t]*[-*+][ \t]+(.*)$/;
const OL = /^[ \t]*\d{1,9}[.)][ \t]+(.*)$/;
const QUOTE = /^[ \t]*>[ \t]?(.*)$/;
const FENCE = /^[ \t]*(```|~~~)/;
const TABLE_ROW = /^[ \t]*\|.*\|[ \t]*$/;
const TABLE_SEP = /^[ \t]*\|([ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*$/;
const MAX_COLUMNS = 20;

const isTableStart = (lines: string[], i: number) =>
  TABLE_ROW.test(lines[i]) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]);

/** | a | b \| c | → ['a', 'b \| c']（\| は区切りにしない） */
function cells(line: string): string[] {
  const body = line.trim().slice(1, -1);
  const out: string[] = [];
  let cur = '';
  for (let k = 0; k < body.length; k += 1) {
    if (body[k] === '\\' && k + 1 < body.length) { cur += body[k] + body[k + 1]; k += 1; continue; }
    if (body[k] === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += body[k];
  }
  out.push(cur.trim());
  return out;
}

function tableHtml(head: string[], rows: string[][], opts: Opts) {
  const n = Math.min(head.length, MAX_COLUMNS);
  const row = (cs: string[], tag: 'th' | 'td') =>
    `<tr>${Array.from({ length: n }, (_, k) => `<${tag}>${inline(cs[k] ?? '', opts)}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${row(head, 'th')}</thead><tbody>${rows.map((r) => row(r, 'td')).join('')}</tbody></table>`;
}

function blocks(lines: string[], opts: Opts, depth: number): string {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i += 1; // 閉じ
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const level = Math.min(h[1].length + 1, 6);
      out.push(`<h${level}>${inline(h[2], opts)}</h${level}>`);
      i += 1;
      continue;
    }
    if (HR.test(line)) { out.push('<hr>'); i += 1; continue; }
    if (isTableStart(lines, i)) {
      const head = cells(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(tableHtml(head, rows, opts));
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])![1]);
      out.push(`<blockquote>${depth < 3 ? blocks(body, opts, depth + 1) : `<p>${body.map((l) => inline(l, opts)).join('<br>')}</p>`}</blockquote>`);
      continue;
    }
    const list = UL.test(line) ? UL : OL.test(line) ? OL : null;
    if (list) {
      const items: string[] = [];
      while (i < lines.length && list.test(lines[i])) {
        let item = list.exec(lines[i++])![1];
        // 字下げした続きの行は同じ項目
        while (i < lines.length && /^[ \t]{2,}\S/.test(lines[i]) && !UL.test(lines[i]) && !OL.test(lines[i])) item += `\n${lines[i++].trim()}`;
        items.push(`<li>${item.split('\n').map((l) => inline(l, opts)).join('<br>')}</li>`);
      }
      const tag = list === UL ? 'ul' : 'ol';
      out.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }
    // 段落：空行・ほかのブロックが来るまで。改行は <br>
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !isTableStart(lines, i)
      && !HR.test(lines[i]) && !QUOTE.test(lines[i]) && !UL.test(lines[i]) && !OL.test(lines[i])) {
      para.push(lines[i++]);
    }
    out.push(`<p>${para.map((l) => inline(l.trim(), opts)).join('<br>')}</p>`);
  }
  return out.join('\n');
}

/** マークダウンを HTML に。images は本文で使ってよい画像（id → 縦横） */
export function renderMarkdown(src: string, opts: Opts): string {
  return blocks(src.replace(/\r\n?/g, '\n').split('\n'), opts, 0);
}

/** 抜粋・meta description・構造化データ用に、記号を除いた文字だけにする */
export function markdownToPlain(src: string): string {
  return src
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*(```|~~~).*$/gm, '')
    .replace(/!\[([^\]\n]*)\]\([^)\s]+\)/g, '')
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*([-*+]|\d{1,9}[.)])[ \t]+/gm, '')
    .replace(/^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(/\*\*(\S[\s\S]*?)\*\*/g, '$1')
    .replace(/\*(\S[\s\S]*?)\*/g, '$1')
    .replace(/`+([^`]+)`+/g, '$1')
    .replace(new RegExp(STYLE_SRC, 'g'), '$2')
    .replace(/^[ \t]*\|([ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*$/gm, '')
    .replace(/(?<!\\)\|/g, ' ')
    .replace(new RegExp(ESCAPABLE.source, 'g'), '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 本文から参照している画像の id を取り出す（重複なし） */
export function imageIdsIn(src: string): string[] {
  return [...new Set([...src.matchAll(IMAGE_REF_RE)].map((m) => m[1]))];
}
