import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyVerb, parseHome, compareLayouts, type Home } from '../src/core';
import { buildComparisonHtml, changedRooms, runExport } from '../src/export';
import { planSvg, esc } from '../src/export/planSvg';

const demo = () => parseHome(JSON.parse(readFileSync(join('homes', 'demo-rental', 'home.json'), 'utf8')));
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** The demo with a (fake) photo on the cabinet, as import_image + set_product_image would leave it. */
function withPhoto(h: Home): Home {
  const x = structuredClone(h);
  x.assets.push({ id: 'img_test', file: 'assets/test.png', mime: 'image/png', w: 1080, h: 2340, bytes: 70, sha256: '0'.repeat(64), origin: 'user-upload', addedAt: '2026-12-19' });
  x.items.find(i => i.id === 'vontint_cab')!.product!.images.push({ asset: 'img_test', role: 'hero', crop: { x: 0.17, y: 0.475, w: 0.76, h: 0.255 } });
  return x;
}

describe('comparison sheet', () => {
  it('finds the room the layouts differ in', () => {
    const h = demo(); expect(changedRooms(h, h.layouts.map(l => l.id))).toEqual(['junie']);
  });
  it('has every layout, its verdict, the listing link and where each number came from', () => {
    const h = demo(), html = buildComparisonHtml(h);
    for (const l of h.layouts) expect(html).toContain(esc(l.name));
    for (const r of compareLayouts(h, { room: 'junie' })) expect(html).toContain(r.problems ? 'problem' : r.warnings ? `${r.warnings} warning` : 'no warnings');
    const url = h.items.find(i => i.id === 'vontint_cab')!.product!.url;
    if (url) expect(html).toContain(esc(url));
    expect(html).toContain('listing picture'); expect(html).toContain('worked out'); expect(html).toContain('estimate');
    expect(html).toContain('Not verified yet');
  });
  it('names doors instead of ids and lists every warning it counts', () => {
    const h = demo(), html = buildComparisonHtml(h);
    expect(html).toContain('closet door → door to hall'); expect(html).not.toMatch(/door d\d/);
    for (const r of compareLayouts(h, { room: 'junie' })) expect(r.issues.filter(i => i.severity === 'warn').length).toBe(r.warnings);
  });
  it('a different wall length changes the verdict text: nothing is cached', () => {
    const h = demo(), before = buildComparisonHtml(h);
    const after = buildComparisonHtml(applyVerb(h, 'set_edge', { room: 'junie', edge: 'e5', length: 110 }).home);
    expect(after).not.toEqual(before);
  });
  it('shows product photos only when given, cropped, with the rights line', () => {
    const h = withPhoto(demo());
    const plain = buildComparisonHtml(h);
    expect(plain).not.toContain('<image'); expect(plain).not.toContain('Personal use only');
    const photo = buildComparisonHtml(h, { assets: { img_test: PIXEL } });
    expect(photo).toContain('<image'); expect(photo).toContain('Personal use only');
    expect(photo).toContain(`viewBox="${+(0.17 * 1080).toFixed(1)} ${+(0.475 * 2340).toFixed(1)}`);
  });
  it('the ordinary plan export never embeds images', () => {
    const h = withPhoto(demo());
    expect(planSvg(h, { furniture: true }).svg).not.toContain('<image');
    const f = runExport(h, 'plan-svg', { furniture: true })[0];
    expect(String(f.data)).not.toContain('<image');
  });
  it('a room crop draws only its own closet walls', () => {
    const h = demo();
    const n = (ids?: string[]) => (planSvg(h, { roomIds: ids }).svg.match(/fill="#2b2924"\/>/g) ?? []).length;
    expect(n(['junie'])).toBeLessThan(n());
  });
});
