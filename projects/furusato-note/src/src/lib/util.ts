import { HTTPException } from 'hono/http-exception';

export const now = () => Math.floor(Date.now() / 1000);
export const DAY = 24 * 60 * 60;

export const uuid = () => crypto.randomUUID();

/** 32バイトのランダムトークン（base64url） */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 引っ越し（居住地変更）できる間隔 */
export const CITY_CHANGE_INTERVAL = 30 * DAY;
/** 利用規約・プライバシーポリシーの版。文面を改めたら上げる（同意した版を users.terms_version に残す） */
export const TERMS_VERSION = 'draft-1';
export const WITHDRAWN_NICKNAME = '退会したユーザー';

export function bad(message: string, status: 400 | 401 | 403 | 404 | 409 | 429 = 400): never {
  throw new HTTPException(status, { message });
}

// ---- 入力チェック --------------------------------------------------

export const PREF_RE = /^(0[1-9]|[1-3][0-9]|4[0-7])$/; // 都道府県コード 01〜47
export const CITY_RE = /^\d{5}$/;                      // 地方公共団体コード（5桁）
export const KINDS = ['migrant', 'student'] as const;
export const POST_TYPES = ['note', 'deal', 'issue'] as const; // 'shop' は事業者向けで後日
export const AUDIENCES = ['city', 'hometown'] as const;
export const CATEGORIES = ['snow', 'hospital', 'procedure', 'money', 'childcare', 'life'] as const;
export const REACTIONS = ['wakaru', 'otsukare'] as const;
export const REPORT_TARGETS = ['post', 'reply', 'user', 'board_thread', 'board_reply'] as const;
export const REPORT_REASONS = ['spam', 'ad_disguised', 'harassment', 'personal_info', 'self_harm', 'other'] as const;

export function oneOf<T extends string>(value: unknown, list: readonly T[], name: string): T {
  if (typeof value !== 'string' || !(list as readonly string[]).includes(value)) bad(`${name} が不正です`);
  return value as T;
}

export function text(value: unknown, name: string, max: number, min = 1): string {
  if (typeof value !== 'string') bad(`${name} を入力してください`);
  const v = value.trim();
  if (v.length < min) bad(`${name} を入力してください`);
  if (v.length > max) bad(`${name} は${max}文字以内にしてください`);
  return v;
}

export function match(value: unknown, re: RegExp, name: string): string {
  if (typeof value !== 'string' || !re.test(value)) bad(`${name} が不正です`);
  return value;
}

export const hasLink = (s: string) => /https?:\/\/|www\./i.test(s);

/** カーソル "createdAt_id" を分解 */
export function parseCursor(cursor: string | undefined): { t: number; id: string } | null {
  if (!cursor) return null;
  const m = /^(\d+)_([0-9a-f-]{36})$/.exec(cursor);
  return m ? { t: Number(m[1]), id: m[2] } : null;
}
