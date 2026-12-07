// アップロード画像の検査とメタデータ除去（依存なし）。
// 中身のバイト列で形式を判定し（Content-Type は信用しない）、位置情報などが入る領域を取り除く。
//  - JPEG: APP1（EXIF / XMP）・APP13（IPTC）・COM を削除
//  - PNG : eXIf・tEXt・zTXt・iTXt を削除
//  - WebP: EXIF・XMP チャンクを削除し、VP8X のフラグと RIFF の長さを直す
// SVG・GIF などそれ以外は受け付けない（SVG はスクリプトを埋め込めるため）。

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';
export type CleanImage = { type: ImageType; ext: string; bytes: Uint8Array; width: number; height: number };

export class ImageError extends Error {}

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u32le = (b: Uint8Array, i: number) => b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + ((b[i + 3] << 24) >>> 0);
const u24le = (b: Uint8Array, i: number) => b[i] + (b[i + 1] << 8) + (b[i + 2] << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function detectType(b: Uint8Array): ImageType | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && ascii(b, 1, 3) === 'PNG' && b[0] === 0x89) return 'image/png';
  if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

// ---- JPEG -------------------------------------------------------------------

function cleanJpeg(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  let width = 0;
  let height = 0;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new ImageError('JPEG の形式が正しくありません');
    let marker = b[i + 1];
    while (marker === 0xff) { i += 1; marker = b[i + 1]; } // 埋め草の FF
    if (marker === 0xd9) { parts.push(b.subarray(i, i + 2)); break; } // EOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { parts.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) throw new ImageError('JPEG の形式が正しくありません');
    const len = u16be(b, i + 2);
    const end = i + 2 + len;
    if (len < 2 || end > b.length) throw new ImageError('JPEG の形式が正しくありません');
    // SOFn（DHT=C4, JPG=C8, DAC=CC を除く）から縦横を読む
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      height = u16be(b, i + 5);
      width = u16be(b, i + 7);
    }
    if (marker === 0xda) { parts.push(b.subarray(i)); break; } // SOS 以降は画像データ。そのまま残す
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe; // APP1(EXIF/XMP), APP13(IPTC), COM
    if (!drop) parts.push(b.subarray(i, end));
    i = end;
  }
  if (!width || !height) throw new ImageError('JPEG の大きさが読めません');
  return { bytes: concat(parts), width, height };
}

// ---- PNG --------------------------------------------------------------------

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function cleanPng(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let width = 0;
  let height = 0;
  let ended = false;
  while (i + 12 <= b.length) {
    const len = u32be(b, i);
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + len;
    if (end > b.length) throw new ImageError('PNG の形式が正しくありません');
    if (type === 'IHDR') { width = u32be(b, i + 8); height = u32be(b, i + 12); }
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended || !width || !height) throw new ImageError('PNG の形式が正しくありません');
  return { bytes: concat(parts), width, height };
}

// ---- WebP -------------------------------------------------------------------

function cleanWebp(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const chunks: Uint8Array[] = [];
  let i = 12;
  let width = 0;
  let height = 0;
  let vp8x: Uint8Array | null = null;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, 4);
    const len = u32le(b, i + 4);
    const end = i + 8 + len + (len % 2); // 奇数長は1バイト埋める
    if (i + 8 + len > b.length) throw new ImageError('WebP の形式が正しくありません');
    const d = i + 8;
    if (type === 'VP8X') { width = u24le(b, d + 4) + 1; height = u24le(b, d + 7) + 1; }
    else if (type === 'VP8 ' && !width) { width = u16be([b[d + 7], b[d + 6]] as unknown as Uint8Array, 0) & 0x3fff; height = (b[d + 8] | (b[d + 9] << 8)) & 0x3fff; }
    else if (type === 'VP8L' && !width) {
      const bits = u32le(b, d + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = b.slice(i, Math.min(end, b.length));
      if (type === 'VP8X') { chunk[8] &= ~(0x08 | 0x04); vp8x = chunk; } // EXIF・XMP のフラグを下ろす
      chunks.push(chunk);
    }
    i = end;
  }
  if (!width || !height) throw new ImageError('WebP の大きさが読めません');
  void vp8x;
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 12));
  const size = body.length + 4;
  header[4] = size & 0xff; header[5] = (size >>> 8) & 0xff; header[6] = (size >>> 16) & 0xff; header[7] = (size >>> 24) & 0xff;
  return { bytes: concat([header, body]), width, height };
}

// ---- まとめ -----------------------------------------------------------------

const EXT: Record<ImageType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_DIMENSION = 8000;

export function cleanImage(bytes: Uint8Array): CleanImage {
  const type = detectType(bytes);
  if (!type) throw new ImageError('JPEG・PNG・WebP の画像だけアップロードできます');
  const r = type === 'image/jpeg' ? cleanJpeg(bytes) : type === 'image/png' ? cleanPng(bytes) : cleanWebp(bytes);
  if (r.width > MAX_DIMENSION || r.height > MAX_DIMENSION) throw new ImageError('画像が大きすぎます');
  return { type, ext: EXT[type], ...r };
}
