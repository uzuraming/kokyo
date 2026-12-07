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

// ---- マークダウンの入力欄 ---------------------------------------------------------

/** 選んでいる範囲を before/after で囲む（選んでいなければ placeholder を入れて選ぶ） */
function wrap(ta, before, after = '', placeholder = '') {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e) || placeholder;
  ta.setRangeText(before + sel + after, s, e, 'end');
  ta.setSelectionRange(s + before.length, s + before.length + sel.length);
  ta.focus();
}

/** カーソルのある行（選んでいる行）の先頭に prefix をつける */
function prefixLines(ta, prefix) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const lineStart = value.lastIndexOf('\n', s - 1) + 1;
  const block = value.slice(lineStart, e);
  ta.setRangeText(block.split('\n').map((l) => prefix + l).join('\n'), lineStart, e, 'end');
  ta.focus();
}

function insertAtCursor(ta, text) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  // 画像は独立した段落にする（直前が箇条書きでも、その項目に吸いこまれないよう空行をはさむ）
  const before = value.slice(0, s);
  const nl = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  ta.setRangeText(`${nl}${text}\n\n`, s, e, 'end');
  ta.focus();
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

for (const ed of document.querySelectorAll('[data-editor]')) {
  const ta = ed.querySelector('textarea');
  const preview = ed.querySelector('.md-preview');
  const toolbar = ed.querySelector('.md-toolbar');
  const isReply = ed.dataset.reply === '1';

  ed.addEventListener('click', guard(async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      const showPreview = tab.dataset.tab === 'preview';
      for (const t of ed.querySelectorAll('[data-tab]')) {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-pressed', String(t === tab));
      }
      ta.hidden = showPreview;
      toolbar.hidden = showPreview;
      preview.hidden = !showPreview;
      if (showPreview) {
        preview.textContent = '読み込み中…';
        const { html } = await api('POST', '/board/preview', { body: ta.value, reply: isReply });
        // サーバーが変換した HTML（生の HTML は使えない設定で変換している）
        preview.innerHTML = html || '<p class="hint">まだ何も書かれていません</p>';
      }
      return;
    }
    const btn = e.target.closest('[data-md]');
    if (!btn) return;
    switch (btn.dataset.md) {
      case 'heading': prefixLines(ta, '## '); break;
      case 'bold': wrap(ta, '**', '**', '太字'); break;
      case 'list': prefixLines(ta, '- '); break;
      case 'link': wrap(ta, '[', '](https://)', 'リンクの文字'); break;
    }
  }));

  ed.querySelector('[data-upload]')?.addEventListener('change', guard(async (e) => {
    const input = e.target;
    const files = [...input.files];
    input.value = '';
    for (const file of files) {
      toast(`「${file.name}」をアップロードしています…`);
      const { markdown } = await upload(file);
      insertAtCursor(ta, markdown.replace('![]', '![図]'));
    }
    toast('画像を追加しました。「プレビュー」で確認できます');
  }));
}
