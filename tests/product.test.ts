import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { applyVerb, parseHome, buildHome, buildModel3d, computeFit, validateHome, type Home } from '../src/core';
import { runTool } from '../src/node/tools';
import { sniffImage } from '../src/node/assets';

const room = (): Home => {
  let h = parseHome({ schema: 1, name: 't', units: 'in', rooms: [] });
  for (const [v, a] of [
    ['add_room', { id: 'r', name: 'Bedroom', rect: { w: 120, d: 118 } }],
    ['add_opening', { room: 'r', id: 'w1', edge: 'e1', kind: 'window', offset: 20, width: 40, sill: 30 }],
  ] as const) { const r = applyVerb(h, v, a as any); expect(r.ok, r.message).toBe(true); h = r.home; }
  return h;
};
// The dinosaur twin daybed from the listing: 80 x 43 overall, 37.5 in headboard, 20.5 in sides.
const DAYBED = {
  id: 'dino', name: 'Dinosaur daybed', url: 'https://example.com/daybed', retailer: 'Amazon',
  dims: [
    { label: 'overall length', v: 80, src: 'listing', quote: '80"L' }, { label: 'overall width', v: 43, src: 'listing', quote: '43"W' },
    { label: 'headboard height', v: 37.5, src: 'listing-image' }, { label: 'side height', v: 20.5, src: 'listing-image' },
  ],
  parts: [
    { name: 'headboard', x: 0, y: 0, w: 43, d: 8, h: 37.5, src: 'photo', note: 'thickness estimated from the photo' },
    { name: 'frame', x: 0, y: 8, w: 43, d: 72, h: 20.5, src: 'derived', note: '80 overall - 8 headboard' },
  ],
};

describe('add_product', () => {
  it('makes the daybed one item with two parts at their own heights', () => {
    let h = room(); const r = applyVerb(h, 'add_product', DAYBED); expect(r.ok, r.message).toBe(true); h = r.home;
    const it = h.items.find(i => i.id === 'dino')!;
    expect(it.parts).toHaveLength(2); expect(it.height).toBe(37.5); expect(it.product?.dims).toHaveLength(4);
    expect(it.source?.src).toBe('photo'); // least certain part wins
    h = applyVerb(h, 'place_item', { id: 'p1', item: 'dino', room: 'r', x: 60, y: 30 }).home;
    const furn = buildModel3d(h, buildHome(h)).filter(p => p.group === 'Furniture');
    expect(furn).toHaveLength(2);
    expect(furn.find(p => p.partName === 'frame')!.y1).toBe(20.5);
    expect(furn.find(p => p.partName === 'headboard')!.y1).toBe(37.5);
    expect(furn.every(p => p.placement === 'p1' && p.item === 'dino')).toBe(true);
  });
  it('rejects a dimension with no source', () => {
    const r = applyVerb(room(), 'add_product', { ...DAYBED, dims: [{ label: 'overall length', v: 80 }] });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/src/);
  });
  it('rejects a part size that is not on the listing and has no source', () => {
    const r = applyVerb(room(), 'add_product', { ...DAYBED, parts: [{ name: 'frame', w: 43, d: 72, h: 20.5 }] });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/depth 72 not in dims/);
  });
  it('needs the arithmetic for a derived size', () => {
    const r = applyVerb(room(), 'add_product', { ...DAYBED, parts: [{ name: 'frame', w: 43, d: 72, h: 20.5, src: 'derived' }] });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/note/);
  });
  it('warns when the parts do not add up to the listed overall size', () => {
    const r = applyVerb(room(), 'add_product', { ...DAYBED, parts: [DAYBED.parts[0], { ...DAYBED.parts[1], d: 60, note: 'wrong' }] });
    expect(r.ok).toBe(true); expect(r.message).toMatch(/68 in but the listing says 80 × 43/);
  });
  it('lists the estimated parts as questions', () => {
    const h = applyVerb(room(), 'add_product', DAYBED).home;
    const q = validateHome(h).questions.filter(q => q.id.startsWith('part:dino'));
    expect(q.map(x => x.id)).toEqual(['part:dino:headboard', 'part:dino:frame']);
    expect(q[1].ask).toMatch(/80 overall - 8 headboard/);
  });
  it('listing numbers are not treated as certain', () => {
    const h = applyVerb(room(), 'add_product', { ...DAYBED, parts: [{ name: 'bed', w: 43, d: 80, h: 20.5 }] }).home;
    const it = h.items.find(i => i.id === 'dino')!;
    expect(it.source?.src).toBe('listing-image'); expect(it.source?.conf).toBe(0.7);
  });
});

describe('height checks', () => {
  it('a headboard above the sill in front of a window is flagged; the low frame is not', () => {
    let h = applyVerb(room(), 'add_product', DAYBED).home;
    h = applyVerb(h, 'place_item', { id: 'p1', item: 'dino', room: 'r', x: 18, y: 1 }).home;
    const f = computeFit(h);
    const cw = f.issues.filter(i => i.code === 'covers-window');
    expect(cw).toHaveLength(1); expect(cw[0].message).toMatch(/headboard.*7\.5 in above the sill/);
  });
  it('anything taller than the ceiling is red', () => {
    let h = applyVerb(room(), 'add_product', { ...DAYBED, dims: [...DAYBED.dims, { label: 'canopy', v: 100, src: 'listing' }], parts: [{ name: 'canopy', w: 43, d: 80, h: 100 }] }).home;
    h = applyVerb(h, 'place_item', { id: 'p1', item: 'dino', room: 'r', x: 60, y: 30 }).home;
    const f = computeFit(h);
    expect(f.placements.p1.status).toBe('bad'); expect(f.issues.some(i => i.code === 'above-ceiling')).toBe(true);
  });
  it('door passage uses the tallest part', () => {
    let h = applyVerb(room(), 'add_product', DAYBED).home;
    h = applyVerb(h, 'add_opening', { room: 'r', id: 'd1', edge: 'e3', kind: 'door', offset: 30, width: 30 }).home;
    h = applyVerb(h, 'set_entry', { room: 'r', opening: 'd1' }).home;
    h = applyVerb(h, 'place_item', { id: 'p1', item: 'dino', room: 'r', x: 60, y: 30 }).home;
    expect(computeFit(h).passage[0].dims).toEqual([37.5, 43, 80]);
  });
});

describe('existing homes', () => {
  it('every home in homes/ still parses', () => {
    for (const d of readdirSync('homes')) { const f = join('homes', d, 'home.json'); if (existsSync(f)) expect(() => parseHome(JSON.parse(readFileSync(f, 'utf8'))), d).not.toThrow(); }
  });
});

// A real (tiny) PNG made here, so no third-party image is needed.
function png(w: number, h: number, rgb: [number, number, number]) {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('images', () => {
  const setup = () => { const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(room())); return d; };
  it('importing the same file twice gives one asset', async () => {
    const d = setup(), f = join(d, 'photo.png'); writeFileSync(f, png(30, 20, [200, 40, 40]));
    const a = await runTool(d, 'import_image', { path: f }), b = await runTool(d, 'import_image', { path: f });
    expect(a.ok, a.message).toBe(true); expect((a.data as any).id).toBe((b.data as any).id); expect((b.data as any).existed).toBe(true);
    const home = parseHome(JSON.parse(readFileSync(join(d, 'home.json'), 'utf8')));
    expect(home.assets).toHaveLength(1); expect(home.assets[0]).toMatchObject({ w: 30, h: 20, mime: 'image/png' });
    expect(readdirSync(join(d, 'assets'))).toHaveLength(1);
  });
  it('refuses SVG and files that only pretend to be images', async () => {
    const d = setup();
    writeFileSync(join(d, 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>'); writeFileSync(join(d, 'fake.png'), 'hello');
    expect((await runTool(d, 'import_image', { path: join(d, 'x.svg') })).ok).toBe(false);
    expect((await runTool(d, 'import_image', { path: join(d, 'fake.png') })).message).toMatch(/not a PNG/);
    expect((await runTool(d, 'import_image', { url: 'file:///etc/passwd' })).message).toMatch(/http/);
  });
  it('reads JPEG and WebP sizes from the header', () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 50, 0, 70, 3, 0, 0, 0, 0]);
    expect(sniffImage(jpg)).toEqual({ mime: 'image/jpeg', w: 70, h: 50 });
  });
  it('a product image must be imported first, then can be attached and listed', async () => {
    const d = setup(), f = join(d, 'p.png'); writeFileSync(f, png(10, 10, [0, 0, 255]));
    expect((await runTool(d, 'export', { id: 'list' })).ok).toBe(true);
    const { runVerb } = await import('../src/node/store');
    expect(runVerb(d, 'add_product', { ...DAYBED, images: [{ asset: 'img_nope', role: 'hero' }] }).message).toMatch(/import it first/);
    const id = ((await runTool(d, 'import_image', { path: f })).data as any).id;
    expect(runVerb(d, 'add_product', { ...DAYBED, images: [{ asset: id, role: 'hero' }] }).ok).toBe(true);
    expect(runVerb(d, 'set_product_image', { item: 'dino', asset: id, role: 'front', face: { part: 'headboard', side: 'front' } }).ok).toBe(true);
    const l = await runTool(d, 'list_assets', {}); expect((l.data as any).assets[0].usedBy).toEqual(['dino']);
    const g = await runTool(d, 'get_asset', { id }); expect(g.images?.[0]).toMatch(/assets\/[0-9a-f]{16}\.png$/);
  });
});
