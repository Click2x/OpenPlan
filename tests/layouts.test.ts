import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyVerb, parseHome, buildHome, resolveView, polyToWorld, pointInPoly, buildSample, withLayout, footprint, type Home } from '../src/core';
import { runTool } from '../src/node/tools';
import { launchChromium } from '../src/node/browser';

const load = (d: string) => parseHome(JSON.parse(readFileSync(join('homes', d, 'home.json'), 'utf8')));
const homes = readdirSync('homes').filter(d => existsSync(join('homes', d, 'home.json')));
const ok = (h: Home, v: string, a: object) => { const r = applyVerb(h, v, a as any); expect(r.ok, r.message).toBe(true); return r; };

describe('layouts', () => {
  it('save, change, switch and come back restores each arrangement exactly', () => {
    let h = buildSample().home; const original = structuredClone(h.placements);
    h = ok(h, 'save_layout', { id: 'a', name: 'A' }).home;
    const p = h.placements[0]; h = ok(h, 'move_placement', { id: p.id, x: p.x + 5 }).home;
    h = ok(h, 'save_layout', { id: 'b', name: 'B' }).home;
    h = ok(h, 'use_layout', { id: 'a' }).home; expect(h.placements).toEqual(original);
    h = ok(h, 'use_layout', { id: 'b' }).home; expect(h.placements[0].x).toBe(p.x + 5);
  });
  it('switching keeps unsaved edits in the layout being left', () => {
    let h = buildSample().home;
    h = ok(h, 'save_layout', { id: 'a' }).home; h = ok(h, 'save_layout', { id: 'b' }).home;
    const p = h.placements[0]; h = ok(h, 'move_placement', { id: p.id, x: p.x + 7 }).home;
    const r = ok(h, 'use_layout', { id: 'a' }); expect(r.message).toMatch(/kept in b/);
    expect(r.home.layouts.find(l => l.id === 'b')!.placements[0].x).toBe(p.x + 7);
  });
  it('refuses to throw away an arrangement that was never saved', () => {
    let h = buildSample().home; h = ok(h, 'save_layout', { id: 'a' }).home; h = ok(h, 'remove_layout', { id: 'a' }).home;
    const p = h.placements[0]; h = ok(h, 'move_placement', { id: p.id, x: p.x + 3 }).home; h = { ...h, layouts: [{ id: 'z', name: 'z', placements: [] }] };
    expect(applyVerb(h, 'use_layout', { id: 'z' }).message).toMatch(/not saved/);
  });
  it('the demo home holds the loft and the daybed options, and they compare differently', () => {
    const h = load('demo-rental');
    expect(h.layouts.map(l => l.id)).toEqual(['loft', 'dino_cabinet', 'dino_bookshelf', 'dino_horstors']);
    const r = applyVerb(h, 'compare_layouts', { room: 'junie' }); expect(r.ok).toBe(true);
    const rows = r.data as { id: string; tightest?: { inches: number }; problems: number; warnings: number; unverified: string[] }[];
    expect(new Set(rows.map(x => x.tightest?.inches)).size).toBeGreaterThanOrEqual(3);
    expect(rows.find(x => x.id === 'dino_horstors')!.warnings).toBe(2); // covers the window sill, narrow walkway
    expect(rows.every(x => x.problems === 0)).toBe(true);
    expect(rows.find(x => x.id === 'dino_cabinet')!.unverified.join(' ')).toMatch(/headboard: photo/);
    expect(r.home).toBe(h); // read-only
  });
});

describe('view presets', () => {
  it('every doorway camera stands inside its room, in every home', () => {
    let n = 0;
    for (const d of homes) {
      const h = load(d), hg = buildHome(h);
      for (const rg of hg.rooms) {
        if (!hg.openings.some(o => o.room === rg.room.id && o.op.kind !== 'window')) continue;
        const c = resolveView(h, { preset: `doorway:${rg.room.id}` }, hg);
        expect(pointInPoly({ x: c.pos.x, y: c.pos.y }, polyToWorld(hg, rg.room.id, rg.poly)), `${d}/${rg.room.id}`).toBe('in'); n++;
      }
    }
    expect(n).toBeGreaterThan(5);
  });
  it('corner and elevation cameras stand inside the room, clear of door swings', () => {
    const h = withLayout(load('demo-rental'), 'dino_cabinet'), hg = buildHome(h);
    const poly = polyToWorld(hg, 'junie', hg.byId.get('junie')!.poly);
    const c = resolveView(h, { preset: 'corner:junie', target: 'p_dino' }, hg);
    expect(pointInPoly({ x: c.pos.x, y: c.pos.y }, poly)).toBe('in');
    for (const o of hg.openings.filter(o => o.swingPoly)) expect(pointInPoly({ x: c.pos.x, y: c.pos.y }, polyToWorld(hg, o.room, o.swingPoly!))).toBe('out');
    for (const e of hg.byId.get('junie')!.edges) { const v = resolveView(h, { preset: `elevation:junie/${e.id}` }, hg); expect(pointInPoly({ x: v.pos.x, y: v.pos.y }, poly), e.id).toBe('in'); expect(v.projection).toBe('orthographic'); }
  });
  it('the doorway view of Junie sees only Junie furniture', () => {
    const h = withLayout(load('demo-rental'), 'dino_cabinet');
    expect(resolveView(h, { preset: 'doorway:junie' }).visible.sort()).toEqual(['p_dino', 'p_toys']);
  });
  it('explains what is wrong with a bad preset', () => {
    const h = load('demo-rental');
    expect(() => resolveView(h, { preset: 'doorway:nope' })).toThrow(/Rooms:/);
    expect(() => resolveView(h, { preset: 'elevation:junie' })).toThrow(/Edges:/);
    expect(() => resolveView(h, { preset: 'sideways' })).toThrow(/Presets:/);
  });
  it('saved views resolve by id', () => {
    const r = applyVerb(load('demo-rental'), 'resolve_view', { view: 'junie_door', layout: 'dino_bookshelf' });
    expect(r.ok, r.message).toBe(true); expect((r.data as any).visible).toContain('p_toys');
  });
});

const hasBrowser = await launchChromium().then(b => (b.close(), true), () => false);
describe.skipIf(!hasBrowser)('render_view with presets and layouts', () => {
  it('renders a doorway view of a saved layout with no coordinates given', async () => {
    const d = mkdtempSync(join(tmpdir(), 'op-')); cpSync('homes/demo-rental/home.json', join(d, 'home.json'));
    const r = await runTool(d, 'render_view', { width: 320, height: 200, views: [{ preset: 'doorway:junie', layout: 'dino_cabinet' }, { view: 'junie_top', layout: 'dino_bookshelf' }, { preset: 'elevation:junie/e5' }] });
    expect(r.ok, r.message).toBe(true); expect(r.files).toHaveLength(3);
    for (const f of r.files!) { const png = readFileSync(f); expect(png.readUInt32BE(16)).toBe(320); expect(png.length).toBeGreaterThan(2000); }
    expect(JSON.parse(readFileSync(join(d, 'home.json'), 'utf8')).activeLayout).toBe('loft'); // rendering never switches the layout
  }, 60000);
});
void writeFileSync;

describe('place_item against a wall', () => {
  it('puts the back flush to the named wall, centred in the clear stretch, and reports the clearances', () => {
    let h = load('demo-rental'); h = ok(h, 'use_layout', { id: 'dino_horstors' }).home;
    h = { ...h, placements: h.placements.filter(p => p.id !== 'p_dresser') };
    const r = ok(h, 'place_item', { id: 'p_dresser', item: 'dresser5', room: 'junie', wall: 'N' });
    expect(r.message).toMatch(/wall e5/); expect(r.message).toMatch(/clear 14\.3 in before and 14\.3 in after/);
    const pl = r.home.placements.find(p => p.id === 'p_dresser')!, hg = buildHome(r.home);
    const it = r.home.items.find(i => i.id === 'dresser5')!;
    const ys = footprint(it, pl).flat().map(p => p.y); expect(Math.max(...ys)).toBeCloseTo(96.5, 1); // back on the north wall (room y 96.5)
    expect((r.data as { status: string }).status).toBe('ok');
    void hg;
  });
  it('the same wall by edge id, at a distance, and with a gap', () => {
    const h = load('demo-rental');
    const a = ok(h, 'place_item', { id: 'p_x', item: 'dresser5', room: 'junie', wall: 'e5', at: 'center', gap: 2 });
    expect(a.message).toMatch(/from 44\.8 to 74\.3/);
  });
  it('says where there is room when the wall is full', () => {
    let h = load('demo-rental'); h = ok(h, 'use_layout', { id: 'dino_horstors' }).home;
    const r = applyVerb(h, 'place_item', { id: 'p_y', item: 'dresser5', room: 'junie', wall: 'W' });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/no free stretch of wall e6.*Free:/);
  });
});
