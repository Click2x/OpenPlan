// Phase 6 intake: reading one product page (local fixture, no network), refusing stores that forbid it,
// and a pasted chat reply that names images by file name.
import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHome, applyVerb, applyBatch, parseCommands, agentPrompt, type Home } from '../src/core';
import { runTool } from '../src/node/tools';
import { loadHome } from '../src/node/store';
import { parseProductHtml } from '../src/node/fetchProduct';
import { launchChromium } from '../src/node/browser';
import { pngOf } from './helpers';

const PAGE = (base: string) => `<!doctype html><html><head><title>Kids bookcase</title>
<meta property="og:title" content="Oak Kids Bookcase &amp; Toy Organizer"><meta property="og:image" content="${base}/c.png">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Shop"},{"@type":"Product","name":"Oak Kids Bookcase","sku":"KB-55",
"brand":{"@type":"Brand","name":"Horst"},"image":["${base}/a.png","/b.png"],"offers":{"@type":"Offer","price":"110.69","priceCurrency":"USD"},
"width":{"@type":"QuantitativeValue","value":55.1,"unitText":"in"},"height":"46.5 in","depth":{"value":11.8,"unitCode":"INH"}}]}</script></head>
<body><h1>Oak Kids Bookcase</h1><table><tr><th>Overall dimensions</th><td>55.1"W x 11.8"D x 46.5"H</td></tr><tr><th>Color</th><td>Oak</td></tr>
<tr><th>Top shelf height</th><td>9.7 in</td></tr></table><p>Ships in 2 days. Rated 4.7 of 5 by 280 buyers.</p></body></html>`;

describe('product pages', () => {
  it('reads JSON-LD, Open Graph and size lines as published, without interpreting them', () => {
    const p = parseProductHtml(PAGE('https://shop.example'), 'https://shop.example/p/kb55');
    expect(p.title).toBe('Oak Kids Bookcase'); expect(p.brand).toBe('Horst'); expect(p.sku).toBe('KB-55'); expect(p.price).toEqual({ v: 110.69, currency: 'USD' });
    expect(p.jsonLd).toEqual({ width: '55.1 in', height: '46.5 in', depth: '11.8 INH' });
    expect(p.specText).toContain('Overall dimensions: 55.1"W x 11.8"D x 46.5"H'); expect(p.specText).toContain('Top shelf height: 9.7 in');
    expect(p.specText.join(' ')).not.toMatch(/Rated|Ships/);
    expect(p.images).toEqual(['https://shop.example/a.png', 'https://shop.example/b.png', 'https://shop.example/c.png']);
  });
  it('refuses Amazon and says to send screenshots, without touching the network', async () => {
    const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(parseHome({ schema: 1, name: 't', units: 'in', rooms: [] })));
    for (const url of ['https://www.amazon.com/dp/B0TEST', 'https://amzn.to/abc', 'https://a.co/d/xyz']) {
      const r = await runTool(d, 'fetch_product', { url }); expect(r.ok).toBe(false); expect(r.message).toMatch(/screenshot/);
    }
    const f = await runTool(d, 'fetch_product', { url: 'file:///etc/passwd' }); expect(f.ok).toBe(false); expect(f.message).toMatch(/http/);
  });
});

const hasBrowser = await launchChromium().then(b => (b.close(), true), () => false);
describe.skipIf(!hasBrowser)('fetch_product against a local page', () => {
  it('returns the sizes and three assets (two photos and a page screenshot) with no outside network', async () => {
    const img = (c: [number, number, number]) => pngOf(40, 30, () => c);
    const files: Record<string, Buffer> = { '/a.png': img([200, 160, 110]), '/b.png': img([190, 150, 100]) };
    const srv = createServer((req, res) => {
      const u = req.url ?? '/';
      if (u === '/p/kb55') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE(`http://127.0.0.1:${(srv.address() as any).port}`)); return; }
      if (files[u]) { res.writeHead(200, { 'content-type': 'image/png' }); res.end(files[u]); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
    try {
      const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(parseHome({ schema: 1, name: 't', units: 'in', rooms: [] })));
      const r = await runTool(d, 'fetch_product', { url: `http://127.0.0.1:${(srv.address() as any).port}/p/kb55` });
      expect(r.ok, r.message).toBe(true);
      const data = r.data as { jsonLd: Record<string, string>; assets: { id: string; role: string }[]; failedImages: string[] };
      expect(data.jsonLd.width).toBe('55.1 in');
      expect(data.assets.map(a => a.role)).toEqual(['hero', 'side', 'dimensions']); expect(data.failedImages).toHaveLength(1); // c.png does not exist
      expect(loadHome(d).assets).toHaveLength(3);
    } finally { srv.close(); }
  }, 60000);
});

describe('paste-in', () => {
  it('the prompt for a chat AI explains products and file names', () => {
    const p = agentPrompt(); expect(p).toMatch(/add_product/); expect(p).toMatch(/file names/); expect(p).toMatch(/"quote"/);
  });
  it('a chat reply that names images by file name applies cleanly', () => {
    let h: Home = parseHome({ schema: 1, name: 't', units: 'in', rooms: [] });
    h = applyVerb(h, 'add_room', { id: 'r', name: 'Bedroom', rect: { w: 120, d: 118 } }).home;
    for (const [name, sha] of [['bookcase-hero.png', 'a'], ['bookcase-dims.jpg', 'b']]) h = applyVerb(h, 'register_asset', { file: `assets/${sha.repeat(16)}.png`, mime: 'image/png', w: 100, h: 80, bytes: 1, sha256: sha.repeat(64), origin: 'user-upload', note: name }).home;
    const reply = 'Here you go:\n```json\n' + JSON.stringify({ commands: [
      { verb: 'add_product', args: { id: 'kb', name: 'Bookcase', dims: [{ label: 'overall width', v: 55.1, src: 'listing-image', quote: '140cm/55.1in', asset: 'bookcase-dims.jpg' }, { label: 'overall depth', v: 11.8, src: 'listing-image', quote: '30cm/11.8in' }, { label: 'overall height', v: 46.5, src: 'listing-image', quote: '118cm/46.5in' }], parts: [{ name: 'bookcase', x: 0, y: 0, w: 55.1, d: 11.8, h: 46.5 }],
        images: [{ asset: 'bookcase-hero.png', role: 'hero' }] } },
      { verb: 'set_product_image', args: { item: 'kb', asset: 'Bookcase-Dims.jpg', role: 'dimensions', crop: { x: 0, y: 0.4, w: 1, h: 0.4 } } },
      { verb: 'place_item', args: { id: 'p_kb', item: 'kb', room: 'r', x: 10, y: 0 } },
    ], questions: [] }) + '\n```';
    const { commands } = parseCommands(reply), r = applyBatch(h, commands);
    expect(r.failed, r.failed?.message).toBeUndefined(); expect(r.applied).toBe(3);
    const it = r.home.items.find(i => i.id === 'kb')!;
    expect(it.product!.images.map(i => i.asset).sort()).toEqual(['img_aaaaaaaaaaaa', 'img_bbbbbbbbbbbb']);
    expect(it.product!.dims[0].asset).toBe('img_bbbbbbbbbbbb');
  });
});
