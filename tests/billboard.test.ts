// Product photos in 3D: which mode a product gets, the white-background cutout, and that a billboard stands at true size.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyVerb, parseHome, itemDisplay, resolveView, buildHome, type Home } from '../src/core';
import { runTool } from '../src/node/tools';
import { launchChromium } from '../src/node/browser';
import { loadHome, runVerb } from '../src/node/store';
import { planSvg } from '../src/export/planSvg';
import { pngOf } from './helpers';

const ok = (h: Home, v: string, a: object) => { const r = applyVerb(h, v, a as any); expect(r.ok, r.message).toBe(true); return r.home; };
// a daybed 80 in long, 37.5 in to the top of its headboard, set along the south wall of a plain room
function home(): Home {
  let h = parseHome({ schema: 1, name: 't', units: 'in', rooms: [] });
  h = ok(h, 'add_room', { id: 'r', name: 'Bedroom', rect: { w: 120, d: 118 } });
  h = ok(h, 'add_product', { id: 'bed', name: 'Daybed', dims: [{ label: 'length', v: 80, src: 'listing' }, { label: 'width', v: 43, src: 'listing' }, { label: 'headboard height', v: 37.5, src: 'listing' }],
    parts: [{ name: 'frame', x: 0, y: 0, w: 80, d: 43, h: 37.5 }] });
  return ok(h, 'place_item', { id: 'p_bed', item: 'bed', room: 'r', x: 20, y: 6 });
}
const asset = (id: string, w: number, h: number) => ({ id, file: `assets/${id}.png`, mime: 'image/png' as const, w, h, bytes: 1, sha256: id.padEnd(64, '0'), origin: 'user-upload' as const, addedAt: 'x' });

describe('product display', () => {
  it('a cutout with the listed shape stands in the room; a wrong-shaped one becomes a card with the reason', () => {
    const h = home(); h.assets.push(asset('img_a', 1000, 600), asset('img_cut', 800, 375), asset('img_odd', 400, 400));
    const it = h.items.find(i => i.id === 'bed')!;
    expect(itemDisplay(h, it).mode).toBe('proxy');
    it.product!.images = [{ asset: 'img_a', role: 'hero' }];
    const card = itemDisplay(h, it); expect(card.mode).toBe('card'); expect(card.reason).toMatch(/no cutout/);
    it.product!.images = [{ asset: 'img_a', role: 'hero', cutout: 'img_cut' }];
    const bb = itemDisplay(h, it); expect(bb.mode).toBe('billboard'); expect(bb.w).toBe(80); expect(bb.h).toBe(37.5);
    it.product!.images = [{ asset: 'img_a', role: 'hero', cutout: 'img_odd' }];
    const odd = itemDisplay(h, it); expect(odd.mode).toBe('card'); expect(odd.reason).toMatch(/not a straight-on view/);
    it.product!.display = 'proxy'; expect(itemDisplay(h, it).mode).toBe('proxy');
  });
  it('the ordinary plan export never contains a product image', () => {
    const h = home(); h.assets.push(asset('img_a', 1000, 600)); h.items[0].product!.images = [{ asset: 'img_a', role: 'hero' }];
    expect(planSvg(h, { furniture: true }).svg).not.toContain('<image');
  });
});

const hasBrowser = await launchChromium().then(b => (b.close(), true), () => false);
describe.skipIf(!hasBrowser)('cutout and billboard', () => {
  // 1000 x 575 photo: an 800 x 375 green daybed (80:37.5) on white
  const GREEN: [number, number, number] = [40, 160, 90];
  const photo = pngOf(1000, 575, (x, y) => x >= 100 && x < 900 && y >= 100 && y < 475 ? GREEN : [252, 252, 250]);
  async function setup() {
    const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(home())); writeFileSync(join(d, 'p.png'), photo);
    const im = await runTool(d, 'import_image', { path: join(d, 'p.png') }); expect(im.ok, im.message).toBe(true);
    const id = (im.data as { id: string }).id;
    const r = await runTool(d, 'render_view', { preset: 'top:r', width: 200, height: 200 }); expect(r.ok).toBe(true); // proxy still renders
    const s = runVerb(d, 'set_product_image', { item: 'bed', asset: id, role: 'hero' }); expect(s.ok, s.message).toBe(true);
    return { d, id };
  }
  it('removes the white background, trims, takes the colour, and the daybed becomes a billboard', async () => {
    const { d, id } = await setup();
    const c = await runTool(d, 'cutout_image', { asset: id, item: 'bed' }); expect(c.ok, c.message).toBe(true);
    const r = c.data as { w: number; h: number; color: string; display: { mode: string } };
    expect(Math.abs(r.w - 800)).toBeLessThanOrEqual(2); expect(Math.abs(r.h - 375)).toBeLessThanOrEqual(2);
    expect(r.color).toBe('#28a05a'); expect(r.display.mode).toBe('billboard');
    const h = loadHome(d); expect(h.items[0].product!.images[0].cutout).toBeTruthy(); expect(h.items[0].color).toBe('#28a05a');
  }, 60000);
  it('the billboard stands 80 in wide and 37.5 in tall, within 2 percent, seen straight on', async () => {
    const { d, id } = await setup();
    expect((await runTool(d, 'cutout_image', { asset: id, item: 'bed', setColor: false })).ok).toBe(true);
    const W = 900, H = 600, h = loadHome(d), hg = buildHome(h);
    const edge = hg.rooms[0].edges.find(e => Math.abs(e.dir.y) < 1e-6 && e.nIn.y > 0)!; // the south wall, the bed's long side runs along it
    const r = await runTool(d, 'render_view', { preset: `elevation:r/${edge.id}`, width: W, height: H, labels: false }); expect(r.ok, r.message).toBe(true);
    const cam = resolveView(h, { preset: `elevation:r/${edge.id}` }, hg);
    let hw = cam.half!.w, hh = cam.half!.h; if (hw / hh < W / H) hw = hh * W / H; else hh = hw * H / W;
    const ppi = W / (2 * hw);
    const b = await launchChromium(); const page = await b.newPage();
    const box = await page.evaluate(async (src: string) => {
      const im = new Image(); im.src = src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const g = c.getContext('2d')!; g.drawImage(im, 0, 0); const dd = g.getImageData(0, 0, c.width, c.height).data;
      let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (dd[i + 1] > dd[i] + 40 && dd[i + 1] > dd[i + 2] + 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      return { w: x1 - x0 + 1, h: y1 - y0 + 1 };
    }, `data:image/png;base64,${readFileSync(r.files![0]).toString('base64')}`);
    await b.close();
    expect(Math.abs(box.w / ppi / 80 - 1)).toBeLessThan(0.02);
    expect(Math.abs(box.h / ppi / 37.5 - 1)).toBeLessThan(0.02);
  }, 60000);
});
