// 都道府県と地方区分（8区分）。公開ページの URL はローマ字の slug を使う。

export type Pref = { code: string; name: string; slug: string; region: RegionSlug };
export type RegionSlug = 'hokkaido' | 'tohoku' | 'kanto' | 'chubu' | 'kinki' | 'chugoku' | 'shikoku' | 'kyushu';
export type Region = { slug: RegionSlug; name: string; prefs: string[] };

const RAW: [string, string, string, RegionSlug][] = [
  ['01', '北海道', 'hokkaido', 'hokkaido'],
  ['02', '青森県', 'aomori', 'tohoku'], ['03', '岩手県', 'iwate', 'tohoku'], ['04', '宮城県', 'miyagi', 'tohoku'],
  ['05', '秋田県', 'akita', 'tohoku'], ['06', '山形県', 'yamagata', 'tohoku'], ['07', '福島県', 'fukushima', 'tohoku'],
  ['08', '茨城県', 'ibaraki', 'kanto'], ['09', '栃木県', 'tochigi', 'kanto'], ['10', '群馬県', 'gunma', 'kanto'],
  ['11', '埼玉県', 'saitama', 'kanto'], ['12', '千葉県', 'chiba', 'kanto'], ['13', '東京都', 'tokyo', 'kanto'],
  ['14', '神奈川県', 'kanagawa', 'kanto'],
  ['15', '新潟県', 'niigata', 'chubu'], ['16', '富山県', 'toyama', 'chubu'], ['17', '石川県', 'ishikawa', 'chubu'],
  ['18', '福井県', 'fukui', 'chubu'], ['19', '山梨県', 'yamanashi', 'chubu'], ['20', '長野県', 'nagano', 'chubu'],
  ['21', '岐阜県', 'gifu', 'chubu'], ['22', '静岡県', 'shizuoka', 'chubu'], ['23', '愛知県', 'aichi', 'chubu'],
  ['24', '三重県', 'mie', 'kinki'], ['25', '滋賀県', 'shiga', 'kinki'], ['26', '京都府', 'kyoto', 'kinki'],
  ['27', '大阪府', 'osaka', 'kinki'], ['28', '兵庫県', 'hyogo', 'kinki'], ['29', '奈良県', 'nara', 'kinki'],
  ['30', '和歌山県', 'wakayama', 'kinki'],
  ['31', '鳥取県', 'tottori', 'chugoku'], ['32', '島根県', 'shimane', 'chugoku'], ['33', '岡山県', 'okayama', 'chugoku'],
  ['34', '広島県', 'hiroshima', 'chugoku'], ['35', '山口県', 'yamaguchi', 'chugoku'],
  ['36', '徳島県', 'tokushima', 'shikoku'], ['37', '香川県', 'kagawa', 'shikoku'], ['38', '愛媛県', 'ehime', 'shikoku'],
  ['39', '高知県', 'kochi', 'shikoku'],
  ['40', '福岡県', 'fukuoka', 'kyushu'], ['41', '佐賀県', 'saga', 'kyushu'], ['42', '長崎県', 'nagasaki', 'kyushu'],
  ['43', '熊本県', 'kumamoto', 'kyushu'], ['44', '大分県', 'oita', 'kyushu'], ['45', '宮崎県', 'miyazaki', 'kyushu'],
  ['46', '鹿児島県', 'kagoshima', 'kyushu'], ['47', '沖縄県', 'okinawa', 'kyushu'],
];

export const PREFS: Pref[] = RAW.map(([code, name, slug, region]) => ({ code, name, slug, region }));
export const PREF_BY_CODE = new Map(PREFS.map((p) => [p.code, p]));
export const PREF_BY_SLUG = new Map(PREFS.map((p) => [p.slug, p]));

const REGION_NAMES: Record<RegionSlug, string> = {
  hokkaido: '北海道', tohoku: '東北', kanto: '関東', chubu: '中部',
  kinki: '近畿', chugoku: '中国', shikoku: '四国', kyushu: '九州・沖縄',
};
export const REGIONS: Region[] = (Object.keys(REGION_NAMES) as RegionSlug[]).map((slug) => ({
  slug, name: REGION_NAMES[slug], prefs: PREFS.filter((p) => p.region === slug).map((p) => p.code),
}));
export const REGION_BY_SLUG = new Map(REGIONS.map((r) => [r.slug, r]));
export const REGION_SLUGS = REGIONS.map((r) => r.slug);

/**
 * 出身地（地域 or 都道府県）。URL の /from/:slug に対応する。
 * 北海道は地域と県が同じなので、県として扱う（地域 hokkaido のページは作らない）。
 */
export type Origin =
  | { type: 'region'; region: Region; slug: string; name: string }
  | { type: 'pref'; pref: Pref; region: Region; slug: string; name: string };

export function originFromSlug(slug: string): Origin | null {
  const pref = PREF_BY_SLUG.get(slug);
  if (pref) return { type: 'pref', pref, region: REGION_BY_SLUG.get(pref.region)!, slug, name: pref.name };
  const region = REGION_BY_SLUG.get(slug as RegionSlug);
  if (region && region.slug !== 'hokkaido') return { type: 'region', region, slug, name: region.name };
  return null;
}

/** スレッドの出身地（地域・県）から Origin を作る */
export function originOf(region: string, prefCode: string | null): Origin | null {
  if (prefCode) {
    const p = PREF_BY_CODE.get(prefCode);
    return p ? originFromSlug(p.slug) : null;
  }
  const r = REGION_BY_SLUG.get(region as RegionSlug);
  return r ? originFromSlug(r.slug) : null;
}

/** 出身地と住んでいる都道府県の組み合わせが掲示板として成り立つか（同じ県どうしは不可） */
export const validBoard = (o: Origin, to: Pref) => !(o.type === 'pref' && o.pref.code === to.code);

export const boardPath = (o: Origin, to: Pref) => `/from/${o.slug}/to/${to.slug}`;
export const originLabel = (o: Origin) => `${o.name}出身`;
export const boardTitle = (o: Origin, to: Pref) => `${o.name}出身で${to.name}に住む人の掲示板`;
