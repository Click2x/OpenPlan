// Image intake. Files are stored under <home>/assets/ named by content hash, so the same picture twice is one asset.
// Only PNG, JPEG and WebP are accepted (by their bytes, not their name); SVG is refused. Nothing here is uploaded.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { loadHome, runVerb } from './store';

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
type Mime = 'image/png' | 'image/jpeg' | 'image/webp';
const EXT: Record<Mime, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

/** Type and pixel size from the file header. Undefined if it is not a PNG, JPEG or WebP. */
export function sniffImage(b: Buffer): { mime: Mime; w: number; h: number } | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { mime: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return undefined;
  }
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const k = b.toString('ascii', 12, 16);
    if (k === 'VP8 ') return { mime: 'image/webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (k === 'VP8L') { const n = b.readUInt32LE(21); return { mime: 'image/webp', w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
    if (k === 'VP8X') return { mime: 'image/webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  }
  return undefined;
}

export interface ImportResult { id: string; existed: boolean; file: string; mime: Mime; w: number; h: number }

/** Store bytes as an asset and record it in home.json through the register_asset verb. */
export function importBytes(dir: string, b: Buffer, o: { origin?: 'user-upload' | 'user-fetch' | 'derived'; sourceUrl?: string; note?: string; derivedFrom?: string } = {}): ImportResult {
  if (b.length > MAX_IMAGE_BYTES) throw new Error(`image is ${(b.length / 1048576).toFixed(1)} MB; the limit is 15 MB`);
  const info = sniffImage(b); if (!info) throw new Error('not a PNG, JPEG or WebP image (SVG and other formats are not accepted)');
  const sha256 = createHash('sha256').update(b).digest('hex');
  const name = sha256.slice(0, 16) + EXT[info.mime], file = join(dir, 'assets', name);
  if (!existsSync(file)) { mkdirSync(join(dir, 'assets'), { recursive: true }); writeFileSync(file, b); }
  const r = runVerb(dir, 'register_asset', { file: `assets/${name}`, mime: info.mime, w: info.w, h: info.h, bytes: b.length, sha256, origin: o.origin ?? 'user-upload', ...(o.sourceUrl && { sourceUrl: o.sourceUrl }), ...(o.note && { note: o.note }), ...(o.derivedFrom && { derivedFrom: o.derivedFrom }) });
  if (!r.ok) throw new Error(r.message);
  const d = r.data as { id: string; existed: boolean };
  return { ...d, file, mime: info.mime, w: info.w, h: info.h };
}

export async function importImage(dir: string, a: { path?: string; url?: string; dataBase64?: string; note?: string }): Promise<ImportResult> {
  const given = [a.path, a.url, a.dataBase64].filter(x => x !== undefined).length;
  if (given !== 1) throw new Error('give exactly one of path, url or dataBase64');
  if (a.path !== undefined) {
    if (!existsSync(a.path) || !statSync(a.path).isFile()) throw new Error(`no file at ${a.path}`);
    if (statSync(a.path).size > MAX_IMAGE_BYTES) throw new Error('image is larger than 15 MB');
    return importBytes(dir, readFileSync(a.path), { note: a.note ?? basename(a.path) });
  }
  if (a.url !== undefined) {
    const u = new URL(a.url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('only http(s) URLs can be fetched');
    const res = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`fetch failed: HTTP ${res.status}. If the store blocks automated requests, save the image or a screenshot and import the file instead.`);
    const len = Number(res.headers.get('content-length') ?? 0); if (len > MAX_IMAGE_BYTES) throw new Error('image is larger than 15 MB');
    return importBytes(dir, Buffer.from(await res.arrayBuffer()), { origin: 'user-fetch', sourceUrl: a.url, note: a.note });
  }
  return importBytes(dir, Buffer.from(a.dataBase64!, 'base64'), { note: a.note });
}

const IMG = /\.(png|jpe?g|webp)$/i;
/** Assets in home.json, plus image files dropped into <home>/inbox/ that are not imported yet. */
export function listAssets(dir: string, unused = false) {
  const home = loadHome(dir);
  const used = new Set(home.items.flatMap(i => [...(i.product?.images ?? []).flatMap(im => [im.asset, im.cutout ?? '']), ...i.parts.map(p => p.face?.image ?? '')]));
  const assets = home.assets.filter(x => !unused || !used.has(x.id)).map(x => ({ ...x, usedBy: home.items.filter(i => i.product?.images.some(im => im.asset === x.id)).map(i => i.id) }));
  const inboxDir = join(dir, 'inbox');
  const inbox = existsSync(inboxDir) ? readdirSync(inboxDir).filter(f => IMG.test(f)).map(f => join(inboxDir, f)) : [];
  const known = new Set(home.assets.map(x => x.sha256));
  return { assets, inbox: inbox.filter(f => !known.has(createHash('sha256').update(readFileSync(f)).digest('hex'))) };
}

export function assetFile(dir: string, id: string): { file: string; mime: string } {
  const a = loadHome(dir).assets.find(x => x.id === id); if (!a) throw new Error(`no asset ${id}`);
  if (!a.file) throw new Error(`asset ${id} is hotlinked (${a.sourceUrl}); there is no local file`);
  const file = join(dir, a.file);
  if (!/^assets\/[0-9a-f]{16}\.(png|jpg|webp)$/.test(a.file) || !existsSync(file)) throw new Error(`asset ${id} file is missing`);
  return { file, mime: a.mime };
}

