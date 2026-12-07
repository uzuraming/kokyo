import { PREFS, PREF_BY_CODE, type Pref, type RegionSlug } from '../lib/geo';

// 簡易日本地図（タイルマップ）。1都道府県 = 1マスを、だいたいの位置に並べる。
// マスは普通のリンクなので、JS なしでも・検索エンジンでもたどれる。

/** [列, 行, 幅, 高さ]（12列 × 12行） */
const TILES: Record<string, [number, number, number?, number?]> = {
  '01': [10, 0, 2, 2],
  '02': [11, 2], '05': [10, 3], '03': [11, 3], '06': [10, 4], '04': [11, 4],
  '17': [7, 4], '16': [8, 4], '15': [9, 4],
  '18': [6, 5], '21': [7, 5], '20': [8, 5], '10': [9, 5], '09': [10, 5], '07': [11, 5],
  '32': [2, 6], '31': [3, 6], '28': [4, 6], '26': [5, 6], '25': [6, 6], '23': [7, 6], '19': [8, 6],
  '11': [9, 6], '13': [10, 6], '08': [11, 6],
  '35': [1, 7], '34': [2, 7], '33': [3, 7], '27': [5, 7], '29': [6, 7], '24': [7, 7], '22': [8, 7],
  '14': [10, 7], '12': [11, 7],
  '41': [0, 8], '40': [1, 8], '38': [2, 8], '37': [3, 8], '36': [4, 8], '30': [5, 8],
  '42': [0, 9], '43': [1, 9], '44': [2, 9], '39': [3, 9],
  '46': [1, 10], '45': [2, 10],
  '47': [0, 11],
};

/** マスに出す短い名前（「県」「府」「都」を省く。北海道はそのまま） */
const shortName = (p: Pref) => (p.code === '01' ? p.name : p.name.replace(/[県府都]$/, ''));

export type MapTile = {
  href: string | null;     // null なら選べない（例: 出身県と同じ県）
  count?: number;          // スレッド数（色の濃さ）
  current?: boolean;       // いま選んでいる県
};

export function JapanMap({ label, tile, legend }: {
  label: string;
  tile: (p: Pref) => MapTile;
  legend?: string;
}) {
  return (
    <figure class="jmap">
      <figcaption>{label}</figcaption>
      <nav class="jmap-grid" aria-label={label}>
        {PREFS.map((p) => {
          const [x, y, w = 1, h = 1] = TILES[p.code];
          const t = tile(p);
          const level = !t.count ? 0 : t.count >= 10 ? 3 : t.count >= 3 ? 2 : 1;
          const style = `grid-column:${x + 1}/span ${w};grid-row:${y + 1}/span ${h}`;
          const cls = `tile r-${p.region as RegionSlug} lv${level}${t.current ? ' current' : ''}`;
          const title = `${p.name}${t.count ? `（${t.count}件）` : ''}`;
          return t.href
            ? <a class={cls} style={style} href={t.href} title={title}>{shortName(p)}</a>
            : <span class={`${cls} off`} style={style} title={p.name} aria-disabled="true">{shortName(p)}</span>;
        })}
      </nav>
      {legend && <p class="hint">{legend}</p>}
    </figure>
  );
}

export const prefName = (code: string) => PREF_BY_CODE.get(code)?.name ?? code;
