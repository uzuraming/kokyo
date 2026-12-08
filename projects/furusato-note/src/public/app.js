// ふるさとノート 画面（ビルド不要の素の JS）
// 利用者の入力は必ず textContent で入れる（innerHTML は使わない）
import {
  PREFS, CITIES, cityName, prefName, KINDS, TYPES, CATEGORIES, REPORT_REASONS,
} from './labels.js';

const app = document.getElementById('app');
const state = { me: null };

// ---- 小道具 ----------------------------------------------------------------

/** h('div.card', {onclick}, child, ...) */
function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? '通信に失敗しました', res.status);
  return data;
}

let toastTimer;
function toast(message, kind = 'info') {
  let el = document.getElementById('toast');
  if (!el) { el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(el); }
  el.className = `toast ${kind}`;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

/** 失敗したら画面にメッセージを出すだけの包み */
const guard = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) { toast(e.message, 'error'); }
};

function ago(t) {
  const s = Math.floor(Date.now() / 1000) - t;
  if (s < 60) return 'たった今';
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  if (s < 86400) return `${Math.floor(s / 3600)}時間前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}日前`;
  return dateJst(t);
}
function dateJst(t) {
  const d = new Date((t + 9 * 3600) * 1000);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
/** 期限（翌日 0:00 JST）→ その日の表示 */
const untilLabel = (t) => `${dateJst(t - 1)}まで`;
function todayJst(offsetDays = 0) {
  const d = new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

// ---- ルーティング -------------------------------------------------------------

function go(path, replace = false) {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  render();
}
window.addEventListener('popstate', () => render());
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
const link = (href, ...children) => h('a', { href, 'data-link': true }, ...children);

async function render() {
  const path = location.pathname;
  const params = new URLSearchParams(location.search);
  window.scrollTo(0, 0);

  if (path === '/app/register') return showRegister();
  if (!state.me) return showLogin();

  let m;
  if (path === '/app' || path === '/app/' || path === '/app/hometown') return showFeed(path === '/app/hometown' ? 'hometown' : 'city', params);
  if (path === '/app/issues') return showIssues(params);
  if (path === '/app/new') return showCompose(params);
  if ((m = /^\/app\/posts\/([0-9a-f-]{36})$/.exec(path))) return showPost(m[1]);
  if (path === '/app/me') return showMe();
  if (path === '/app/admin' && state.me.role === 'admin') return showAdmin(params);
  if (path === '/app/admin/inquiries' && state.me.role === 'admin') return showInquiries(params);
  return layout(h('p.empty', 'ページが見つかりません。'), link('/app', 'ホームへ'));
}

// ---- 共通の枠 -------------------------------------------------------------------

function layout(...content) {
  const me = state.me;
  const tab = (href, label) => {
    const active = location.pathname === href;
    return h('a', { href, 'data-link': true, class: active ? 'active' : null, 'aria-current': active ? 'page' : null }, label);
  };
  app.replaceChildren(...[
    h('header.top',
      h('a.brand', { href: '/app', 'data-link': true }, 'ふるさとノート'),
      h('span.row',
        h('a.me', { href: '/' }, '掲示板'),
        me && h('a.me', { href: '/app/me', 'data-link': true }, me.nickname))),
    me && h('nav.tabs',
      tab('/app', '同じ街'),
      tab('/app/hometown', '同郷'),
      tab('/app/issues', '困りごと'),
      me.role === 'admin' && tab('/app/admin', '管理')),
    h('main', ...content),
    me && location.pathname !== '/app/new' && h('a.fab', { href: '/app/new', 'data-link': true, 'aria-label': '投稿する' }, '＋ 投稿'),
  ].filter(Boolean));
}

// ---- ログイン・登録 ----------------------------------------------------------------

function showLogin() {
  const devForm = ['localhost', '127.0.0.1'].includes(location.hostname) && h('form.dev', {
    onsubmit: (e) => {
      e.preventDefault();
      location.href = `/auth/dev-login?as=${encodeURIComponent(e.target.as.value || 'dev')}`;
    },
  },
  h('p.hint', '開発用ログイン（DEV_LOGIN=1 のときだけ使えます）'),
  h('div.row', h('input', { name: 'as', placeholder: '名前（例: taro）', 'aria-label': '開発用ログインの名前' }),
    h('button.secondary', { type: 'submit' }, '入る')));

  app.replaceChildren(h('main.center',
    h('h1.logo', 'ふるさとノート'),
    h('p.lead', '故郷を離れて暮らす人どうしで、', h('br'), '街の困りごとやお得情報を分け合う場所。'),
    h('ul.points',
      h('li', '同じ街に住む人、同じ出身地の人とだけつながります'),
      h('li', '公開されるのは「どの市に住んでいるか」まで'),
      h('li', 'メールアドレスや名前は受け取りません')),
    h('a.button.wide', { href: '/auth/google' }, 'Google でログイン'),
    devForm,
  ));
}

function citySelect(name, current) {
  const known = current && CITIES[current];
  const select = h('select', { name: `${name}_pick`, required: true, 'aria-label': '今住んでいる市' },
    h('option', { value: '' }, '選んでください'),
    Object.entries(CITIES).map(([code, label]) =>
      h('option', { value: code, selected: code === current }, `${label}（${prefName(code.slice(0, 2))}）`)),
    h('option', { value: 'other', selected: !!current && !known }, 'その他（コードを入力）'));
  const other = h('input', {
    name: `${name}_other`, inputmode: 'numeric', pattern: '\\d{5}', maxlength: 5,
    placeholder: '全国地方公共団体コード 5桁', 'aria-label': '市のコード',
    value: current && !known ? current : '',
  });
  const otherWrap = h('div.other', other,
    h('p.hint', '区や町名は登録しません。政令指定都市以外はコード（例: 高知市なら 39201）を入れてください。'));
  const sync = () => { otherWrap.hidden = select.value !== 'other'; other.required = select.value === 'other'; };
  select.addEventListener('change', sync);
  sync();
  return {
    el: h('div', select, otherWrap),
    value: () => (select.value === 'other' ? other.value.trim() : select.value),
  };
}

function showRegister() {
  const city = citySelect('city');
  const form = h('form.stack', {
    onsubmit: guard(async (e) => {
      e.preventDefault();
      const f = e.target;
      const res = await api('POST', '/register', {
        nickname: f.nickname.value,
        hometown_pref: f.hometown_pref.value,
        city_code: city.value(),
        kind: f.kind.value,
        is_adult: f.is_adult.checked,
        agree_terms: f.agree_terms.checked,
      });
      await loadMe();
      toast(`ようこそ、${res.nickname}さん`);
      // ログイン前に見ていた公開ページがあれば、そこへ戻す
      if (res.next && !res.next.startsWith('/app')) { location.href = res.next; return; }
      go(res.next || '/app', true);
    }),
  },
  h('label', 'ニックネーム', h('input', { name: 'nickname', maxlength: 20, required: true, autocomplete: 'off' })),
  h('label', '出身地（都道府県）',
    h('select', { name: 'hometown_pref', required: true },
      h('option', { value: '' }, '選んでください'),
      Object.entries(PREFS).map(([code, label]) => h('option', { value: code }, label)))),
  h('label', '今住んでいる市', city.el),
  h('fieldset', h('legend', 'あなたは'),
    h('label.inline', h('input', { type: 'radio', name: 'kind', value: 'migrant', required: true }), '移住組（働いている・暮らしている）'),
    h('label.inline', h('input', { type: 'radio', name: 'kind', value: 'student' }), '学生')),
  h('label.inline', h('input', { type: 'checkbox', name: 'is_adult', required: true }), '18歳以上です'),
  h('label.inline', h('input', { type: 'checkbox', name: 'agree_terms', required: true }),
    h('span', h('a', { href: '/terms', target: '_blank' }, '利用規約'), 'と', h('a', { href: '/privacy', target: '_blank' }, 'プライバシーポリシー'), 'に同意します')),
  h('p.hint', '生年月日は保存しません。外部サイトへのリンクは登録から7日後に貼れるようになります。'),
  h('button', { type: 'submit' }, '登録してはじめる'));

  app.replaceChildren(h('main', h('h1', 'プロフィール登録'), form));
}

// ---- 投稿カード -----------------------------------------------------------------

function authorLine(author, t) {
  return h('div.meta',
    h('span.nick', author.nickname),
    h('span.kind', KINDS[author.kind] ?? ''),
    h('span.time', ago(t)));
}

function typeBadge(p) {
  const badges = [h(`span.badge.${p.type}`, TYPES[p.type] ?? p.type)];
  if (p.type === 'issue') {
    badges.push(h('span.badge.cat', CATEGORIES[p.category] ?? p.category));
    badges.push(h(`span.badge.${p.solved ? 'solved' : 'open'}`, p.solved ? '解決' : '受付中'));
  }
  if (p.expires_at) badges.push(h('span.badge.until', untilLabel(p.expires_at)));
  return h('div.badges', badges);
}

function reactionButtons(p) {
  const btn = (kind, label) => {
    const b = h('button.react', { type: 'button', 'aria-pressed': String(!!p.reacted[kind]) }, label);
    b.addEventListener('click', guard(async (e) => {
      e.stopPropagation();
      const on = !p.reacted[kind];
      await api(on ? 'PUT' : 'DELETE', `/posts/${p.id}/reactions/${kind}`);
      p.reacted[kind] = on;
      b.setAttribute('aria-pressed', String(on));
    }));
    return b;
  };
  return [btn('wakaru', 'わかる'), btn('otsukare', 'おつかれ')];
}

function postCard(p, { detail = false, onRemoved } = {}) {
  const card = h(`article.card${detail ? '.detail' : ''}`,
    typeBadge(p),
    h('p.body', p.body),
    authorLine(p.author, p.created_at),
    h('div.actions',
      reactionButtons(p),
      !detail && link(`/app/posts/${p.id}`, p.type === 'issue' ? `回答 ${p.reply_count}` : `返信 ${p.reply_count}`),
      moreMenu({ kind: 'post', item: p, onRemoved })));
  if (!detail) {
    card.classList.add('clickable');
    card.addEventListener('click', (e) => {
      if (e.target.closest('button, a, details, dialog')) return;
      go(`/app/posts/${p.id}`);
    });
  }
  return card;
}

/** …メニュー：自分のものなら削除、他人のものなら通報・ブロック */
function moreMenu({ kind, item, onRemoved }) {
  const items = [];
  if (item.mine) {
    items.push(h('button', {
      type: 'button',
      onclick: guard(async () => {
        if (!confirm(kind === 'post' ? 'この投稿を削除しますか？' : 'この返信を削除しますか？')) return;
        await api('DELETE', kind === 'post' ? `/posts/${item.id}` : `/replies/${item.id}`);
        toast('削除しました');
        onRemoved?.();
      }),
    }, '削除する'));
  } else {
    items.push(h('button', { type: 'button', onclick: () => reportDialog(kind, item.id) }, '通報する'));
    items.push(h('button', {
      type: 'button',
      onclick: guard(async () => {
        if (!confirm(`${item.author.nickname}さんをブロックしますか？\nこの人の投稿と返信が表示されなくなります。`)) return;
        await api('POST', '/blocks', { user_id: item.author.id });
        toast('ブロックしました');
        render();
      }),
    }, `${item.author.nickname}さんをブロック`));
  }
  const menu = h('details.more', h('summary', { 'aria-label': 'その他の操作' }, '…'), h('div.menu', items));
  menu.addEventListener('click', (e) => e.stopPropagation());
  return menu;
}

function reportDialog(targetType, targetId) {
  const dlg = h('dialog.sheet',
    h('form', {
      method: 'dialog',
      onsubmit: guard(async (e) => {
        if (e.submitter?.value !== 'send') return;
        e.preventDefault();
        const f = e.target;
        if (!f.reason.value) { toast('理由を選んでください', 'error'); return; }
        await api('POST', '/reports', {
          target_type: targetType, target_id: targetId, reason: f.reason.value,
          note: f.note.value || undefined,
        });
        dlg.close();
        toast('通報を受け付けました。ご協力ありがとうございます');
      }),
    },
    h('h2', '通報する'),
    h('fieldset', h('legend', '理由'),
      Object.entries(REPORT_REASONS).map(([v, label]) =>
        h('label.inline', h('input', { type: 'radio', name: 'reason', value: v }), label))),
    h('label', 'くわしく（任意）', h('textarea', { name: 'note', maxlength: 400, rows: 3 })),
    h('div.row.end',
      h('button.secondary', { value: 'cancel', formnovalidate: true }, 'やめる'),
      h('button', { value: 'send' }, '通報する'))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// ---- 一覧（タイムライン・困りごと） ----------------------------------------------------

function pagedList(fetchPage, empty) {
  const list = h('div.list');
  const more = h('button.secondary.wide', { type: 'button', hidden: true }, 'もっと見る');
  let cursor = null;
  const load = guard(async () => {
    more.disabled = true;
    const data = await fetchPage(cursor);
    for (const p of data.items) {
      const card = postCard(p, { onRemoved: () => card.remove() });
      list.append(card);
    }
    if (!list.children.length) list.append(h('p.empty', empty));
    cursor = data.next_cursor;
    more.hidden = !cursor;
    more.disabled = false;
  });
  more.addEventListener('click', load);
  load();
  return [list, more];
}

function chips(param, options, current, base) {
  return h('div.chips', Object.entries(options).map(([value, label]) => {
    const q = new URLSearchParams(location.search);
    if (value) q.set(param, value); else q.delete(param);
    const href = `${base}${q.size ? `?${q}` : ''}`;
    const active = (current ?? '') === value;
    return h('a.chip', { href, 'data-link': true, class: active ? 'chip active' : 'chip' }, label);
  }));
}

function showFeed(scope, params) {
  const me = state.me;
  const kind = params.get('kind') ?? '';
  const base = scope === 'city' ? '/app' : '/app/hometown';
  const title = scope === 'city' ? `${cityName(me.city_code)}に住む人たち` : `${prefName(me.hometown_pref)}出身の人たち`;
  layout(
    h('h1.section', title),
    chips('kind', { '': 'みんな', migrant: '移住組', student: '学生' }, kind, base),
    pagedList((cursor) => {
      const q = new URLSearchParams({ scope });
      if (kind) q.set('kind', kind);
      if (cursor) q.set('cursor', cursor);
      return api('GET', `/feed?${q}`);
    }, 'まだ投稿がありません。最初のひとことをどうぞ。'),
  );
}

function showIssues(params) {
  const status = params.get('status') ?? '';
  const category = params.get('category') ?? '';
  layout(
    h('h1.section', `${cityName(state.me.city_code)}の困りごと`),
    chips('status', { '': 'すべて', open: '受付中', solved: '解決' }, status, '/app/issues'),
    chips('category', { '': 'カテゴリ全部', ...CATEGORIES }, category, '/app/issues'),
    pagedList((cursor) => {
      const q = new URLSearchParams();
      if (status) q.set('status', status);
      if (category) q.set('category', category);
      if (cursor) q.set('cursor', cursor);
      return api('GET', `/issues?${q}`);
    }, '困りごとはまだありません。'),
  );
}

// ---- 投稿する ------------------------------------------------------------------

function showCompose(params) {
  const me = state.me;
  const initialType = ['note', 'deal', 'issue'].includes(params.get('type')) ? params.get('type') : 'note';
  const linksLocked = Date.now() / 1000 < me.links_allowed_at;

  const counter = h('span.counter', '0 / 400');
  const categoryField = h('label', 'カテゴリ',
    h('select', { name: 'category' },
      h('option', { value: '' }, '選んでください'),
      Object.entries(CATEGORIES).map(([v, label]) => h('option', { value: v }, label))));
  const expiresField = h('label', 'いつまで？（90日以内）',
    h('input', { type: 'date', name: 'expires_on', min: todayJst(), max: todayJst(89) }));

  const form = h('form.stack', {
    onsubmit: guard(async (e) => {
      e.preventDefault();
      const f = e.target;
      const type = f.type.value;
      const body = { type, audience: f.audience.value, body: f.body.value };
      if (type === 'issue') body.category = f.category.value;
      if (type === 'deal') body.expires_on = f.expires_on.value;
      const { id } = await api('POST', '/posts', body);
      toast('投稿しました');
      go(`/app/posts/${id}`, true);
    }),
  },
  h('fieldset.segmented', h('legend', '種類'),
    Object.entries({ note: 'ひとこと', deal: 'お得情報', issue: '困りごと' }).map(([v, label]) =>
      h('label', h('input', { type: 'radio', name: 'type', value: v, checked: v === initialType }), h('span', label)))),
  h('fieldset.segmented', h('legend', '届け先'),
    h('label', h('input', { type: 'radio', name: 'audience', value: 'city', checked: true }), h('span', `同じ街（${cityName(me.city_code)}）`)),
    h('label', h('input', { type: 'radio', name: 'audience', value: 'hometown' }), h('span', `同郷（${prefName(me.hometown_pref)}）`))),
  categoryField,
  expiresField,
  h('label', h('span.row.between', '本文', counter),
    h('textarea', { name: 'body', rows: 6, maxlength: 400, required: true })),
  linksLocked && h('p.hint', `外部サイトへのリンクは ${dateJst(me.links_allowed_at)} から貼れます。`),
  h('div.row.end',
    h('button.secondary', { type: 'button', onclick: () => history.length > 1 ? history.back() : go('/app') }, 'やめる'),
    h('button', { type: 'submit' }, '投稿する')));

  const sync = () => {
    const type = form.type.value;
    categoryField.hidden = type !== 'issue';
    form.category.required = type === 'issue';
    expiresField.hidden = type !== 'deal';
    form.expires_on.required = type === 'deal';
  };
  form.addEventListener('change', sync);
  form.body.addEventListener('input', () => { counter.textContent = `${form.body.value.length} / 400`; });
  sync();
  layout(h('h1.section', '投稿する'), form);
}

// ---- 投稿の詳細 -----------------------------------------------------------------

async function showPost(id) {
  layout(h('p.empty', '読み込み中…'));
  let data;
  try {
    data = await api('GET', `/posts/${id}`);
  } catch (e) {
    layout(h('p.empty', e.message), link('/app', 'ホームへ'));
    return;
  }
  const { post, replies } = data;
  const isIssue = post.type === 'issue';
  const canSolve = isIssue && post.mine;
  const back = () => go(isIssue ? '/app/issues' : post.audience === 'city' ? '/app' : '/app/hometown', true);

  const replyEls = replies.map((r) => h(`article.reply${r.is_solution ? '.solution' : ''}`,
    r.is_solution && h('div.badges', h('span.badge.solved', '解決につながった回答')),
    h('p.body', r.body),
    authorLine(r.author, r.created_at),
    h('div.actions',
      canSolve && !r.mine && h('button.secondary.small', {
        type: 'button',
        onclick: guard(async () => {
          await api('POST', `/posts/${post.id}/solve`, { reply_id: r.is_solution ? null : r.id });
          toast(r.is_solution ? '解決を取り消しました' : '解決にしました。ありがとうを伝えましょう');
          render();
        }),
      }, r.is_solution ? '解決を取り消す' : 'これで解決した'),
      moreMenu({ kind: 'reply', item: r, onRemoved: render }))));

  const replyForm = h('form.stack.reply-form', {
    onsubmit: guard(async (e) => {
      e.preventDefault();
      await api('POST', `/posts/${post.id}/replies`, { body: e.target.body.value });
      render();
    }),
  },
  h('textarea', { name: 'body', rows: 3, maxlength: 400, required: true, placeholder: isIssue ? '知っていることを教えてください' : '返信する', 'aria-label': '返信' }),
  h('div.row.end', h('button', { type: 'submit' }, isIssue ? '回答する' : '返信する')));

  layout(
    postCard(post, { detail: true, onRemoved: back }),
    h('h2.section', isIssue ? `回答 ${replies.length}件` : `返信 ${replies.length}件`),
    replyEls.length ? replyEls : h('p.empty', isIssue ? 'まだ回答がありません。' : 'まだ返信がありません。'),
    replyForm,
  );
}

// ---- マイページ（引っ越し・ブロック・ログアウト） ----------------------------------------

async function showMe() {
  const me = state.me;
  const now = Date.now() / 1000;
  const canMove = now >= me.city_change_available_at;
  const city = citySelect('city', me.city_code);

  const moveForm = h('form.stack', {
    onsubmit: guard(async (e) => {
      e.preventDefault();
      const code = city.value();
      if (!confirm(`住んでいる場所を ${cityName(code)} に変更しますか？\n次に変更できるのは30日後です。これまでの投稿は前の街に残ります。`)) return;
      await api('PUT', '/me/city', { city_code: code });
      await loadMe();
      toast('住んでいる場所を変更しました');
      render();
    }),
  },
  h('label', '新しく住む市', city.el),
  h('button', { type: 'submit', disabled: !canMove }, '変更する'),
  !canMove && h('p.hint', `次に変更できるのは ${dateJst(me.city_change_available_at)} からです。`));

  const blockList = h('ul.blocks', h('li.empty', '読み込み中…'));
  api('GET', '/blocks').then(({ items }) => {
    blockList.replaceChildren(...(items.length ? items.map((b) => h('li',
      h('span', b.nickname),
      h('button.secondary.small', {
        type: 'button',
        onclick: guard(async (e) => {
          await api('DELETE', `/blocks/${b.id}`);
          e.target.closest('li').remove();
          toast('ブロックを解除しました');
        }),
      }, '解除'))) : [h('li.empty', 'ブロックしている人はいません')]));
  }).catch((e) => toast(e.message, 'error'));

  layout(
    h('h1.section', 'マイページ'),
    h('dl.profile',
      h('dt', 'ニックネーム'), h('dd', me.nickname),
      h('dt', '出身地'), h('dd', prefName(me.hometown_pref)),
      h('dt', '住んでいる市'), h('dd', cityName(me.city_code)),
      h('dt', '区分'), h('dd', KINDS[me.kind] ?? me.kind)),
    h('h2.section', '引っ越しした'),
    h('p.hint', '住んでいる場所を変えると「同じ街」のタイムラインが新しい街のものになります。'),
    moveForm,
    h('h2.section', 'ブロック中'),
    blockList,
    h('button.secondary.wide', {
      type: 'button',
      onclick: guard(async () => {
        await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
        state.me = null;
        location.href = '/';
      }),
    }, 'ログアウト'),
    h('h2.section', '退会する'),
    h('p.hint', '退会しても、これまでに書いた投稿・返信・掲示板の書きこみは残り、名前は「退会したユーザー」と表示されます。消したいものは退会する前に削除してください。退会は元に戻せず、同じ Google アカウントでログインすると新しく登録しなおすことになります。'),
    h('button.danger.wide', {
      type: 'button',
      onclick: guard(async () => {
        if (!confirm('退会しますか？\n書いたものは「退会したユーザー」として残ります。消したいものは先に削除してください。')) return;
        if (!confirm(`${me.nickname}さんのアカウントを削除します。本当によろしいですか？`)) return;
        await api('DELETE', '/me', { confirm: true });
        state.me = null;
        location.href = '/';
      }),
    }, '退会する'),
    h('p.links', h('a', { href: '/terms' }, '利用規約'), ' ・ ', h('a', { href: '/privacy' }, 'プライバシーポリシー'), ' ・ ', h('a', { href: '/contact' }, 'お問い合わせ')),
  );
}

// ---- 通報の管理（管理者のみ） ------------------------------------------------------

async function showAdmin(params) {
  const status = params.get('status') ?? 'open';
  const list = h('div.list', h('p.empty', '読み込み中…'));
  layout(
    adminNav(),
    h('h1.section', '通報の管理'),
    chips('status', { open: '未処理', resolved: '対応済み', dismissed: '却下' }, status === 'open' ? 'open' : status, '/app/admin'),
    list,
  );
  const { items } = await api('GET', `/admin/reports?status=${encodeURIComponent(status)}`).catch((e) => {
    toast(e.message, 'error');
    return { items: [] };
  });
  if (!items.length) { list.replaceChildren(h('p.empty', '通報はありません。')); return; }

  const act = (r, body, label) => guard(async () => {
    if (!confirm(`${label}しますか？`)) return;
    await api('POST', `/admin/reports/${r.id}`, body);
    toast(`${label}しました`);
    render();
  });

  list.replaceChildren(...items.map((r) => {
    const t = r.target;
    const targetLabel = { post: '投稿', reply: '返信', user: 'ユーザー', board_thread: '掲示板のスレッド', board_reply: '掲示板の返信' }[t.type];
    return h('article.card.report',
      h('div.badges',
        h('span.badge.issue', REPORT_REASONS[r.reason] ?? r.reason),
        h('span.badge.cat', targetLabel),
        r.same_target_open > 1 && h('span.badge.open', `同じ対象に${r.same_target_open}件`),
        t.removed && h('span.badge.until', '削除済み'),
        t.user?.status === 'suspended' && h('span.badge.until', '利用停止中')),
      t.body !== null ? h('p.body', t.body) : null,
      t.user && h('div.meta', h('span', '対象: '), h('span.nick', t.user.nickname)),
      r.note && h('p.note', `通報者のメモ: ${r.note}`),
      h('div.meta', h('span', `通報: ${r.reporter.nickname}`), h('span.time', ago(r.created_at))),
      t.url && !t.removed && h('div.actions', t.url.startsWith('/app') ? link(t.url, '開く') : h('a', { href: t.url, target: '_blank', rel: 'noopener' }, '開く')),
      r.status === 'open' && h('div.actions.wrap',
        t.type !== 'user' && h('button.small', { type: 'button', onclick: act(r, { action: 'resolve', remove_content: true }, '削除') }, '削除'),
        t.user && t.user.status !== 'suspended' && h('button.small.danger', {
          type: 'button',
          onclick: act(r, { action: 'resolve', remove_content: t.type !== 'user', suspend_user: true }, t.type === 'user' ? '利用停止' : '削除して利用停止'),
        }, t.type === 'user' ? '利用停止' : '削除＋利用停止'),
        h('button.secondary.small', { type: 'button', onclick: act(r, { action: 'dismiss' }, '却下') }, '問題なし')),
      r.status !== 'open' && t.user?.status === 'suspended' && h('div.actions',
        h('button.secondary.small', {
          type: 'button',
          onclick: guard(async () => {
            if (!confirm(`${t.user.nickname}さんの利用停止を解除しますか？`)) return;
            await api('POST', `/admin/users/${t.user.id}/reinstate`);
            toast('利用停止を解除しました');
            render();
          }),
        }, '利用停止を解除')));
  }));
}

function adminNav() {
  const here = location.pathname;
  return h('nav.chips', { 'aria-label': '管理' },
    h('a.chip', { href: '/app/admin', 'data-link': true, class: here === '/app/admin' ? 'chip active' : 'chip' }, '通報'),
    h('a.chip', { href: '/app/admin/inquiries', 'data-link': true, class: here === '/app/admin/inquiries' ? 'chip active' : 'chip' }, '削除依頼・問い合わせ'));
}

const INQUIRY_KINDS = { removal: '削除依頼', rights: '権利の侵害', other: 'そのほか' };

async function showInquiries(params) {
  const status = params.get('status') === 'done' ? 'done' : 'open';
  const list = h('div.list', h('p.empty', '読み込み中…'));
  layout(
    adminNav(),
    h('h1.section', '削除依頼・問い合わせ'),
    chips('status', { open: '未対応', done: '対応済み' }, status, '/app/admin/inquiries'),
    h('p.hint', '返事は、書かれているメールアドレスへ運営のアドレスから送ってください。掲示板の書きこみは、対象のページを開くと管理者用の「削除する（管理者）」ボタンから削除できます。'),
    list,
  );
  const { items } = await api('GET', `/admin/inquiries?status=${status}`).catch((e) => {
    toast(e.message, 'error');
    return { items: [] };
  });
  if (!items.length) { list.replaceChildren(h('p.empty', status === 'open' ? '未対応の問い合わせはありません。' : 'まだありません。')); return; }
  list.replaceChildren(...items.map((q) => h('article.card.report',
    h('div.badges', h('span.badge.issue', INQUIRY_KINDS[q.kind] ?? q.kind), q.sender_nickname && h('span.badge.cat', `会員: ${q.sender_nickname}`)),
    q.target_url && h('p', '対象: ', /^\/(?!\/)/.test(q.target_url)
      ? h('a', { href: q.target_url, target: '_blank', rel: 'noopener' }, q.target_url)
      : h('span', q.target_url)),
    h('p.body', q.body),
    h('div.meta', h('span', q.email ? `返信先: ${q.email}` : '返信先なし'), h('span.time', ago(q.created_at))),
    q.status === 'done' && h('div.meta', h('span', `対応: ${q.handled_by_nickname ?? ''}`), h('span.time', q.handled_at ? ago(q.handled_at) : '')),
    h('div.actions', h('button.small', {
      type: 'button',
      class: q.status === 'open' ? 'small' : 'secondary small',
      onclick: guard(async () => {
        await api('POST', `/admin/inquiries/${q.id}`, { status: q.status === 'open' ? 'done' : 'open' });
        toast(q.status === 'open' ? '対応済みにしました' : '未対応に戻しました');
        render();
      }),
    }, q.status === 'open' ? '対応済みにする' : '未対応に戻す')))));
}

// ---- 起動 ------------------------------------------------------------------------

async function loadMe() {
  const { user } = await api('GET', '/me');
  state.me = user;
}

loadMe().catch(() => { state.me = null; }).finally(render);
