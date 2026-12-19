// White-background removal for product photos: flood fill from the image border over near-white pixels, a soft
// edge, then trim to what is left. Runs in headless Chromium's canvas (no image library, no network, deterministic).
// The original is kept; the result is a new 'derived' asset. Photos on a busy background need a transparent PNG instead.
import { readFileSync } from 'node:fs';
import { launchChromium } from './browser';
import { assetFile, importBytes } from './assets';
import { loadHome, runVerb } from './store';
import { itemDisplay } from '../core';

type Crop = { x: number; y: number; w: number; h: number };
export interface CutoutResult { id: string; w: number; h: number; color: string; background: number; display?: { mode: string; reason?: string } }

export async function cutoutImage(dir: string, a: { asset: string; item?: string; crop?: Crop; tolerance?: number; setColor?: boolean }): Promise<CutoutResult> {
  const home = loadHome(dir), src = home.assets.find(x => x.id === a.asset); if (!src) throw new Error(`no asset ${a.asset}`);
  const it = a.item ? home.items.find(i => i.id === a.item) : undefined; if (a.item && !it) throw new Error(`no item ${a.item}`);
  const img = it?.product?.images.find(i => i.asset === a.asset);
  if (it && !img) throw new Error(`${a.item} has no image ${a.asset}; set_product_image first`);
  const crop = a.crop ?? img?.crop, { file, mime } = assetFile(dir, a.asset);
  const b = await launchChromium();
  try {
    const page = await b.newPage();
    await page.evaluate('window.__name = (f) => f'); // tsx/esbuild keepNames wraps functions in __name(); the page has none
    const r = await page.evaluate(async ({ uri, crop, tol }: { uri: string; crop?: Crop; tol: number }) => {
      const im = new Image(); im.src = uri; await im.decode();
      const c = crop ?? { x: 0, y: 0, w: 1, h: 1 }, sx = Math.round(c.x * im.width), sy = Math.round(c.y * im.height);
      const W = Math.max(1, Math.round(c.w * im.width)), H = Math.max(1, Math.round(c.h * im.height));
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d')!;
      g.drawImage(im, sx, sy, W, H, 0, 0, W, H);
      const id = g.getImageData(0, 0, W, H), d = id.data, N = W * H;
      const dist = (i: number) => Math.max(255 - d[i * 4], 255 - d[i * 4 + 1], 255 - d[i * 4 + 2]); // 0 = pure white
      const bg = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
      const seed = (i: number) => { if (!bg[i] && dist(i) <= tol) { bg[i] = 1; q[qt++] = i; } };
      for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
      for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
      while (qh < qt) { const i = q[qh++], x = i % W, y = (i - x) / W; if (x > 0) seed(i - 1); if (x < W - 1) seed(i + 1); if (y > 0) seed(i - W); if (y < H - 1) seed(i + W); }
      let nb = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
      const bins = new Map<number, [number, number, number, number]>();
      for (let i = 0; i < N; i++) {
        if (bg[i]) { d[i * 4 + 3] = 0; nb++; continue; }
        const x = i % W, y = (i - x) / W;
        // soft edge: a pixel touching the background fades by how close to white it is
        const edge = (x > 0 && bg[i - 1]) || (x < W - 1 && bg[i + 1]) || (y > 0 && bg[i - W]) || (y < H - 1 && bg[i + W]);
        if (edge) d[i * 4 + 3] = Math.min(255, Math.round(255 * Math.min(1, dist(i) / (tol * 2.5))));
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (!edge) { const k = (d[i * 4] >> 4) << 8 | (d[i * 4 + 1] >> 4) << 4 | d[i * 4 + 2] >> 4, e = bins.get(k) ?? [0, 0, 0, 0]; e[0] += d[i * 4]; e[1] += d[i * 4 + 1]; e[2] += d[i * 4 + 2]; e[3]++; bins.set(k, e); }
      }
      if (x1 < 0) return { error: 'the whole image is near-white; nothing to keep' };
      g.putImageData(id, 0, 0);
      const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
      out.getContext('2d')!.drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
      // the biggest colour area, preferring a coloured one over white or grey parts (bins, handles) when it is at least a quarter as big
      const ranked = [...bins.values()].sort((p, q) => q[3] - p[3]);
      const chroma = (e: number[]) => (Math.max(e[0], e[1], e[2]) - Math.min(e[0], e[1], e[2])) / e[3];
      const top = ranked.find(e => chroma(e) > 30 && e[3] >= ranked[0][3] * 0.25) ?? ranked[0] ?? [128, 128, 128, 1];
      const hex = '#' + [0, 1, 2].map(k => Math.round(top[k] / top[3]).toString(16).padStart(2, '0')).join('');
      return { png: out.toDataURL('image/png'), w: out.width, h: out.height, color: hex, background: nb / N };
    }, { uri: `data:${mime};base64,${readFileSync(file).toString('base64')}`, crop, tol: a.tolerance ?? 28 });
    if ('error' in r) throw new Error(r.error);
    if (r.background < 0.02) throw new Error('no white background found around the product; supply a transparent PNG or a photo on white');
    const saved = importBytes(dir, Buffer.from(r.png!.split(',')[1], 'base64'), { origin: 'derived', derivedFrom: a.asset, note: `cutout of ${a.asset}` });
    let display: CutoutResult['display'];
    if (it && img) {
      const v = runVerb(dir, 'set_product_image', { item: it.id, asset: a.asset, role: img.role, ...(img.crop && { crop: img.crop }), cutout: saved.id, ...(a.setColor !== false && { color: r.color }) });
      if (!v.ok) throw new Error(v.message);
      const h2 = loadHome(dir), it2 = h2.items.find(i => i.id === it.id)!; const dsp = itemDisplay(h2, it2); display = { mode: dsp.mode, reason: dsp.reason };
    }
    return { id: saved.id, w: r.w!, h: r.h!, color: r.color!, background: Math.round(r.background! * 1000) / 1000, display };
  } finally { await b.close(); }
}
