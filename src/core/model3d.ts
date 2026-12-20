// One neutral 3D description of the home. The live viewer and every 3D exporter (glTF, OBJ, ...) consume this,
// so what you see is what you export. Every part is a polygon in plan coordinates extruded between two heights.
import type { Home } from './schema';
import { buildHome, HomeG, polyToWorld, toWorld, vecToWorld, footprint, itemOf, partsOf, partZ } from './build';
import { V, v, add, mul, sub, len, cross } from './geom';

export interface Part3 {
  group: string; name: string; color: string; alpha?: number; poly: V[]; y0: number; y1: number; face?: 'up' | 'down';
  /** Furniture only: which placement, item and part this came from, so a renderer can attach product images. */
  placement?: string; item?: string; partIndex?: number; partName?: string;
}
export interface Model3dOptions { cutaway?: number; ceilings?: boolean; furniture?: boolean }
const STATUS = { ok: '#6fae9b', warn: '#e8b24a', bad: '#d6564e' } as const;
const rectAlong = (a: V, dir: V, s0: number, s1: number, nrm: V, t0: number, t1: number, k0 = 0, k1 = 0): V[] => {
  const p = (s: number, t: number) => add(add(a, mul(dir, s)), mul(nrm, t));
  return [p(s0 + k0 * t0, t0), p(s1 + k1 * t0, t0), p(s1 + k1 * t1, t1), p(s0 + k0 * t1, t1)];
};
/** How far along this wall its outer face runs past the corner, per inch of thickness, so it meets the neighbour's
 *  outer face exactly (a mitre): positive at an outside corner, negative at an inside one. d, n: this wall's direction
 *  and outward normal; d2, n2: the neighbour's. */
const mitre = (d: V, n: V, d2: V, n2: V) => { const c = cross(d, d2); return Math.abs(c) < 1e-6 ? 0 : cross(sub(n2, n), d2) / c; };

export function buildModel3d(home: Home, hg: HomeG = buildHome(home), opts: Model3dOptions = {}, status: Record<string, 'ok' | 'warn' | 'bad'> = {}): Part3[] {
  const parts: Part3[] = [];
  hg.rooms.forEach((rg, ri) => {
    const id = rg.room.id, g = rg.room.name, poly = polyToWorld(hg, id, rg.poly), CEIL = rg.ceiling, H = opts.cutaway ? Math.min(CEIL, opts.cutaway) : CEIL;
    parts.push({ group: g, name: 'floor', color: '#c9b99a', poly, y0: 0.02, y1: 0.02, face: 'up' });
    if (opts.ceilings) parts.push({ group: g, name: 'ceiling', color: '#f7f6f2', poly, y0: CEIL, y1: CEIL, face: 'down' });
    for (const e of rg.edges) {
      const a = toWorld(hg, id, e.a), d = vecToWorld(hg, id, e.dir), n = mul(vecToWorld(hg, id, e.nIn), -1);
      const t = rg.thickness - 0.05 * ri, off = 0.01 * ri;
      const E = rg.edges, prev = E[(e.i + E.length - 1) % E.length], next = E[(e.i + 1) % E.length], out = (x: typeof e) => mul(x.nIn, -1);
      const k0 = mitre(e.dir, out(e), prev.dir, out(prev)), k1 = mitre(e.dir, out(e), next.dir, out(next));
      const ops = hg.openings.filter(o => o.room === id && o.edge.id === e.id).sort((x, y) => x.offset - y.offset);
      const panel = (s0: number, s1: number, y0: number, y1: number, name = 'wall', color = '#f2efe6', alpha?: number) => {
        if (s1 - s0 < 0.01 || y1 - y0 < 0.01) return;
        // only solid wall reaching a corner is mitred; glass and lintels stop square at their opening
        const m0 = s0 < 0.01 && name === 'wall' ? k0 : 0, m1 = s1 > e.len - 0.01 && name === 'wall' ? k1 : 0;
        parts.push({ group: g, name, color, alpha, poly: rectAlong(a, d, s0, s1, n, off, off + t, m0, m1), y0, y1 });
      };
      let cur = 0;
      for (const o of ops) {
        panel(cur, o.offset, 0, H);
        const s1 = o.offset + o.width;
        if (o.op.kind === 'window') {
          panel(o.offset, s1, 0, Math.min(H, o.sill)); panel(o.offset, s1, o.sill + o.height, H);
          panel(o.offset, s1, o.sill, Math.min(H, o.sill + o.height), 'window glass', '#9cc7e0', 0.35);
        } else panel(o.offset, s1, o.height, H);
        if (o.op.kind === 'door' && o.hinge && o.swingPoly) {
          const hinge = toWorld(hg, id, o.hinge), open = vecToWorld(hg, id, o.swingsIn ? o.edge.nIn : o.nOut), closed = vecToWorld(hg, id, o.op.hinge === 'start' ? o.edge.dir : mul(o.edge.dir, -1));
          const k = 80 * Math.PI / 180, dir = add(mul(closed, Math.cos(k)), mul(open, Math.sin(k))), nn = v(-dir.y, dir.x);
          parts.push({ group: g, name: 'door', color: '#8a6240', poly: rectAlong(hinge, dir, 0, o.width, nn, -0.875, 0.875), y0: 0, y1: Math.min(H, o.height) - 0.5 });
        }
        cur = s1;
      }
      panel(cur, e.len, 0, H);
    }
  });
  if (opts.furniture !== false) for (const pl of home.placements) {
    const it = itemOf(home, pl); if (!it || !hg.byId.has(pl.room)) continue;
    const st = status[pl.id] ?? 'ok', color = st === 'ok' ? (it.color ?? STATUS.ok) : STATUS[st];
    const src = partsOf(it, pl.variant);
    footprint(it, pl).forEach((q, i) => {
      const p = src[i], z = partZ(it, p);
      parts.push({ group: 'Furniture', name: src.length > 1 ? `${it.name} (${p.name ?? `part ${i + 1}`})` : it.name, color: st === 'ok' && p.color ? p.color : color,
        poly: polyToWorld(hg, pl.room, q), y0: z.z0, y1: z.z1, placement: pl.id, item: it.id, partIndex: i, ...(p.name && { partName: p.name }) });
    });
  }
  return parts;
}
export { sub, len };
