import { Hono, type Context } from 'hono';
import type { AppEnv } from '../types';
import { SITE_NAME } from './layout';
import { render } from './routes';
import { DAY, TERMS_VERSION, now, sha256hex, uuid } from '../lib/util';

// 利用規約・プライバシーポリシー・削除依頼（問い合わせ）の公開ページ。
// 【要確認】文面は案。公開前に運営者の情報を埋め、法務の確認を受けること。
// 文面を改めたら util.ts の TERMS_VERSION を上げ、制定日・改定日を書きかえる。

/** 公開前に埋める運営者の情報 */
const OPERATOR = {
  name: '【要確認：運営者名】',
  enactedOn: '【要確認：制定日】',
  court: '【要確認：管轄裁判所】',
};

export const legalRoutes = new Hono<AppEnv>();

legalRoutes.get('/terms', (c) => render(c, {
  title: `利用規約 | ${SITE_NAME}`,
  description: `${SITE_NAME}の利用規約です。`,
  path: '/terms',
}, (
  <article class="card legal">
    <h1>利用規約</h1>
    <p>この規約は、{OPERATOR.name}（以下「運営」）が提供する「{SITE_NAME}」（以下「本サービス」）の利用条件を定めるものです。登録した方は、この規約に同意したものとします。</p>

    <h2>1. 登録</h2>
    <ul>
      <li>18歳以上の方が登録できます。</li>
      <li>登録はお一人につき1つまでです。出身地と住んでいる場所は、事実に沿って登録してください。</li>
      <li>ログインに使う Google アカウントの管理は、ご自身で行ってください。</li>
    </ul>

    <h2>2. 公開される内容</h2>
    <ul>
      <li>掲示板に書いた質問・話題・返信と画像は、ログインしていない人を含め誰でも読め、検索エンジンの検索結果にも表示されます。</li>
      <li>ニックネームと区分（移住組・学生）は、書いたものと一緒に表示されます。住んでいる市は公開ページには表示しません。</li>
    </ul>

    <h2>3. 禁止事項</h2>
    <p>次のことをしてはいけません。</p>
    <ul>
      <li>法令や公序良俗に反すること、犯罪につながること</li>
      <li>自分や他人を特定できる情報（氏名、住所、勤務先、学校名、最寄り駅、顔が分かる写真など）を書くこと</li>
      <li>他人へのなりすまし、誹謗中傷、嫌がらせ、差別</li>
      <li>運営が認めていない宣伝・勧誘・営業、宣伝であることを隠した投稿</li>
      <li>他人の著作権・肖像権・プライバシーなどを侵害する文章や画像を載せること</li>
      <li>わいせつな表現、暴力的な表現、自殺や自傷を勧めたり助長したりすること</li>
      <li>本サービスへの攻撃、不正なアクセス、大量の投稿、複数アカウントの作成</li>
      <li>そのほか、運営が不適切と判断すること</li>
    </ul>

    <h2>4. 書いたものの扱い</h2>
    <ul>
      <li>書いた文章や画像の権利は、書いた方に残ります。</li>
      <li>運営は、本サービスで表示・配信するため、必要な範囲で無償で利用（複製、表示、縮小などの加工を含みます）できるものとします。</li>
      <li>画像は、位置情報などの撮影情報を消してから保存します。</li>
    </ul>

    <h2>5. 削除と利用停止</h2>
    <p>運営は、この規約に反すると判断した書きこみを予告なく非公開にし、アカウントの利用を止めることがあります。通報や削除依頼の内容を確認したうえで対応します。</p>

    <h2>6. 退会</h2>
    <p>マイページからいつでも退会できます。退会しても書いたものは残り、投稿者は「退会したユーザー」と表示されます。消したいものは退会する前に削除してください。退会したあとに削除を求めるときは、削除依頼の窓口からご連絡ください。</p>

    <h2>7. 免責</h2>
    <ul>
      <li>本サービスに書かれた情報の正確さ・有用性を、運営は保証しません。</li>
      <li>利用者どうしのやりとりで生じたトラブルは、当事者の間で解決してください。</li>
      <li>運営は、予告なく本サービスの内容を変更し、提供を止めることがあります。</li>
    </ul>

    <h2>8. 規約の変更</h2>
    <p>運営は、必要に応じてこの規約を変更できます。変更するときは、本サービス上でお知らせします。</p>

    <h2>9. 準拠法と管轄</h2>
    <p>この規約は日本法に従います。本サービスに関する紛争は、{OPERATOR.court}を第一審の専属的合意管轄裁判所とします。</p>

    <p class="hint">制定日：{OPERATOR.enactedOn}（版：{TERMS_VERSION}）</p>
  </article>
)));

legalRoutes.get('/privacy', (c) => render(c, {
  title: `プライバシーポリシー | ${SITE_NAME}`,
  description: `${SITE_NAME}で扱う情報と、その使い方です。`,
  path: '/privacy',
}, (
  <article class="card legal">
    <h1>プライバシーポリシー</h1>
    <p>{OPERATOR.name}（以下「運営」）は、「{SITE_NAME}」（以下「本サービス」）で扱う情報を、次のとおり取り扱います。</p>

    <h2>1. 受け取る情報</h2>
    <ul>
      <li><strong>Google アカウントの識別番号</strong>：ログインのためだけに使います。メールアドレス・氏名・写真は受け取りません。</li>
      <li><strong>登録した情報</strong>：ニックネーム、出身の都道府県、住んでいる市、区分（移住組・学生）、18歳以上であることの申告。生年月日、区や町名、住所は受け取りません。</li>
      <li><strong>書いたもの</strong>：投稿・返信・掲示板の書きこみ、載せた画像（位置情報などの撮影情報は消してから保存します）、反応、ブロック、通報の内容。</li>
      <li><strong>削除依頼・問い合わせ</strong>：内容と、書いていただいた場合は返信先のメールアドレス。</li>
      <li><strong>Cookie</strong>：ログインした状態を保つため、ログイン後に戻るページを覚えておくために使います。広告や行動の追跡には使いません。</li>
      <li><strong>アクセスの記録</strong>：問い合わせの連続送信を防ぐため、接続元の IP アドレスから作った値（1日ごとに変わり、IP アドレスには戻せないもの）を保存します。また、サーバーを提供する事業者がアクセスの記録を一時的に保持します。</li>
    </ul>

    <h2>2. 使いみち</h2>
    <ul>
      <li>本サービスを提供するため（ログイン、表示する内容の出し分け、掲示板の表示など）</li>
      <li>規約に反する利用への対応、通報・削除依頼・問い合わせへの対応のため</li>
      <li>本サービスの安全な運営と改善のため</li>
    </ul>

    <h2>3. 公開される情報</h2>
    <p>掲示板に書いたものは、ニックネーム・区分・出身地・住んでいる都道府県とともに誰でも読める形で公開され、検索結果にも表示されます。住んでいる市は、ログインした利用者向けの画面でだけ使い、公開ページには表示しません。</p>

    <h2>4. 外部の事業者</h2>
    <p>本サービスは、サーバーとデータの保存に Cloudflare, Inc. のサービスを、ログインに Google LLC のサービスを使っています。これらの事業者は国外にあり、運営はその利用に必要な範囲で情報を預けます。法令に基づく場合を除き、本人の同意なく第三者に情報を提供しません。</p>

    <h2>5. 保存する期間</h2>
    <ul>
      <li>退会すると、ログイン手段とセッションの情報を消し、ニックネームを「退会したユーザー」に置きかえます。書いたものは公開されたまま残ります（削除依頼の窓口から削除を求められます）。</li>
      <li>非公開にした書きこみ、通報や問い合わせの記録は、規約違反への対応や法令に基づく請求に備えて、【要確認：保存期間】保存したのち消去します。</li>
      <li>使われなかった画像と、消された書きこみの画像は、毎日の処理で消去します。</li>
    </ul>

    <h2>6. 開示・訂正・削除の求め</h2>
    <p>ご自身の情報の開示・訂正・削除・利用停止を求めるときは、<a href="/contact?kind=other" rel="nofollow">お問い合わせ</a>からご連絡ください。ご本人であることを確認したうえで対応します。</p>

    <h2>7. このポリシーの変更</h2>
    <p>必要に応じてこのポリシーを変更します。変更するときは、本サービス上でお知らせします。</p>

    <h2>8. 窓口</h2>
    <p>{OPERATOR.name}　<a href="/contact" rel="nofollow">削除依頼・お問い合わせ</a></p>

    <p class="hint">制定日：{OPERATOR.enactedOn}（版：{TERMS_VERSION}）</p>
  </article>
)));

// ---- 削除依頼・お問い合わせ ------------------------------------------------------
// JavaScript なしで送れるふつうのフォーム。書かれた本人がアカウントを持っていないこともあるので、ログインは要らない

export const INQUIRY_KINDS = {
  removal: '削除依頼（自分の個人情報が書かれている、など）',
  rights: '権利の侵害（著作権・肖像権など）',
  other: 'そのほかのお問い合わせ',
} as const;
type InquiryKind = keyof typeof INQUIRY_KINDS;
const INQUIRIES_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Form = { kind: string; url: string; email: string; body: string };

function contactPage(c: Context<AppEnv>, f: Form, error?: string, status: 200 | 400 | 403 | 429 = 200) {
  return render(c, {
    title: `削除依頼・お問い合わせ | ${SITE_NAME}`,
    description: '書きこみの削除依頼や、本サービスへのお問い合わせの窓口です。',
    path: '/contact',
    noindex: true,
  }, (
    <article class="card legal">
      <h1>削除依頼・お問い合わせ</h1>
      <p>自分の個人情報が書かれている、権利を侵害されているなど、書きこみの削除を求めるときは、対象のページの URL と理由を書いてください。運営が内容を確認して対応します。ログインしていなくても送れます。</p>
      {error && <p class="error" role="alert">{error}</p>}
      <form class="stack" method="post" action="/contact">
        <fieldset>
          <legend>種類</legend>
          {Object.entries(INQUIRY_KINDS).map(([v, label]) => (
            <label class="inline"><input type="radio" name="kind" value={v} required checked={f.kind === v} />{label}</label>
          ))}
        </fieldset>
        <label>対象のページの URL（削除依頼のとき）
          <input name="url" type="text" inputmode="url" maxlength={500} value={f.url} placeholder="https://… または /t/…" />
        </label>
        <label>内容
          <textarea name="body" rows={6} maxlength={2000} required>{f.body}</textarea>
        </label>
        <label>返信先のメールアドレス（返事が必要なとき）
          <input name="email" type="email" maxlength={254} value={f.email} autocomplete="email" />
        </label>
        <p class="hint">メールアドレスは、このお問い合わせへの返事にだけ使います。<a href="/privacy">プライバシーポリシー</a></p>
        <div class="row end"><button type="submit">送る</button></div>
      </form>
    </article>
  ), status);
}

legalRoutes.get('/contact', (c) => {
  const kind = c.req.query('kind') ?? '';
  const url = (c.req.query('url') ?? '').slice(0, 500);
  return contactPage(c, { kind: kind in INQUIRY_KINDS ? kind : '', url, email: '', body: '' });
});

legalRoutes.post('/contact', async (c) => {
  const raw = await c.req.parseBody();
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const f: Form = { kind: str(raw.kind), url: str(raw.url), email: str(raw.email), body: str(raw.body) };
  // 自分のサイトのフォームから送られたものだけ受け付ける（CSRF 対策）
  if (c.req.header('Origin') !== c.env.APP_ORIGIN) return contactPage(c, f, 'このページから送りなおしてください。', 403);
  if (!(f.kind in INQUIRY_KINDS)) return contactPage(c, f, '種類を選んでください。', 400);
  if (!f.body || f.body.length > 2000) return contactPage(c, f, '内容を2000字以内で書いてください。', 400);
  if (f.url && (f.url.length > 500 || !/^(https?:\/\/\S+|\/\S*)$/.test(f.url))) {
    return contactPage(c, f, 'URL は https:// から始まるもの、またはサイト内のパス（/t/… など）を書いてください。', 400);
  }
  if (f.email && (f.email.length > 254 || !EMAIL_RE.test(f.email))) return contactPage(c, f, 'メールアドレスの形が正しくありません。', 400);

  const me = c.get('user');
  const t = now();
  // IP アドレスそのものは残さない。日ごとに変わるハッシュで、短時間の連続送信だけを止める
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const sender = await sha256hex(`${ip}|${Math.floor(t / DAY)}|${c.env.APP_ORIGIN}`);
  if (me?.role !== 'admin') {
    const recent = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM inquiries WHERE sender_hash = ? AND created_at > ?')
      .bind(sender, t - 3600).first<{ n: number }>();
    if ((recent?.n ?? 0) >= INQUIRIES_PER_HOUR) return contactPage(c, f, '短時間に送りすぎです。しばらくしてからもう一度お試しください。', 429);
  }
  await c.env.DB.prepare(
    `INSERT INTO inquiries (id, kind, target_url, email, body, user_id, sender_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(uuid(), f.kind as InquiryKind, f.url || null, f.email || null, f.body, me?.id ?? null, sender, t).run();

  return render(c, { title: `受け付けました | ${SITE_NAME}`, description: '', path: '/contact', noindex: true }, (
    <article class="card legal">
      <h1>受け付けました</h1>
      <p>お送りいただいた内容は運営が確認します。{f.email ? '必要に応じて、書いていただいたメールアドレスにご連絡します。' : ''}</p>
      <p><a href="/">トップへ</a></p>
    </article>
  ));
});
