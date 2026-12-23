import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseHome, buildHome, buildModel3d, wallSpans, pointInPoly, polyToWorld, v } from '../src/core';
import { baseboards, collisionSegs } from '../src/render/scene';

const demo = () => parseHome(JSON.parse(readFileSync(join('homes', 'demo-rental', 'home.json'), 'utf8')));

describe('wall joints', () => {
  const home = demo(), hg = buildHome(home), parts = buildModel3d(home, hg, { furniture: false });
  const hall = hg.byId.get('hall')!, junie = hg.byId.get('junie')!;
  // Junie's door to the hall is recorded on Junie only; the hall wall it passes through is the same 4.5 in solid
  const hallTop = hall.edges.find(e => wallSpans(hg, 'hall', e, hall.thickness).some(s => s.kind === 'door'))!;

  it("a door one room records cuts through the neighbour's side of the wall too", () => {
    const sp = wallSpans(hg, 'hall', hallTop, hall.thickness).find(s => s.kind === 'door')!;
    expect(sp.s1 - sp.s0).toBeGreaterThan(20);
    expect(sp.doors).toEqual([]); // the leaf is Junie's to draw
    const d2 = junie.edges.flatMap(e => wallSpans(hg, 'junie', e, junie.thickness)).find(s => s.doors.some(o => o.op.id === 'd2'))!;
    expect(d2.doors).toHaveLength(1);
    // no solid wall stands in the doorway, at knee height in the middle of the wall
    const mid = v(99.5, -120.25);
    expect(parts.filter(p => p.name === 'wall' && p.y0 < 20 && p.y1 > 20).some(p => pointInPoly(mid, p.poly) === 'in')).toBe(false);
  });

  it('the two records of the living/kitchen opening leave no sliver between them', () => {
    const k = hg.byId.get('kitchen')!, sp = k.edges.flatMap(e => wallSpans(hg, 'kitchen', e, k.thickness)).filter(s => s.kind === 'opening' && s.s1 - s.s0 > 40);
    expect(sp).toHaveLength(1);
    expect(sp[0].s1 - sp[0].s0).toBeCloseTo(46.5, 1);
  });

  it('baseboards and the walker treat that doorway as open from both sides', () => {
    const mid = v(99.5, -122.5 + 0.3); // hall side, just inside the hall
    expect(baseboards(hg).some(q => pointInPoly(mid, q) !== 'out')).toBe(false);
    const crosses = collisionSegs(hg).some(([a, b]) => Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.y + 122.5) < 0.01 && Math.min(a.x, b.x) < 99.5 && Math.max(a.x, b.x) > 99.5);
    expect(crosses).toBe(false);
  });

  it('a small space walled in on every side is filled solid', () => {
    const pocket = v(78, -175); // between the bath's notch and the hall
    expect(['floor', 'ceiling'].some(n => parts.some(p => p.name === n && pointInPoly(pocket, p.poly) === 'in'))).toBe(false);
    expect(parts.some(p => p.name === 'wall' && p.group === 'Walls' && pointInPoly(pocket, p.poly) === 'in')).toBe(true);
    // and it stays inside the walls round it: nothing of it reaches into a room
    for (const w of parts.filter(p => p.group === 'Walls')) for (const r of hg.rooms) for (const c of w.poly)
      expect(pointInPoly(c, polyToWorld(hg, r.room.id, r.poly)), `${r.room.id}`).not.toBe('in');
  });
});

describe('tightest-clearance dimension line', () => {
  it('gap spans run between the two pieces and are as long as the gap', async () => {
    const { withLayout, computeFit, gapsIn, len, sub } = await import('../src/core');
    const h = withLayout(demo(), 'dino_horstors'), fit = computeFit(h);
    const gap = fit.issues.find(i => i.code === 'narrow-gap' && i.span)!;
    expect(len(sub(gap.span![0], gap.span![1]))).toBeCloseTo(gap.margin!, 1);
    const w = fit.walkways.find(x => x.room === 'junie' && x.span)!;
    expect(len(sub(w.span![0], w.span![1]))).toBeCloseTo(w.width, 0);
    const t = gapsIn(h, fit, 'junie').tightest!;
    expect(t.inches).toBeCloseTo(14.3, 1); expect(t.span).toBeDefined();
  });
  it('the comparison sheet plan draws it', async () => {
    const { buildComparisonHtml } = await import('../src/export/comparison');
    const html = buildComparisonHtml(demo(), { room: 'junie' } as never);
    expect((html.match(/class="measure"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
});

describe('plan margin cards', () => {
  it('one card per product piece in the room, with a leader, and the photo only when given', async () => {
    const { planSvg, planCards } = await import('../src/export/planSvg');
    const { withLayout } = await import('../src/core');
    const h = withLayout(demo(), 'dino_horstors');
    const it = h.items.find(i => i.id === 'horstors')!;
    h.assets.push({ id: 'img_test', file: 'assets/x.png', mime: 'image/png', w: 400, h: 300, bytes: 10, sha256: 'x', origin: 'user-upload' } as never);
    it.product!.images.push({ asset: 'img_test', role: 'hero' } as never);
    const plain = planCards(h, { roomIds: ['junie'] });
    expect(plain.map(c => c.placement).sort()).toEqual(['p_dino', 'p_dresser', 'p_toys'].sort());
    expect(plain.every(c => !c.image)).toBe(true);
    const withPhoto = planCards(h, { roomIds: ['junie'], assets: { img_test: 'data:image/png;base64,AAAA' } });
    expect(withPhoto.find(c => c.placement === 'p_toys')!.image).toBeDefined();
    const svg = planSvg(h, { roomIds: ['junie'], furniture: true, cards: withPhoto }).svg;
    expect((svg.match(/class="plan-card"/g) ?? []).length).toBe(3);
    expect(svg).toContain('data:image/png;base64,AAAA');
    const w = (s: string) => +s.match(/viewBox="[^ ]+ [^ ]+ ([^ ]+)/)![1];
    expect(w(svg)).toBeGreaterThan(w(planSvg(h, { roomIds: ['junie'], furniture: true }).svg) + 100);
  });
});

describe('re-cropping a product photo', () => {
  it('keeps the image in its place in the list', async () => {
    const { applyVerb } = await import('../src/core');
    let h = demo();
    for (const [id, w] of [['img_a', 10], ['img_b', 20]] as const) h.assets.push({ id, file: `assets/${id}.png`, mime: 'image/png', w, h: w, bytes: 1, sha256: id, origin: 'user-upload', addedAt: '2026-01-01' } as never);
    h = applyVerb(h, 'set_product_image', { item: 'horstors', asset: 'img_a', role: 'hero' }).home;
    h = applyVerb(h, 'set_product_image', { item: 'horstors', asset: 'img_b', role: 'side' }).home;
    h = applyVerb(h, 'set_product_image', { item: 'horstors', asset: 'img_a', role: 'hero', crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }).home;
    const ims = h.items.find(i => i.id === 'horstors')!.product!.images;
    expect(ims.map(i => i.asset)).toEqual(['img_a', 'img_b']);
    expect(ims[0].crop).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
  });
});
