import type { Home } from './schema';
import { buildHome, HomeG, toWorld, footprint, obstaclePoly, itemBBox, itemOf, itemTop, partsOf, partZ, polyToWorld, weakEdges, RoomG, OpeningG } from './build';
import { V, v, satDepth, polyInside, polysOverlap, polyDist, polyClosest, segClosest, len, pointInPoly, segDist, bbox, sub, dot, mul, add } from './geom';

export interface FitIssue { severity: 'bad' | 'warn' | 'info'; code: string; message: string; subjects: string[]; margin?: number; uncertain?: boolean;
  /** Where the gap is measured: its two ends in world plan coordinates (inches), for drawing a dimension line. */
  span?: [V, V] }
export type Status = 'ok' | 'warn' | 'bad';
export interface Passage { placement: string; item: string; dims: [number, number, number]; route: string[]; tightest?: { door: string; clear: number; margin: number }; fits: boolean; fitsIfDoorsRemoved?: boolean }
export interface FitReport {
  placements: Record<string, { status: Status; issues: FitIssue[] }>;
  issues: FitIssue[]; passage: Passage[];
  walkways: { room: string; from: string; to: string; width: number; /** across the narrowest point, world coords */ span?: [V, V] }[];
}
const RED = new Set(['out-of-room', 'overlap', 'obstacle-hard', 'above-ceiling']);
const NEAR_WINDOW = 6; // a part this close to a window wall counts as standing in front of it
let MIN_WALK = 24, MIN_ACCESS = 18;
const TIGHT_DOOR = 1.0, LEAF = 1.75;
/** 'standard' follows common residential rules of thumb; 'accessible' follows wheelchair guidance (36 in routes, 32 in clear doors). */
export type FitStandard = 'standard' | 'accessible';
const EPS = 0.05;

export function computeFit(home: Home, hg: HomeG = buildHome(home), opts: { quick?: boolean; standard?: FitStandard } = {}): FitReport {
  const acc = opts.standard === 'accessible'; MIN_WALK = acc ? 36 : 24; MIN_ACCESS = acc ? 30 : 18;
  const rep: FitReport = { placements: {}, issues: [], passage: [], walkways: [] };
  const push = (pid: string | null, i: FitIssue, roomId?: string) => {
    const rg = roomId ? hg.byId.get(roomId) : undefined;
    if (rg && weakEdges(rg).length && i.severity !== 'info') { i.uncertain = true; i.message += ` (room has unverified edges: ${weakEdges(rg).map(e => e.id).join(', ')})`; }
    rep.issues.push(i);
    if (pid) rep.placements[pid].issues.push(i);
  };
  type P = { id: string; room: string; name: string; parts: V[][]; world: V[][]; z: { z0: number; z1: number; name?: string }[] };
  const ps: P[] = [];
  for (const pl of home.placements) {
    rep.placements[pl.id] = { status: 'ok', issues: [] };
    const item = itemOf(home, pl);
    if (!item || !hg.byId.has(pl.room)) continue;
    const parts = footprint(item, pl);
    ps.push({ id: pl.id, room: pl.room, name: item.name, parts, world: parts.map(q => polyToWorld(hg, pl.room, q)), z: partsOf(item, pl.variant).map(q => ({ ...partZ(item, q), name: q.name })) });
  }

  for (const p of ps) {
    const rg = hg.byId.get(p.room)!;
    if (!p.parts.every(q => polyInside(q, rg.poly))) push(p.id, { severity: 'bad', code: 'out-of-room', message: `${p.name} leaves ${rg.room.name} (hangs outside the walls or into a notch).`, subjects: [p.id, p.room] }, p.room);
    for (const o of rg.room.obstacles) {
      const op = obstaclePoly(o);
      if (p.parts.some(q => satDepth(q, op) > EPS))
        push(p.id, { severity: o.hard ? 'bad' : 'warn', code: o.hard ? 'obstacle-hard' : 'obstacle-soft', message: `${p.name} ${o.hard ? 'hits' : 'covers'} the ${o.label ?? o.kind}.`, subjects: [p.id, o.id] }, p.room);
    }
    // heights: a tall part in front of a window, or anything taller than the ceiling
    const label = (k: number) => p.z[k].name ? `${p.name} ${p.z[k].name}` : p.name;
    p.parts.forEach((q, k) => {
      const { z1 } = p.z[k];
      if (z1 > rg.ceiling + EPS) push(p.id, { severity: 'bad', code: 'above-ceiling', message: `${label(k)} is ${z1} in tall; the ceiling is ${rg.ceiling} in${rg.ceilingIsDefault ? ' (assumed, not measured)' : ''}.`, subjects: [p.id, p.room], margin: rg.ceiling - z1 }, p.room);
      for (const w of hg.openings.filter(o => o.room === p.room && o.op.kind === 'window')) {
        if (z1 <= w.sill + 0.5 || polyDist(q, [w.a, w.b]) > NEAR_WINDOW) continue;
        push(p.id, { severity: 'warn', code: 'covers-window', message: `${label(k)} (${z1} in tall) rises ${(z1 - w.sill).toFixed(1)} in above the sill of ${/window/i.test(w.op.label ?? '') ? `the ${w.op.label}` : `window ${w.op.label ?? w.op.id}`} (sill ${w.sill} in${w.op.sill === undefined ? ', assumed' : ''}).`, subjects: [p.id, w.op.id], margin: w.sill - z1 }, p.room);
      }
    });
  }
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j];
    if (a.room !== b.room) continue;
    let depth = 0;
    for (const x of a.parts) for (const y of b.parts) depth = Math.max(depth, satDepth(x, y));
    if (depth > EPS) {
      push(a.id, { severity: 'bad', code: 'overlap', message: `${a.name} overlaps ${b.name} by ${depth.toFixed(1)} in.`, subjects: [a.id, b.id], margin: -depth }, a.room);
      rep.placements[b.id].issues.push(rep.issues[rep.issues.length - 1]);
    }
  }
  // door swings, tested in world space so a swing into the next room is checked against that room's furniture
  const seen = new Set<string>();
  for (const d of hg.openings) {
    if (!d.swingPoly) continue;
    const link = home.links.find(l => (l.a.room === d.room && l.a.opening === d.op.id) || (l.b.room === d.room && l.b.opening === d.op.id));
    const key = link?.id ?? `${d.room}:${d.op.id}`;
    const sw = polyToWorld(hg, d.room, d.swingPoly);
    for (const p of ps) {
      const k = `${key}:${p.id}`;
      if (seen.has(k)) continue;
      if (p.world.some(q => satDepth(sw, q) > EPS)) {
        seen.add(k);
        push(p.id, { severity: 'warn', code: 'swing-blocked', message: `${p.name} blocks the swing of the door ${d.op.label ?? d.op.id}.`, subjects: [p.id, d.op.id] }, p.room);
      }
    }
  }
  // gaps
  for (const p of ps) {
    const rg = hg.byId.get(p.room)!;
    for (const q of ps) if (q.room === p.room && q.id > p.id) {
      let g = Infinity, at: [V, V] | undefined;
      for (const x of p.parts) for (const y of q.parts) { const c = polyClosest(x, y); if (c.d < g && satDepth(x, y) <= 0) { g = c.d; at = [toWorld(hg, p.room, c.p), toWorld(hg, p.room, c.q)]; } }
      if (g > 3 && g < MIN_WALK) push(p.id, { severity: 'info', code: 'narrow-gap', message: `${g.toFixed(1)} in between ${p.name} and ${q.name}.`, subjects: [p.id, q.id], margin: g, span: at });
    }
    let w = Infinity;
    for (const x of p.parts) for (const c of x) for (let i = 0; i < rg.poly.length; i++) w = Math.min(w, segDist(c, rg.poly[i], rg.poly[(i + 1) % rg.poly.length]));
    // (wall gaps of 0 are normal, so only flag thin non-zero gaps)
    if (w > 3 && w < 10) push(p.id, { severity: 'info', code: 'wall-gap', message: `${p.name} sits ${w.toFixed(1)} in off a wall.`, subjects: [p.id], margin: w });
  }
  if (acc) for (const d of hg.openings) if (d.op.kind === 'door' && d.width - LEAF < 32)
    push(null, { severity: 'warn', code: 'door-narrow', message: `Door ${d.op.label ?? d.op.id} has about ${(d.width - LEAF).toFixed(1)} in clear width; wheelchair routes need 32 in.`, subjects: [d.op.id], margin: d.width - LEAF - 32 }, d.room);
  if (!opts.quick) {
    for (const rg of hg.rooms) walkways(home, hg, rg, ps.filter(p => p.room === rg.room.id), rep, push);
    passage(home, hg, rep, push);
  }

  for (const [id, r] of Object.entries(rep.placements)) {
    r.status = r.issues.some(i => RED.has(i.code)) ? 'bad' : r.issues.some(i => i.severity !== 'info') ? 'warn' : 'ok';
    void id;
  }
  return rep;
}

function ptPolyDist(p: V, poly: V[]): number {
  if (pointInPoly(p, poly) === 'in') return 0;
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) m = Math.min(m, segDist(p, poly[i], poly[(i + 1) % poly.length]));
  return m;
}

// ---------- walkway width: widest-path through a clearance grid ----------
function walkways(home: Home, hg: HomeG, rg: RoomG, ps: { id: string; name: string; parts: V[][] }[], rep: FitReport, push: (pid: string | null, i: FitIssue, r?: string) => void) {
  const doors = hg.openings.filter(o => o.room === rg.room.id && o.op.kind !== 'window');
  if (!doors.length) return;
  const C = 2, bb = bbox(rg.poly), nx = Math.ceil((bb.x1 - bb.x0) / C), ny = Math.ceil((bb.y1 - bb.y0) / C);
  const solid: V[][] = [...ps.flatMap(p => p.parts), ...rg.room.obstacles.filter(o => o.hard).map(obstaclePoly)];
  const blocked = new Uint8Array(nx * ny), c = (i: number, j: number) => v(bb.x0 + (i + 0.5) * C, bb.y0 + (j + 0.5) * C);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = c(i, j);
    let b = pointInPoly(p, rg.poly) !== 'in';
    if (!b) for (const s of solid) if (pointInPoly(p, s) === 'in') { b = true; break; }
    blocked[j * nx + i] = b ? 1 : 0;
  }
  const dist = new Float32Array(nx * ny).fill(1e9);
  for (let k = 0; k < nx * ny; k++) if (blocked[k]) dist[k] = 0;
  const nb = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414]];
  const sweep = (fwd: boolean) => {
    for (let jj = 0; jj < ny; jj++) for (let ii = 0; ii < nx; ii++) {
      const i = fwd ? ii : nx - 1 - ii, j = fwd ? jj : ny - 1 - jj, k = j * nx + i;
      for (const [di, dj, w] of nb) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const d = dist[b * nx + a] + w; if (d < dist[k]) dist[k] = d; }
    }
  };
  sweep(true); sweep(false);
  const width = (k: number) => 2 * (dist[k] * C - C / 2);
  const seedsOf = (d: OpeningG) => {
    const out: number[] = [], t = d.edge.dir, n = d.edge.nIn;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; if (blocked[k]) continue;
      const r = sub(c(i, j), d.center), u = dot(r, t), w = dot(r, n);
      if (Math.abs(u) <= d.width / 2 + 1 && w >= 0 && w <= 30) out.push(k);
    }
    return out;
  };
  const widest = (seeds: number[]) => {
    const best = new Float32Array(nx * ny).fill(-1);
    const heap: number[] = [];
    const less = (a: number, b: number) => best[heap[a]] > best[heap[b]];
    const up = (i: number) => { while (i > 0) { const p = (i - 1) >> 1; if (!less(i, p)) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } };
    const down = (i: number) => { for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < heap.length && less(l, m)) m = l; if (r < heap.length && less(r, m)) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } };
    for (const s of seeds) { best[s] = 1e6; heap.push(s); up(heap.length - 1); }
    const isSeed = new Set(seeds);
    while (heap.length) {
      const k = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; down(0); }
      const i = k % nx, j = (k / nx) | 0;
      for (const [di, dj] of nb) {
        const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const m = b * nx + a; if (blocked[m]) continue;
        const cand = Math.min(best[k], isSeed.has(m) ? 1e6 : width(m));
        if (cand > best[m]) { best[m] = cand; heap.push(m); up(heap.length - 1); }
      }
    }
    return best;
  };
  // the pinch point of a path of width w: walk back from the far door through cells at least w wide to the first cell
  // exactly w wide, then measure across it from the nearest solid point
  const edgesAll: [V, V][] = [...rg.poly.map((p, i) => [p, rg.poly[(i + 1) % rg.poly.length]] as [V, V]), ...solid.flatMap(s => s.map((p, i) => [p, s[(i + 1) % s.length]] as [V, V]))];
  const pinch = (best: Float32Array, ends: number[], w: number): [V, V] | undefined => {
    let k = -1, bd = Infinity;
    for (let m = 0; m < nx * ny; m++) if (!blocked[m] && best[m] >= w - 0.01 && Math.abs(width(m) - w) < 0.01) {
      const cm = c(m % nx, (m / nx) | 0), dd = Math.min(...ends.map(e => len(sub(c(e % nx, (e / nx) | 0), cm))));
      if (dd < bd) { bd = dd; k = m; }
    }
    if (k < 0) return undefined;
    const ctr = c(k % nx, (k / nx) | 0);
    let near = ctr, nd = Infinity;
    for (const [a, b] of edgesAll) { const q = segClosest(ctr, a, b), l = len(sub(q, ctr)); if (l < nd) { nd = l; near = q; } }
    if (nd < 1e-6) return undefined;
    const u = mul(sub(near, ctr), 1 / nd);
    // from the nearest solid point straight across, w long
    const a = add(ctr, mul(u, w / 2)), b2 = add(ctr, mul(u, -w / 2));
    return [toWorld(hg, rg.room.id, a), toWorld(hg, rg.room.id, b2)];
  };
  const seeds = doors.map(seedsOf);
  doors.forEach((d, a) => {
    if (!seeds[a].length) { push(null, { severity: 'warn', code: 'door-blocked', message: `${rg.room.name}: furniture fills the space in front of door ${d.op.label ?? d.op.id}.`, subjects: [rg.room.id, d.op.id] }, rg.room.id); return; }
    const best = widest(seeds[a]);
    for (let b = a + 1; b < doors.length; b++) {
      const w = seeds[b].length ? Math.max(...seeds[b].map(k => best[k])) : -1;
      const span = w > 0 ? pinch(best, seeds[b], w) : undefined;
      rep.walkways.push({ room: rg.room.id, from: d.op.id, to: doors[b].op.id, width: Math.max(0, Math.round(w * 10) / 10), span });
      if (w < MIN_WALK) push(null, { severity: 'warn', code: 'walkway-narrow', message: `${rg.room.name}: path from ${d.op.label ?? d.op.id} to ${doors[b].op.label ?? doors[b].op.id} is ${w < 0 ? 'blocked' : `only ${w.toFixed(0)} in wide`} (want ${MIN_WALK}+).`, subjects: [rg.room.id, d.op.id, doors[b].op.id], margin: w, span }, rg.room.id);
    }
    if (a === 0) for (const p of ps) { // can you walk up to each piece from the main door?
      let w = -1;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i; if (blocked[k] || best[k] < 0) continue;
        const pt = c(i, j);
        if (best[k] > w && p.parts.some(q => ptPolyDist(pt, q) <= 20)) w = best[k];
      }
      if (w >= 0 && w < MIN_ACCESS) push(p.id, { severity: 'warn', code: 'access-narrow', message: `Only ${w.toFixed(0)} in of room to get to ${p.name} from door ${d.op.label ?? d.op.id}.`, subjects: [p.id], margin: w }, rg.room.id);
    }
  });
}

// ---------- can it get in? conservative: two smallest dimensions against clear door width x height ----------
function passage(home: Home, hg: HomeG, rep: FitReport, push: (pid: string | null, i: FitIssue, r?: string) => void) {
  const adj = new Map<string, { to: string; width: number; label: string; h: number }[]>();
  for (const l of home.links) {
    const a = hg.openings.find(o => o.room === l.a.room && o.op.id === l.a.opening), b = hg.openings.find(o => o.room === l.b.room && o.op.id === l.b.opening);
    if (!a || !b) continue;
    if (hg.byId.get(a.room)?.room.kind === 'closet' || hg.byId.get(b.room)?.room.kind === 'closet') continue; // furniture is not carried into closets
    const e = { width: Math.min(a.width, b.width), h: Math.min(a.height, b.height) };
    (adj.get(a.room) ?? adj.set(a.room, []).get(a.room)!).push({ to: b.room, label: a.op.label ?? a.op.id, ...e });
    (adj.get(b.room) ?? adj.set(b.room, []).get(b.room)!).push({ to: a.room, label: b.op.label ?? b.op.id, ...e });
  }
  const entry = home.entry && hg.openings.find(o => o.room === home.entry!.room && o.op.id === home.entry!.opening);
  for (const pl of home.placements) {
    const item = itemOf(home, pl); if (!item) continue;
    const bb = itemBBox(item, pl.variant), dims = [bb.w, bb.d, itemTop(item, pl.variant)].sort((x, y) => x - y) as [number, number, number];
    // doors on the way in: entry door + each link door on the shortest room path
    const doors: { label: string; width: number; h: number }[] = [];
    if (entry) {
      doors.push({ label: entry.op.label ?? entry.op.id, width: entry.width, h: entry.height });
      const prev = new Map<string, { from: string; e: { label: string; width: number; h: number } }>(); const q = [entry.room]; const seen = new Set(q);
      while (q.length) { const r = q.shift()!; for (const e of adj.get(r) ?? []) if (!seen.has(e.to)) { seen.add(e.to); prev.set(e.to, { from: r, e }); q.push(e.to); } }
      let r = pl.room; const path: typeof doors = [];
      if (r !== entry.room) { if (!prev.has(r)) continue; while (r !== entry.room) { const p = prev.get(r)!; path.unshift(p.e); r = p.from; } }
      doors.push(...path);
    } else {
      for (const e of adj.get(pl.room) ?? []) doors.push(e);
      if (!doors.length) continue;
    }
    let tight: Passage['tightest']; let fits = true, fitsOff = true;
    for (const d of doors) {
      const W = d.width - LEAF, [a, b] = dims;
      const m = Math.max(Math.min(W - a, d.h - b), Math.min(W - b, d.h - a));
      if (!tight || m < tight.margin) tight = { door: d.label, clear: Math.round(W * 10) / 10, margin: Math.round(m * 10) / 10 };
      if (m < 0) fits = false;
      const [a2, b2] = dims, mOff = Math.max(Math.min(d.width - a2, d.h - b2), Math.min(d.width - b2, d.h - a2)); // leaf taken off its hinges
      if (mOff < 0) fitsOff = false;
    }
    rep.passage.push({ placement: pl.id, item: item.id, dims, route: doors.map(d => d.label), tightest: tight, fits, fitsIfDoorsRemoved: fitsOff });
    if (tight && (!fits || tight.margin < TIGHT_DOOR))
      push(pl.id, { severity: 'warn', code: 'door-passage', margin: tight.margin,
        message: `${item.name} (${dims.join('×')} in) ${fits ? 'barely fits' : "likely won't fit"} through ${tight.door}: ${tight.clear} in clear vs its two smallest sides ${dims[0]} & ${dims[1]}. Ignores tilting and corner turns.${!fits && fitsOff ? ' It WOULD fit with the door leaf taken off its hinges.' : ''}`, subjects: [pl.id, item.id] }, pl.room);
  }
}
