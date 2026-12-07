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
