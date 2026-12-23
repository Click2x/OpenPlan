export interface V { x: number; y: number }
export const v = (x: number, y: number): V => ({ x, y });
export const add = (a: V, b: V) => v(a.x + b.x, a.y + b.y);
export const sub = (a: V, b: V) => v(a.x - b.x, a.y - b.y);
export const mul = (a: V, k: number) => v(a.x * k, a.y * k);
export const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
export const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
export const len = (a: V) => Math.hypot(a.x, a.y);
export const norm = (a: V) => { const l = len(a) || 1; return v(a.x / l, a.y / l); };
export const left = (a: V) => v(-a.y, a.x);
export const D2R = Math.PI / 180;
export const rotV = (p: V, deg: number) => { const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R); return v(p.x * c - p.y * s, p.x * s + p.y * c); };
export const dirDeg = (a: V) => Math.atan2(a.y, a.x) / D2R;
export const mid = (a: V, b: V) => v((a.x + b.x) / 2, (a.y + b.y) / 2);
export const round = (n: number, p = 100) => Math.round(n * p) / p;

export function polyArea(p: V[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += cross(p[i], p[(i + 1) % p.length]);
  return s / 2;
}
export function centroid(p: V[]): V { return v(p.reduce((s, q) => s + q.x, 0) / p.length, p.reduce((s, q) => s + q.y, 0) / p.length); }

// Similarity transform: mirror (x -> -x) first, then rotate, then translate.
export interface Tf { rot: number; mirror: boolean; tx: number; ty: number }
export const ID: Tf = { rot: 0, mirror: false, tx: 0, ty: 0 };
export function tfVec(t: Tf, p: V): V { return rotV(t.mirror ? v(-p.x, p.y) : p, t.rot); }
/** world vector -> room-frame vector */
export function tfVecInv(t: Tf, w: V): V { const u = rotV(w, -t.rot); return t.mirror ? v(-u.x, u.y) : u; }
export function tfPointInv(t: Tf, w: V): V { return tfVecInv(t, v(w.x - t.tx, w.y - t.ty)); }
export function tfPoint(t: Tf, p: V): V { const r = tfVec(t, p); return v(r.x + t.tx, r.y + t.ty); }

export function segDist(p: V, a: V, b: V): number {
  const ab = sub(b, a), l2 = dot(ab, ab);
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return len(sub(p, add(a, mul(ab, t))));
}
export function pointInPoly(p: V, poly: V[], eps = 1e-6): 'in' | 'on' | 'out' {
  for (let i = 0; i < poly.length; i++) if (segDist(p, poly[i], poly[(i + 1) % poly.length]) < eps) return 'on';
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside ? 'in' : 'out';
}
export function segCross(a: V, b: V, c: V, d: V, eps = 1e-6): boolean {
  const o = (p: V, q: V, r: V) => cross(sub(q, p), sub(r, p));
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}
const edgesOf = (p: V[]) => p.map((a, i) => [a, p[(i + 1) % p.length]] as [V, V]);

/** inner fully inside outer (non-convex outer allowed). Touching boundaries is fine. */
export function polyInside(inner: V[], outer: V[], eps = 0.01): boolean {
  for (const p of inner) if (pointInPoly(p, outer, eps) === 'out') return false;
  for (const [a, b] of edgesOf(inner)) for (const [c, d] of edgesOf(outer)) if (segCross(a, b, c, d)) return false;
  for (const q of outer) if (pointInPoly(q, inner, eps) === 'in') return false;
  return true;
}
/** Any two simple polygons, interiors overlapping. Touching is not overlap. */
export function polysOverlap(a: V[], b: V[], eps = 0.01): boolean {
  for (const [p, q] of edgesOf(a)) for (const [r, s] of edgesOf(b)) if (segCross(p, q, r, s)) return true;
  for (const p of a) if (pointInPoly(p, b, eps) === 'in') return true;
  for (const p of b) if (pointInPoly(p, a, eps) === 'in') return true;
  // identical / fully coincident: test centroid
  const c = centroid(a);
  return pointInPoly(c, b, eps) === 'in' && pointInPoly(centroid(b), a, eps) === 'in';
}
/** SAT for two CONVEX polygons. Returns penetration depth (>0 overlap) or <=0 separation. */
export function satDepth(a: V[], b: V[]): number {
  let best = Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const e = sub(poly[(i + 1) % poly.length], poly[i]);
      const n = norm(v(-e.y, e.x));
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of a) { const d = dot(p, n); a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const p of b) { const d = dot(p, n); b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      best = Math.min(best, Math.min(a1, b1) - Math.max(a0, b0));
    }
  }
  return best;
}
/** Nearest point on segment ab to p. */
export function segClosest(p: V, a: V, b: V): V {
  const ab = sub(b, a), l2 = dot(ab, ab), t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return add(a, mul(ab, t));
}
/** The two nearest points of two polygons that do not overlap, and their distance. */
export function polyClosest(a: V[], b: V[]): { p: V; q: V; d: number } {
  let best = { p: a[0], q: b[0], d: Infinity };
  for (const p of a) for (const [c, d] of edgesOf(b)) { const q = segClosest(p, c, d), l = len(sub(p, q)); if (l < best.d) best = { p, q, d: l }; }
  for (const q of b) for (const [c, d] of edgesOf(a)) { const p = segClosest(q, c, d), l = len(sub(p, q)); if (l < best.d) best = { p, q, d: l }; }
  return best;
}
export function polyDist(a: V[], b: V[]): number {
  if (satDepth(a, b) > 0) return 0;
  let m = Infinity;
  for (const p of a) for (const [c, d] of edgesOf(b)) m = Math.min(m, segDist(p, c, d));
  for (const p of b) for (const [c, d] of edgesOf(a)) m = Math.min(m, segDist(p, c, d));
  return m;
}
/** Pie slice from direction `from` to direction `to` (shorter sweep) about c. Convex for <=180deg. */
export function sectorPoly(c: V, from: V, to: V, r: number, n = 16): V[] {
  const a0 = Math.atan2(from.y, from.x);
  let sweep = Math.atan2(to.y, to.x) - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  const pts = [c];
  for (let i = 0; i <= n; i++) { const a = a0 + (sweep * i) / n; pts.push(v(c.x + r * Math.cos(a), c.y + r * Math.sin(a))); }
  return pts;
}
export function bbox(p: V[]) {
  const xs = p.map(q => q.x), ys = p.map(q => q.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The map taking room A's frame to room B's frame, as {rot, mirror, tx, ty} (mirror first, then rotate, then translate). */
export function frameMap(a: Tf, b: Tf): Tf {
  const G = (p: V) => tfPointInv(b, tfPoint(a, p));
  const o = G(v(0, 0)), u = sub(G(v(1, 0)), o), w = sub(G(v(0, 1)), o), mirror = cross(u, w) < 0;
  return { rot: mirror ? dirDeg(mul(u, -1)) : dirDeg(u), mirror, tx: o.x, ty: o.y };
}
