// One neutral 3D description of the home. The live viewer and every 3D exporter (glTF, OBJ, ...) consume this,
// so what you see is what you export. Every part is a polygon in plan coordinates extruded between two heights.
import type { Home } from './schema';
import { buildHome, HomeG, EdgeG, OpeningG, polyToWorld, toWorld, vecToWorld, footprint, itemOf, partsOf, partZ } from './build';
import { V, v, add, mul, sub, len, cross, dot } from './geom';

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

export interface WallSpan { s0: number; s1: number; kind: 'window' | 'door' | 'opening'; sill: number; top: number; glass: boolean; doors: OpeningG[] }
/** The holes in one room's wall along edge e, in offsets along e. A wall between two rooms is one solid, so a door or
 *  opening the neighbour records on its side of it (the line t away, facing back) cuts through here too. Holes that
 *  overlap merge into one, so two slightly different records of the same doorway leave no sliver of wall in it.
 *  A door leaf is drawn once, by the first room that records it. */
export function wallSpans(hg: HomeG, roomId: string, e: EdgeG, t: number): WallSpan[] {
  const A = toWorld(hg, roomId, e.a), D = vecToWorld(hg, roomId, e.dir), N = mul(vecToWorld(hg, roomId, e.nIn), -1);
  const order = new Map(hg.rooms.map((r, i) => [r.room.id, i])), mine = order.get(roomId) ?? 0;
  type Hole = WallSpan & { rooms: string[]; leafElsewhere: boolean };
  const raw: { s0: number; s1: number; o: OpeningG; own: boolean }[] = [];
  for (const o of hg.openings) {
    if (o.room === roomId && o.edge.id === e.id) { raw.push({ s0: o.offset, s1: o.offset + o.width, o, own: true }); continue; }
    if (o.room === roomId) continue;
    const a = toWorld(hg, o.room, o.a), b = toWorld(hg, o.room, o.b);
    if (dot(vecToWorld(hg, o.room, o.edge.dir), D) > -0.99) continue; // the far face of this wall runs the other way
    if (Math.abs(dot(sub(a, A), N) - t) > 1 || Math.abs(dot(sub(b, A), N) - t) > 1) continue; // not on the far face of this wall
    const pa = dot(sub(a, A), D), pb = dot(sub(b, A), D), s0 = Math.max(0, Math.min(pa, pb)), s1 = Math.min(e.len, Math.max(pa, pb));
    if (s1 - s0 >= 0.5) raw.push({ s0, s1, o, own: false });
  }
  raw.sort((x, y) => x.s0 - y.s0);
  const rank = { window: 0, opening: 1, door: 2 } as const, out: Hole[] = [];
  for (const { s0, s1, o, own } of raw) {
    const kind = o.op.kind, top = o.sill + o.height, leaf = kind === 'door' && !!o.hinge && !!o.swingPoly, last = out[out.length - 1];
    if (last && s0 < last.s1 - 0.01) {
      // the same hole recorded from both sides (or two holes that touch): one hole, as wide and tall as both
      last.s1 = Math.max(last.s1, s1); last.top = Math.max(last.top, top);
      if (rank[kind] > rank[last.kind]) { last.kind = kind; last.sill = 0; } else if (last.kind === 'window' && kind === 'window') last.sill = Math.min(last.sill, o.sill);
      last.glass ||= own && kind === 'window';
      if (leaf && own) last.doors.push(o);
      if (leaf && !own && (order.get(o.room) ?? 0) < mine) last.leafElsewhere = true;
      last.rooms.push(o.room);
    } else out.push({ s0, s1, kind, sill: kind === 'window' ? o.sill : 0, top, glass: own && kind === 'window', doors: leaf && own ? [o] : [],
      rooms: [o.room], leafElsewhere: leaf && !own && (order.get(o.room) ?? 0) < mine });
  }
  // a door leaf both rooms record is drawn by the first of them only
  return out.map(({ rooms: _r, leafElsewhere, ...sp }) => ({ ...sp, glass: sp.kind === 'window' && sp.glass, doors: leafElsewhere ? [] : sp.doors }));
}

/** Small spaces closed in on every side by walls but inside no room (a chase between a bathroom notch and a hall,
 *  say) are filled as solid wall, so the model shows no hole down into nothing. Found on a half-inch grid. */
const POCKET_MAX = 1000; // sq in: anything bigger is a space someone should measure, not wall
export function fillPockets(hg: HomeG, parts: Part3[], cutaway?: number): Part3[] {
  const C = 0.5, polys = [...hg.rooms.map(r => polyToWorld(hg, r.room.id, r.poly)), ...parts.filter(p => p.name !== 'door').map(p => p.poly)];
  const xs = polys.flat().map(p => p.x), ys = polys.flat().map(p => p.y);
  const x0 = Math.min(...xs) - 2 * C, y0 = Math.min(...ys) - 2 * C, W = Math.ceil((Math.max(...xs) + 2 * C - x0) / C), Hn = Math.ceil((Math.max(...ys) + 2 * C - y0) / C);
  if (W * Hn > 4e6) return []; // a very large plan: skip rather than stall
  const grid = new Uint8Array(W * Hn); // 1 = room or wall
  for (const poly of polys) for (let j = 0; j < Hn; j++) { // scanline fill at cell centres
    const y = y0 + (j + 0.5) * C, cuts: number[] = [];
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((a.y <= y) !== (b.y <= y)) cuts.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x)); }
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k += 2) for (let i = Math.max(0, Math.ceil((cuts[k] - x0) / C - 0.5)); i < W && x0 + (i + 0.5) * C <= cuts[k + 1]; i++) grid[j * W + i] = 1;
  }
  const seen = new Uint8Array(W * Hn), out: Part3[] = [];
  const H = Math.min(...hg.rooms.map(r => r.ceiling), cutaway || Infinity);
  const flood = (start: number) => { const cells = [start], q = [start]; seen[start] = 1;
    while (q.length) { const c = q.pop()!, i = c % W, j = (c - i) / W;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= Hn) continue; const n = b * W + a; if (!seen[n] && !grid[n]) { seen[n] = 1; q.push(n); cells.push(n); } } }
    return cells; };
  flood(0); // everything open to the outside of the plan
  for (let c = 0; c < W * Hn; c++) {
    if (seen[c] || grid[c]) continue;
    const cells = flood(c);
    if (cells.length * C * C > POCKET_MAX) continue;
    // one box per run of cells in a row, merged down while the run repeats; grown by a cell so it overlaps the walls round it
    const rows = new Map<number, number[]>(); for (const n of cells) { const j = Math.floor(n / W); (rows.get(j) ?? rows.set(j, []).get(j)!).push(n % W); }
    const boxes: { i0: number; i1: number; j0: number; j1: number }[] = [];
    for (const j of [...rows.keys()].sort((a, b) => a - b)) {
      const is = rows.get(j)!.sort((a, b) => a - b); let s = 0;
      for (let k = 1; k <= is.length; k++) if (k === is.length || is[k] !== is[k - 1] + 1) {
        const i0 = is[s], i1 = is[k - 1], b = boxes.find(x => x.i0 === i0 && x.i1 === i1 && x.j1 === j - 1);
        if (b) b.j1 = j; else boxes.push({ i0, i1, j0: j, j1: j }); s = k;
      }
    }
    for (const b of boxes) {
      const ax = x0 + (b.i0 - 1) * C, bx = x0 + (b.i1 + 2) * C, ay = y0 + (b.j0 - 1) * C, by = y0 + (b.j1 + 2) * C;
      out.push({ group: 'Walls', name: 'wall', color: '#f2efe6', poly: [v(ax, ay), v(bx, ay), v(bx, by), v(ax, by)], y0: 0, y1: H });
    }
  }
  return out;
}

export function buildModel3d(home: Home, hg: HomeG = buildHome(home), opts: Model3dOptions = {}, status: Record<string, 'ok' | 'warn' | 'bad'> = {}): Part3[] {
  const parts: Part3[] = [];
  hg.rooms.forEach(rg => {
    const id = rg.room.id, g = rg.room.name, poly = polyToWorld(hg, id, rg.poly), CEIL = rg.ceiling, H = opts.cutaway ? Math.min(CEIL, opts.cutaway) : CEIL;
    parts.push({ group: g, name: 'floor', color: '#c9b99a', poly, y0: 0.02, y1: 0.02, face: 'up' });
    if (opts.ceilings) parts.push({ group: g, name: 'ceiling', color: '#f7f6f2', poly, y0: CEIL, y1: CEIL, face: 'down' });
    for (const e of rg.edges) {
      const a = toWorld(hg, id, e.a), d = vecToWorld(hg, id, e.dir), n = mul(vecToWorld(hg, id, e.nIn), -1);
      // two rooms sharing a wall draw the same solid in the same place; identical faces render as one, with no seam
      const t = rg.thickness, off = 0;
      const E = rg.edges, prev = E[(e.i + E.length - 1) % E.length], next = E[(e.i + 1) % E.length], out = (x: typeof e) => mul(x.nIn, -1);
      const k0 = mitre(e.dir, out(e), prev.dir, out(prev)), k1 = mitre(e.dir, out(e), next.dir, out(next));
      const spans = wallSpans(hg, rg.room.id, e, t);
      const panel = (s0: number, s1: number, y0: number, y1: number, name = 'wall', color = '#f2efe6', alpha?: number) => {
        if (s1 - s0 < 0.01 || y1 - y0 < 0.01) return;
        // only solid wall reaching a corner is mitred; glass and lintels stop square at their opening
        const m0 = s0 < 0.01 && name === 'wall' ? k0 : 0, m1 = s1 > e.len - 0.01 && name === 'wall' ? k1 : 0;
        parts.push({ group: g, name, color, alpha, poly: rectAlong(a, d, s0, s1, n, off, off + t, m0, m1), y0, y1 });
      };
      let cur = 0;
      for (const sp of spans) {
        panel(cur, sp.s0, 0, H);
        if (sp.kind === 'window') {
          panel(sp.s0, sp.s1, 0, Math.min(H, sp.sill)); panel(sp.s0, sp.s1, sp.top, H);
          if (sp.glass) panel(sp.s0, sp.s1, sp.sill, Math.min(H, sp.top), 'window glass', '#9cc7e0', 0.35);
        } else panel(sp.s0, sp.s1, sp.top, H);
        for (const o of sp.doors) {
          const hinge = toWorld(hg, id, o.hinge!), open = vecToWorld(hg, id, o.swingsIn ? o.edge.nIn : o.nOut), closed = vecToWorld(hg, id, o.op.hinge === 'start' ? o.edge.dir : mul(o.edge.dir, -1));
          const k = 80 * Math.PI / 180, dir = add(mul(closed, Math.cos(k)), mul(open, Math.sin(k))), nn = v(-dir.y, dir.x);
          parts.push({ group: g, name: 'door', color: '#8a6240', poly: rectAlong(hinge, dir, 0, o.width, nn, -0.875, 0.875), y0: 0, y1: Math.min(H, o.height) - 0.5 });
        }
        cur = sp.s1;
      }
      panel(cur, e.len, 0, H);
    }
  });
  if (hg.rooms.length) parts.push(...fillPockets(hg, parts, opts.cutaway));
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
