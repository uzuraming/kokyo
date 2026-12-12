export type Env = {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
  APP_ORIGIN: string;
  DEV_LOGIN: string;
  PAGE_CACHE_TTL?: string; // 公開ページのキャッシュ秒数（"0" で止める）
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};

export type Kind = 'migrant' | 'student';

export type User = {
  id: string;
  nickname: string;
  hometown_pref: string;
  city_code: string;
  kind: Kind;
  role: 'user' | 'business' | 'admin';
  status: 'active' | 'suspended';
  created_at: number;
  city_changed_at: number | null;
};

export type AppEnv = {
  Bindings: Env;
  Variables: { user: User | null };
};
