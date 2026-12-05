// "Where could this go?" Search positions and rotations in a room and rank the ones with no problems.
import type { Home } from './schema';
import { applyVerb } from './verbs';
import { buildHome, itemBBox, footprint, obstaclePoly, polyToWorld } from './build';
import { computeFit, type FitStandard } from './fit';
import { bbox, v, polyInside, satDepth, segDist, type V } from './geom';

export interface Suggestion { x: number; y: number; rot: number; flip: boolean; score: number; why: string[]; status: 'ok' | 'warn' | 'bad' }
/**
 * Candidates are every 3 in and 4 rotations. Cheap geometric checks run on all of them; the full fit
 * (walkways, door swings, outlets) runs on the best few. Walls are preferred; keeping paths open scores higher.
 */
export function suggestPlacements(home: Home, itemId: string, roomId: string, o: { n?: number; step?: number; standard?: FitStandard; ignore?: string } = {}): Suggestion[] {
  if (o.ignore) home = { ...home, placements: home.placements.filter(p => p.id !== o.ignore) }; // moving a piece: its old spot is free
  const item = home.items.find(i => i.id === itemId), hg = buildHome(home), rg = hg.byId.get(roomId);
  if (!item || !rg) throw new Error(`unknown item "${itemId}" or room "${roomId}"`);
  const probeId = '__probe__', step = o.step ?? 3, bb = bbox(rg.poly), size = itemBBox(item);
  const base = applyVerb(home, 'place_item', { id: probeId, item: itemId, room: roomId, x: 0, y: 0 }).home;
  // everything a candidate can collide with, computed once
  const solids = [
    ...home.placements.filter(p => p.room === roomId).flatMap(p => { const it = home.items.find(i => i.id === p.item); return it ? footprint(it, p) : []; }),
    ...rg.room.obstacles.map(obstaclePoly),
  ];
  const swings = hg.openings.filter(o => o.swingPoly).map(o => polyToWorld(hg, o.room, o.swingPoly!));
  const cheap: { x: number; y: number; rot: number; flip: boolean; wall: number }[] = [];
  const inside = (parts: V[][]) => parts.every(q => polyInside(q, rg.poly));
  const probe = (x: number, y: number, rot: number) => { const h = structuredClone(base); const p = h.placements.find(q => q.id === probeId)!; p.x = x; p.y = y; p.rot = rot; return h; };
  for (const rot of [0, 90, 180, 270]) for (let x = bb.x0 - size.w; x <= bb.x1 + size.w; x += step) for (let y = bb.y0 - size.d; y <= bb.y1 + size.d; y += step) {
    const parts = footprint(item, { x, y, rot, flip: false });
    if (!inside(parts)) continue; // outside the walls
    if (parts.some(q => solids.some(o => satDepth(q, o) > 0.05))) continue; // furniture, heaters, outlets
    if (parts.some(q => swings.some(sw => satDepth(polyToWorld(hg, roomId, q), sw) > 0.05))) continue; // door swings
    let wall = 99; for (const q of parts) for (const c of q) for (let i = 0; i < rg.poly.length; i++) wall = Math.min(wall, segDist(c, rg.poly[i], rg.poly[(i + 1) % rg.poly.length]));
    cheap.push({ x, y, rot, flip: false, wall: wall > 0.05 && wall < 10 ? wall : 99 });
  }
  // prefer pieces flush to a wall (no 'wall-gap' info means touching or far away; touching wins by lowest slack)
  const scored = cheap.map(c => ({ ...c, s: c.wall === 99 ? 1 : 0.4 })).sort((a, b) => b.s - a.s);
  // thin the field: keep spread-out candidates so the answers are meaningfully different
  const picks: typeof scored = [];
  for (const c of scored) { if (picks.every(p => Math.hypot(p.x - c.x, p.y - c.y) > 24 || p.rot !== c.rot)) picks.push(c); if (picks.length >= 40) break; }
  const out: Suggestion[] = [];
  for (const c of picks) {
    const h = probe(c.x, c.y, c.rot), fit = computeFit(h, undefined, { standard: o.standard });
    const r = fit.placements[probeId], others = fit.issues.filter(i => !r.issues.includes(i) && (i.code === 'walkway-narrow' || i.code === 'door-blocked' || i.code === 'access-narrow'));
    const why: string[] = []; let score = 100;
    for (const i of r.issues) if (i.severity !== 'info') { score -= 25; why.push(i.message); }
    for (const i of others) { score -= 30; why.push(i.message); }
    const touching = !r.issues.some(i => i.code === 'wall-gap');
    score += touching ? 5 : 0;
    const minW = Math.min(...fit.walkways.filter(w => w.room === roomId).map(w => w.width), 99); score += Math.min(minW, 48) / 12;
    out.push({ x: c.x, y: c.y, rot: c.rot, flip: false, score: Math.round(score * 10) / 10, why, status: r.status });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, o.n ?? 5);
}
void v;
