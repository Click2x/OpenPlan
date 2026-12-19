import type { HomeG } from './build';
import { polyToWorld } from './build';
import { V, v, add, sub, mul, len } from './geom';

/**
 * Wall outlines for closets (they sit inside the house outline). Edges on the outside get a full outward wall;
 * edges shared with another room get the wall on the closet side, matching the neighbour's own outward wall.
 */
export function closetWallQuads(hg: HomeG, only?: string[]): V[][] {
  const quads: V[][] = [];
  const others = hg.rooms.filter(r => r.room.kind !== 'closet').map(r => polyToWorld(hg, r.room.id, r.poly));
  const onBoundary = (p: V) => others.some(poly => poly.some((a, i) => {
    const b = poly[(i + 1) % poly.length], ab = sub(b, a), l2 = ab.x * ab.x + ab.y * ab.y || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2));
    return len(sub(p, add(a, mul(ab, t)))) < 0.6;
  }));
  for (const rg of hg.rooms.filter(r => r.room.kind === 'closet' && (!only || only.includes(r.room.id)))) {
    const P = polyToWorld(hg, rg.room.id, rg.poly), c = v(P.reduce((s, p) => s + p.x, 0) / P.length, P.reduce((s, p) => s + p.y, 0) / P.length), t = rg.thickness;
    P.forEach((a, i) => {
      const b = P[(i + 1) % P.length], l = len(sub(b, a)); if (l < 1e-6) return;
      const d = mul(sub(b, a), 1 / l), mid = mul(add(a, b), 0.5);
      let n = v(-d.y, d.x); if ((c.x - mid.x) * n.x + (c.y - mid.y) * n.y > 0) n = mul(n, -1); // n points away from the closet
      if (onBoundary(mid)) { const m = mul(n, -t); quads.push([a, b, add(b, m), add(a, m)]); }
      else { const A = sub(a, mul(d, t)), B = add(b, mul(d, t)), m = mul(n, t); quads.push([A, B, add(B, m), add(A, m)]); }
    });
  }
  return quads;
}
