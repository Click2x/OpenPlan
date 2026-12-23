import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { applyVerb, parseHome, itemBBox, footprint, shapeParts, type Home } from '../src/core';

const demo = () => parseHome(JSON.parse(readFileSync(join('homes', 'demo-rental', 'home.json'), 'utf8')));
const dim = (label: string, v: number) => ({ label, v, src: 'listing' as const });
const run = (h: Home, verb: string, args: object) => { const r = applyVerb(h, verb, args); if (!r.ok) throw new Error(r.message); return r; };
const product = (h: Home, id: string, kind: string, dims: ReturnType<typeof dim>[]) => run(h, 'add_product', { id, name: id, dims, shape: { kind } });

describe('shape templates', () => {
  it('every kind covers exactly the listed overall size', () => {
    for (const kind of ['bed', 'daybed', 'sofa', 'table', 'desk', 'bookcase', 'dresser', 'box']) {
      const it = product(demo(), 'x', kind, [dim('overall width', 80), dim('overall depth', 38), dim('overall height', 34)]).home.items.find(i => i.id === 'x')!;
      const bb = itemBBox(it), long = Math.max(bb.w, bb.d), short = Math.min(bb.w, bb.d);
      expect([long, short, it.height], kind).toEqual([80, 38, 34]);
    }
  });
  it('uses listed features, and marks what it assumed', () => {
    const r = product(demo(), 'bed', 'bed', [dim('overall length', 80), dim('overall width', 43), dim('overall height', 37.5), dim('side height', 20.5)]);
    const [hb, frame] = r.home.items.find(i => i.id === 'bed')!.parts;
    expect(hb).toMatchObject({ y: 77, w: 43, d: 3, h: 37.5, source: { src: 'default' } });
    expect(frame).toMatchObject({ y: 0, d: 77, h: 20.5, source: { src: 'default' } });
    expect(JSON.stringify(r.data)).toContain('headboard (default');
  });
  it('a one-box piece with listed sizes has nothing to confirm, and keeps its own width and depth', () => {
    const it = product(demo(), 'd', 'dresser', [dim('width', 15), dim('depth', 20), dim('height', 45)]).home.items.find(i => i.id === 'd')!;
    expect(it.parts).toHaveLength(1);
    expect(it.parts[0]).toMatchObject({ w: 15, d: 20, source: { src: 'listing' } });
  });
  it('says which sizes are missing', () => {
    expect(() => shapeParts('sofa', [dim('width', 80)])).toThrow(/two of .* and overall height/);
    expect(applyVerb(demo(), 'add_product', { id: 'x', name: 'x', dims: [dim('width', 1)] }).ok).toBe(false);
  });
});

describe('try_items', () => {
  const setup = () => {
    let h = run(demo(), 'use_layout', { id: 'dino_horstors' }).home;
    h = product(h, 'narrow', 'dresser', [dim('width', 24), dim('depth', 18), dim('height', 40)]).home;
    return product(h, 'wide', 'dresser', [dim('width', 70), dim('depth', 18), dim('height', 40)]).home;
  };
  it('puts each candidate in the spot, back edge kept, without touching the arrangement being edited', () => {
    const h = setup(), before = JSON.stringify(h.placements), r = run(h, 'try_items', { placement: 'p_dresser', items: ['dresser5', 'narrow', 'wide'] });
    expect(JSON.stringify(r.home.placements)).toBe(before);
    expect(r.home.activeLayout).toBe('dino_horstors');
    const box = (lid: string) => { const p = r.home.layouts.find(l => l.id === lid)!.placements.find(q => q.id === 'p_dresser')!, pts = footprint(r.home.items.find(i => i.id === p.item)!, p).flat();
      return { back: Math.max(...pts.map(q => q.y)), mid: (Math.min(...pts.map(q => q.x)) + Math.max(...pts.map(q => q.x))) / 2 }; };
    const cur = box('p_dresser-dresser5'), nar = box('p_dresser-narrow');
    expect(nar.back).toBeCloseTo(cur.back, 1); expect(nar.mid).toBeCloseTo(cur.mid, 1);
    const rows = (r.data as { comparison: { id: string; problems: number }[] }).comparison;
    expect(rows.map(x => [x.id, x.problems > 0])).toEqual([['p_dresser-dresser5', false], ['p_dresser-narrow', false], ['p_dresser-wide', true]]); // 58 in of room between organizer and daybed
  });
  it('slides a wider piece along the wall when that is enough to clear', () => {
    let h = setup(); const p = h.placements.find(q => q.id === 'p_dresser')!;
    h = run(h, 'move_placement', { id: 'p_dresser', x: p.x + 14 }).home; // almost against the daybed
    h = product(h, 'mid', 'dresser', [dim('width', 40), dim('depth', 15.6), dim('height', 40)]).home;
    const r = run(h, 'try_items', { placement: 'p_dresser', items: ['mid'] });
    const d = r.data as { notes: string[]; comparison: { problems: number }[] };
    expect(d.notes[0]).toMatch(/slid 5 in/); expect(d.comparison[0].problems).toBe(0);
  });
  it('explains unknown ids', () => {
    expect(applyVerb(setup(), 'try_items', { placement: 'nope', items: ['narrow'] }).message).toMatch(/no placement nope/);
    expect(applyVerb(setup(), 'try_items', { placement: 'p_dresser', items: ['nope'] }).message).toMatch(/no item nope/);
  });
});
