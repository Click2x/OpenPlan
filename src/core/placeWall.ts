// "Put it against the north wall": the item's back flush to a wall, centred in the widest free stretch of that wall
// (clear of other furniture, fixtures and doorways), or at a given distance along it. The agent names a wall;
// the code computes the coordinates.
import type { Home } from './schema';
import { buildHome, footprint, itemOf, obstaclePoly, vecToWorld, type HomeG, type EdgeG } from './build';
import { V, v, sub, dot } from './geom';

export interface WallPlaceArgs { item: string; room: string; wall: string; at?: number | 'center' | 'free'; gap?: number; variant?: string; flip?: boolean; ignore?: string }
export interface WallPlace { x: number; y: number; rot: number; edge: string; note: string }

const COMPASS: Record<string, number> = { N: 0, E: -90, S: 180, W: 90 };

/** The room edge for an edge id or a compass letter (the longest wall whose outside faces that way). */
export function wallEdge(home: Home, hg: HomeG, room: string, wall: string): EdgeG {
  const rg = hg.byId.get(room); if (!rg) throw new Error(`no room ${room}`);
  const byId = rg.edges.find(e => e.id === wall); if (byId) return byId;
  const k = wall.trim().toUpperCase()[0];
  if (!(k in COMPASS) || wall.trim().length > 5) throw new Error(`wall must be an edge id (${rg.edges.map(e => e.id).join(', ')}) or N, E, S, W`);
  const north = ((home.north ?? 90) + COMPASS[k]) * Math.PI / 180, want = v(Math.cos(north), Math.sin(north));
  const cands = rg.edges.map(e => { const o = vecToWorld(hg, room, e.nIn); return { e, c: -(o.x * want.x + o.y * want.y) }; }).filter(x => x.c > 0.94);
  if (!cands.length) throw new Error(`${rg.room.name} has no wall facing ${k}`);
  return cands.sort((p, q) => q.e.len - p.e.len)[0].e;
}

export function wallPlacement(home: Home, a: WallPlaceArgs, hg: HomeG = buildHome(home)): WallPlace {
  const it = home.items.find(i => i.id === a.item); if (!it) throw new Error(`no item ${a.item}`);
  const rg = hg.byId.get(a.room)!, e = wallEdge(home, hg, a.room, a.wall), gap = a.gap ?? 0;
  // back of the item (local +y) faces out through the wall
  const out = v(-e.nIn.x, -e.nIn.y), rot = Math.round(Math.atan2(-out.x, out.y) * 180 / Math.PI * 1000) / 1000;
  const pts = footprint(it, { x: 0, y: 0, rot, flip: a.flip ?? false, variant: a.variant }).flat();
  const S = (p: V) => dot(sub(p, e.a), e.dir), T = (p: V) => dot(sub(p, e.a), e.nIn);
  const s0 = Math.min(...pts.map(S)), s1 = Math.max(...pts.map(S)), t0 = Math.min(...pts.map(T)), t1 = Math.max(...pts.map(T)), len = s1 - s0, depth = t1 - t0;
  // what already occupies the band along this wall
  const blocked: [number, number][] = [];
  const band = (poly: V[]) => { const ts = poly.map(T); if (Math.min(...ts) < gap + depth - 0.01 && Math.max(...ts) > 0.01) { const ss = poly.map(S); blocked.push([Math.min(...ss), Math.max(...ss)]); } };
  for (const pl of home.placements) if (pl.room === a.room && pl.id !== a.ignore) { const o = itemOf(home, pl); if (o) footprint(o, pl).forEach(band); }
  for (const ob of rg.room.obstacles) band(obstaclePoly(ob));
  for (const op of hg.openings) if (op.room === a.room && op.edge.id === e.id && op.op.kind !== 'window') blocked.push([op.offset, op.offset + op.width]);
  blocked.sort((p, q) => p[0] - q[0]);
  const free: [number, number][] = []; let c = 0;
  for (const [b0, b1] of blocked) { if (b0 > c) free.push([c, b0]); c = Math.max(c, b1); }
  if (c < e.len) free.push([c, e.len]);
  let start: number;
  if (typeof a.at === 'number') start = a.at;
  else if (a.at === 'center') start = (e.len - len) / 2;
  else {
    const fits = free.filter(([f0, f1]) => f1 - f0 >= len - 0.01).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
    if (!fits.length) throw new Error(`no free stretch of wall ${e.id} (${e.len} in) is ${len.toFixed(1)} in long. Free: ${free.map(([f0, f1]) => `${f0.toFixed(1)}–${f1.toFixed(1)} (${(f1 - f0).toFixed(1)} in)`).join(', ') || 'none'}`);
    start = (fits[0][0] + fits[0][1] - len) / 2;
  }
  const dS = start - s0, dT = gap - t0;
  const x = Math.round((e.dir.x * dS + e.nIn.x * dT) * 100) / 100, y = Math.round((e.dir.y * dS + e.nIn.y * dT) * 100) / 100;
  const span = free.find(([f0, f1]) => f0 <= start + 0.01 && f1 >= start + len - 0.01);
  const note = `back against wall ${e.id} (${e.len} in), from ${start.toFixed(1)} to ${(start + len).toFixed(1)} in along it` + (span ? `; clear ${(start - span[0]).toFixed(1)} in before and ${(span[1] - start - len).toFixed(1)} in after` : '; overlaps something along the wall');
  return { x, y, rot, edge: e.id, note };
}
