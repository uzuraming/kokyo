// 公開ページ（SSR）の書き込み操作。表示は全部サーバーが作るので、ここは送信と再読み込みだけ。

const toastEl = document.getElementById('toast');
let timer;
function toast(message, kind = 'info') {
  if (!toastEl) return;
  toastEl.className = `toast ${kind}`;
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { toastEl.hidden = true; }, 4000);
}

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? '通信に失敗しました');
  return data;
}

const guard = (fn) => async (e) => {
  try { await fn(e); } catch (err) { toast(err.message, 'error'); }
};

// スレッドを立てる
document.querySelector('form[data-form=thread]')?.addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    // f.title はフォーム自身の title 属性になるので elements から引く
    const el = f.elements;
    const { url } = await api('POST', '/board/threads', {
      origin: el.origin.value, to: f.dataset.to, kind: el.kind.value, title: el.title.value, body: el.body.value,
    });
    location.href = url;
  } finally { btn.disabled = false; }
}));

// 返信・回答
document.querySelector('form[data-form=reply]')?.addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  const f = e.target;
  const { id } = await api('POST', `/board/threads/${f.dataset.thread}/replies`, { body: f.body.value });
  location.hash = `r-${id}`;
  location.reload();
}));

// ボタン類
const report = document.getElementById('report');
let reportTarget = null;
report?.addEventListener('close', guard(async () => {
  const f = report.querySelector('form');
  const target = reportTarget;
  reportTarget = null;
  if (report.returnValue !== 'send' || !target) { f.reset(); return; }
  if (!f.reason.value) { toast('理由を選んでください', 'error'); return; }
  await api('POST', '/reports', { ...target, reason: f.reason.value, note: f.note.value || undefined });
  f.reset();
  toast('通報を受け付けました。ご協力ありがとうございます');
}));

document.addEventListener('click', guard(async (e) => {
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  const d = b.dataset;
  switch (d.action) {
    case 'solve':
      await api('POST', `/board/threads/${d.thread}/solve`, { reply_id: d.reply || null });
      location.reload();
      break;
    case 'delete-thread':
      if (!confirm('このスレッドを削除しますか？')) return;
      await api('DELETE', `/board/threads/${d.id}`);
      location.href = d.back;
      break;
    case 'delete-reply':
      if (!confirm('この返信を削除しますか？')) return;
      await api('DELETE', `/board/replies/${d.id}`);
      location.reload();
      break;
    case 'report':
      reportTarget = { target_type: d.type, target_id: d.id };
      report.showModal();
      break;
  }
}));

// ---- リッチテキストエディタ ------------------------------------------------------
// contenteditable で見たままに書き、送る前にマークダウンへ書き出してテキストエリアに入れる。
// 公開ページの HTML はサーバーがマークダウンから作り直すので、ここで扱う DOM は表示用でしかない。

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR', 'FIGURE', 'TABLE', 'SECTION', 'ARTICLE']);
const IMG_SRC = /^\/img\/[0-9a-f-]{36}$/;

/** マークダウンの記号として読まれないように、文字の記号をエスケープする */
const escText = (t) => t.replace(/[\\`*_[\]]/g, '\\$&');
/** 行の先頭で見出し・箇条書き・引用・区切り線と読まれないようにする */
const escLineStart = (line) => line
  .replace(/^(\s*)([#>+-])/, '$1\\$2')
  .replace(/^(\s*\d+)([.)])/, '$1\\$2');

/** 太字などの記号は空白の内側に置く（「**太字 **」は太字にならないため） */
function emphasize(inner, mark) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : inner;
}

function inlineMd(node) {
  let out = '';
  for (const n of node.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) { out += escText(n.nodeValue.replace(/[\n ]/g, ' ')); continue; }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    switch (n.tagName) {
      case 'BR': out += '\n'; break;
      case 'B': case 'STRONG': out += emphasize(inlineMd(n), '**'); break;
      case 'I': case 'EM': out += emphasize(inlineMd(n), '*'); break;
      case 'CODE': out += n.textContent ? `\`${n.textContent.replace(/`/g, '')}\`` : ''; break;
      case 'A': {
        const href = n.getAttribute('href') || '';
        const text = inlineMd(n).replace(/\n/g, ' ');
        const ok = /^(https?:\/\/|\/(?!\/))\S*$/.test(href) && text.trim();
        out += ok ? `[${text}](${href.replace(/[()]/g, encodeURIComponent)})` : text;
        break;
      }
      case 'IMG': {
        const src = n.getAttribute('src') || '';
        if (IMG_SRC.test(src)) out += `![${escText(n.alt || '図')}](${src})`;
        break;
      }
      default: out += BLOCK_TAGS.has(n.tagName) ? `\n${inlineMd(n)}\n` : inlineMd(n);
    }
  }
  return out;
}

/** ブロックの中身を行ごとにエスケープし、前後の空行を落とす */
function lines(md) {
  return md.split('\n').map((l) => escLineStart(l.trimEnd())).join('\n').replace(/^\n+|\n+$/g, '').replace(/\n{2,}/g, '\n');
}
const hasBlockChild = (el) => [...el.children].some((c) => BLOCK_TAGS.has(c.tagName));
const oneLine = (el) => inlineMd(el).replace(/\s+/g, ' ').trim();

function blocksMd(root) {
  const out = [];
  let run = null; // ブロックに入っていない地の文（文字や太字）をまとめる入れ物
  const flush = () => {
    if (run) { const t = lines(inlineMd(run)); if (t.trim()) out.push(t); }
    run = null;
  };
  for (const n of root.childNodes) {
    const isBlock = n.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(n.tagName);
    if (!isBlock) {
      if (!run) run = document.createElement('div');
      run.appendChild(n.cloneNode(true));
      continue;
    }
    flush();
    const tag = n.tagName;
    if (tag === 'H1' || tag === 'H2') { const t = oneLine(n); if (t) out.push(`# ${t}`); }
    else if (/^H[3-6]$/.test(tag)) { const t = oneLine(n); if (t) out.push(`## ${t}`); }
    else if (tag === 'HR') out.push('---');
    else if (tag === 'PRE') out.push('```\n' + n.textContent.replace(/```/g, "'''") + '\n```');
    else if (tag === 'UL' || tag === 'OL') {
      // 入れ子の箇条書きは1段にならす
      const items = [...n.querySelectorAll('li')].filter((li) => !li.querySelector('li'));
      const md = items
        .map((li) => lines(inlineMd(li)).replace(/\n/g, '\n  '))
        .filter((t) => t.trim())
        .map((t, idx) => `${tag === 'OL' ? `${idx + 1}.` : '-'} ${t}`)
        .join('\n');
      if (md) out.push(md);
    } else if (tag === 'BLOCKQUOTE') {
      const inner = blocksMd(n);
      if (inner) out.push(inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'));
    } else if (hasBlockChild(n)) {
      const inner = blocksMd(n);
      if (inner) out.push(inner);
    } else {
      const t = lines(inlineMd(n));
      if (t.trim()) out.push(t);
    }
  }
  flush();
  return out.join('\n\n');
}

/** エディタの中身をマークダウンにする */
function toMarkdown(area) {
  return blocksMd(area).replace(/\n{3,}/g, '\n\n').trim();
}

/** 画像を縮小・再エンコードする（ブラウザ側でも位置情報などのメタデータが落ちる）。SVG もここで画像になる */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let w = img.naturalWidth || 1200;
    let h = img.naturalHeight || 900;
    const scale = Math.min(1, 1600 / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (file.type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(img, 0, 0, w, h);
    const toBlob = (type, q) => new Promise((r) => canvas.toBlob(r, type, q));
    let blob = await toBlob('image/webp', 0.85);
    // WebP で書き出せないブラウザでは、透過がありうる PNG は PNG、それ以外は JPEG
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function upload(file) {
  const blob = await shrink(file).catch(() => { throw new Error(`「${file.name}」は画像として読み込めませんでした`); });
  const res = await fetch('/api/images', {
    method: 'POST', body: blob, headers: { 'Content-Type': blob.type }, credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? '画像を送れませんでした');
  return data;
}

/** カーソルのある、エディタ直下のブロック */
function currentBlock(area) {
  const sel = getSelection();
  let n = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
  if (!n || !area.contains(n) || n === area) return null;
  while (n.parentNode && n.parentNode !== area) n = n.parentNode;
  return n;
}

function closestIn(area, tag) {
  const sel = getSelection();
  let n = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
  while (n && n !== area) {
    if (n.nodeType === Node.ELEMENT_NODE && n.tagName === tag) return n;
    n = n.parentNode;
  }
  return null;
}

function placeCaret(node, offset = 0) {
  const r = document.createRange();
  r.setStart(node, offset);
  r.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

/** 画像を、カーソルのあるブロックのうしろに独立した段落として入れる */
function insertImage(area, src) {
  const p = document.createElement('p');
  const img = document.createElement('img');
  img.src = src;
  img.alt = '図';
  p.appendChild(img);
  const block = currentBlock(area);
  const blockIsEmpty = block && block.nodeType === Node.ELEMENT_NODE && !block.textContent.trim() && !block.querySelector('img');
  if (blockIsEmpty) block.replaceWith(p);
  else if (block) block.after(p);
  else area.appendChild(p);
  // 画像のあとに続きを書けるよう、空の段落を用意してカーソルを置く
  let next = p.nextSibling;
  if (!next) {
    next = document.createElement('p');
    next.appendChild(document.createElement('br'));
    p.after(next);
  }
  placeCaret(next);
}

function setupEditor(ed) {
  const ta = ed.querySelector('textarea');
  const area = ed.querySelector('.rte-area');
  const toolbar = ed.querySelector('.rte-toolbar');
  const count = ed.querySelector('.rte-count');
  const max = Number(ed.dataset.max);
  const allowImages = ed.dataset.images === '1';

  // JavaScript が動くときだけエディタに切り替える（動かなければテキストエリアでマークダウンを書く）
  ta.hidden = true;
  ta.required = false;
  area.hidden = false;
  toolbar.hidden = false;
  count.hidden = false;
  if (ta.value.trim()) area.textContent = ta.value;
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* 対応していないブラウザ */ }

  const sync = () => {
    ta.value = toMarkdown(area);
    area.classList.toggle('empty', !area.textContent.trim() && !area.querySelector('img'));
    count.textContent = `${ta.value.length.toLocaleString()} / ${max.toLocaleString()}`;
    count.classList.toggle('over', ta.value.length > max);
  };
  const refreshButtons = () => {
    const tag = currentBlock(area)?.tagName;
    const state = {
      h2: tag === 'H2',
      h3: tag === 'H3',
      quote: !!closestIn(area, 'BLOCKQUOTE'),
      ul: !!closestIn(area, 'UL'),
      ol: !!closestIn(area, 'OL'),
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      link: !!closestIn(area, 'A'),
    };
    for (const b of toolbar.querySelectorAll('[data-cmd]')) b.setAttribute('aria-pressed', String(!!state[b.dataset.cmd]));
  };
  area.addEventListener('input', sync);
  document.addEventListener('selectionchange', () => {
    if (area.contains(getSelection().anchorNode)) refreshButtons();
  });
  sync();

  const toggleBlock = (tag) => {
    const inside = tag === 'BLOCKQUOTE' ? !!closestIn(area, 'BLOCKQUOTE') : currentBlock(area)?.tagName === tag;
    document.execCommand('formatBlock', false, inside ? 'p' : tag.toLowerCase());
  };

  async function addImages(files) {
    if (!allowImages) throw new Error('返信には画像を載せられません');
    for (const file of files) {
      toast(`「${file.name || '画像'}」をアップロードしています…`);
      const { url } = await upload(file);
      area.focus();
      insertImage(area, url);
      sync();
    }
    toast('画像を追加しました');
  }
  const imageFiles = (list) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'));

  // ボタンを押してもエディタの選択範囲が外れないようにする
  toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('[data-cmd]')) e.preventDefault(); });
  toolbar.addEventListener('click', guard(async (e) => {
    const b = e.target.closest('[data-cmd]');
    if (!b) return;
    area.focus();
    switch (b.dataset.cmd) {
      case 'h2': toggleBlock('H2'); break;
      case 'h3': toggleBlock('H3'); break;
      case 'quote': toggleBlock('BLOCKQUOTE'); break;
      case 'bold': document.execCommand('bold'); break;
      case 'italic': document.execCommand('italic'); break;
      case 'ul': document.execCommand('insertUnorderedList'); break;
      case 'ol': document.execCommand('insertOrderedList'); break;
      case 'link': {
        if (closestIn(area, 'A')) { document.execCommand('unlink'); break; }
        const input = prompt('リンク先の URL', 'https://');
        const url = input?.trim();
        if (!url || url === 'https://') break;
        if (!/^https?:\/\/\S+$/.test(url)) throw new Error('URL は http:// か https:// で始めてください');
        if (getSelection().isCollapsed) document.execCommand('insertText', false, url);
        else document.execCommand('createLink', false, url);
        break;
      }
    }
    sync();
    refreshButtons();
  }));

  // 貼り付け：画像はアップロード、文字は書式を落として入れる（よそのページの見た目を持ちこまない）
  area.addEventListener('paste', guard(async (e) => {
    e.preventDefault();
    const files = imageFiles(e.clipboardData?.files);
    if (files.length) { await addImages(files); return; }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text) document.execCommand('insertText', false, text);
  }));

  // ドラッグ＆ドロップ：画像ファイルはアップロード、よそからの文字は書式を落とす。エディタ内の移動はそのまま
  let dragFromInside = false;
  area.addEventListener('dragstart', () => { dragFromInside = true; });
  area.addEventListener('dragend', () => { dragFromInside = false; });
  area.addEventListener('drop', guard(async (e) => {
    if (dragFromInside) return;
    e.preventDefault();
    const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (pos) { getSelection().removeAllRanges(); getSelection().addRange(pos); }
    const files = imageFiles(e.dataTransfer?.files);
    if (files.length) { await addImages(files); return; }
    const text = e.dataTransfer?.getData('text/plain') ?? '';
    if (text) document.execCommand('insertText', false, text);
  }));

  ed.querySelector('[data-upload]')?.addEventListener('change', guard(async (e) => {
    const input = e.target;
    const files = imageFiles(input.files);
    input.value = '';
    await addImages(files);
  }));

  // 送る直前に最新の内容を書き出し、空・長すぎるときは止める（フォームの送信処理より先に動く）
  ta.form?.addEventListener('submit', (e) => {
    sync();
    const problem = !ta.value.trim() ? '本文を入力してください'
      : ta.value.length > max ? `本文が長すぎます（${ta.value.length} / ${max}字）` : null;
    if (!problem) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    toast(problem, 'error');
    area.focus();
  }, true);
}

for (const ed of document.querySelectorAll('[data-editor]')) setupEditor(ed);
