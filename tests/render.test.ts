// Render quality checks that need a browser: shadows land where the sun puts them, and snapshots stay fast.
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyVerb, buildSample, buildHome, resolveView, footprint, itemOf, polyToWorld } from '../src/core';
import { runTool } from '../src/node/tools';
import { launchChromium } from '../src/node/browser';

const hasBrowser = await launchChromium().then(b => (b.close(), true), () => false);

/** Luminance (0..255) at plan points in a PNG, decoded by the browser. */
async function lumAt(png: Buffer, pts: { x: number; y: number }[]): Promise<number[]> {
  const b = await launchChromium(); const page = await b.newPage();
  try {
    return await page.evaluate(async ({ src, pts }: { src: string; pts: { x: number; y: number }[] }) => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
      return pts.map(p => { let s = 0; const d = g.getImageData(Math.round(p.x) - 2, Math.round(p.y) - 2, 5, 5).data; for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return s / 25; });
    }, { src: `data:image/png;base64,${png.toString('base64')}`, pts });
  } finally { await b.close(); }
}

describe.skipIf(!hasBrowser)('rendering', () => {
  it('a tall box casts a shadow on the floor, away from the sun', async () => {
    let h = buildSample().home; h = { ...h, placements: [] };
    h = applyVerb(h, 'add_item', { item: { id: 'probe', name: 'probe', parts: [{ x: 0, y: 0, w: 12, d: 12 }], height: 60 } }).home;
    h = applyVerb(h, 'place_item', { id: 'p_probe', item: 'probe', room: 'living', x: 54, y: 69 }).home;
    const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(h));
    const W = 600, H = 500, t0 = Date.now();
    const r = await runTool(d, 'render_view', { preset: 'top:living', width: W, height: H });
    expect(r.ok, r.message).toBe(true);
    expect(Date.now() - t0).toBeLessThan(15000);
    // where the box is, in pixels of the orthographic top view (north up)
    const hg = buildHome(h), cam = resolveView(h, { preset: 'top:living' }, hg), pl = h.placements[0];
    const q = polyToWorld(hg, pl.room, footprint(itemOf(h, pl)!, pl)[0]), cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
    let hw = cam.half!.w, hh = cam.half!.h; if (hw / hh < W / H) hw = hh * W / H; else hh = hw * H / W;
    const px = (x: number, y: number) => ({ x: W / 2 + (x - cam.target.x) / hw * W / 2, y: H / 2 - (y - cam.target.y) / hh * H / 2 });
    // the sun stands at plan angle north + 215 degrees (render/scene.ts frame); the shadow falls the other way
    const az = ((h.north ?? 90) + 215) * Math.PI / 180, sx = -Math.cos(az), sy = -Math.sin(az);
    const [shade, lit] = await lumAt(readFileSync(r.files![0]), [px(cx + sx * 18, cy + sy * 18), px(cx - sx * 18, cy - sy * 18)]);
    expect(shade).toBeLessThan(lit * 0.9); // measured about 0.8 (shade 160, lit 200)
  }, 60000);
});
