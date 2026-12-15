// Derives all geometry from home.json. Nothing here is stored; every view calls this.
import type { Home, Room, Opening, Item, Placement, Obstacle, Part } from './schema';
import { val, meta } from './schema';
import { V, v, add, sub, mul, left, len, norm, D2R, polyArea, Tf, ID, tfPoint, tfVec, sectorPoly, bbox, mid, rotV } from './geom';

export const DEFAULT_WALL = 4.5;
export const DEFAULT_DOOR_H = 80;
export const DEFAULT_CEILING = 96;

export interface EdgeG { id: string; i: number; a: V; b: V; dir: V; len: number; nIn: V; conf: number }
export interface RoomG {
  room: Room; poly: V[]; edges: EdgeG[]; area: number;
  closure: { dx: number; dy: number; err: number }; turnSum: number; turnsOk: boolean;
  thickness: number; thicknessIsDefault: boolean; ceiling: number; ceilingIsDefault: boolean;
}
export function buildRoom(home: Home, room: Room): RoomG {
  let p = v(0, 0), h = 0, total = 0;
  const raw: V[] = [p], cum: number[] = [0], turnSum = room.edges.reduce((s, e) => s + e.turn, 0);
  for (const e of room.edges) {
    const L = val(e.length)!;
    p = add(p, v(L * Math.cos(h * D2R), L * Math.sin(h * D2R)));
    h += e.turn; total += L; raw.push(p); cum.push(total);
  }
  const end = raw[raw.length - 1];
  const err = len(end);
  // Compass-rule adjustment so a slightly open sketch still draws closed; the error is reported separately.
  const poly = raw.slice(0, -1).map((q, i) => sub(q, mul(end, total ? cum[i] / total : 0)));
  const edges: EdgeG[] = room.edges.map((e, i) => {
    const a = poly[i], b = poly[(i + 1) % poly.length], d = sub(b, a);
    return { id: e.id, i, a, b, dir: norm(d), len: len(d), nIn: left(norm(d)), conf: meta(e.length).conf };
  });
  const wt = val(room.wallThickness) ?? val(home.wallThickness);
  const ce = val(room.ceiling) ?? val(home.ceiling);
  return {
    room, poly, edges, area: polyArea(poly), closure: { dx: end.x, dy: end.y, err }, turnSum,
    turnsOk: Math.abs(turnSum - 360) < 1e-6, thickness: wt ?? DEFAULT_WALL, thicknessIsDefault: wt === undefined,
    ceiling: ce ?? DEFAULT_CEILING, ceilingIsDefault: ce === undefined,
  };
}

export interface OpeningG {
  room: string; op: Opening; edge: EdgeG; a: V; b: V; center: V; width: number; offset: number;
  hinge?: V; swingPoly?: V[]; swingsIn?: boolean; nOut: V; height: number; sill: number;
}
export function buildOpening(rg: RoomG, op: Opening): OpeningG | undefined {
  const edge = rg.edges.find(e => e.id === op.edge);
  if (!edge) return undefined;
  const off = val(op.offset)!, w = val(op.width)!;
  const a = add(edge.a, mul(edge.dir, off)), b = add(edge.a, mul(edge.dir, off + w));
  const g: OpeningG = {
    room: rg.room.id, op, edge, a, b, center: mid(a, b), width: w, offset: off, nOut: mul(edge.nIn, -1),
    height: val(op.height) ?? (op.kind === 'door' ? DEFAULT_DOOR_H : 48), sill: op.kind === 'window' ? val(op.sill) ?? 36 : 0,
  };
  if (op.kind === 'door' && op.hinge && op.swing) {
    g.hinge = op.hinge === 'start' ? a : b;
    const closed = op.hinge === 'start' ? edge.dir : mul(edge.dir, -1);
    g.swingsIn = op.swing === 'in';
    g.swingPoly = sectorPoly(g.hinge, closed, g.swingsIn ? edge.nIn : g.nOut, op.radius ?? w);
  }
  return g;
}

export function partsOf(item: Item, variant?: string): Part[] { return (variant && item.variants?.[variant]) || item.parts; }
/** Bottom and top of one part above the floor. Parts without their own height use the item's. */
export function partZ(item: Item, p: Part): { z0: number; z1: number } { const z0 = p.z0 ?? 0; return { z0, z1: z0 + (val(p.h) ?? item.height) }; }
/** Highest point of the item (what a door opening or ceiling has to clear). */
export function itemTop(item: Item, variant?: string) { return Math.max(...partsOf(item, variant).map(p => partZ(item, p).z1)); }
export function itemBBox(item: Item, variant?: string) {
  const ps = partsOf(item, variant);
  return { w: Math.max(...ps.map(p => p.x + p.w)), d: Math.max(...ps.map(p => p.y + p.d)) };
}
/** Footprint rectangles of a placed item in ROOM coordinates. flip mirrors the item left-right before rotating. */
export function footprint(item: Item, pl: Pick<Placement, 'x' | 'y' | 'rot' | 'flip' | 'variant'>): V[][] {
  const W = itemBBox(item, pl.variant).w;
  return partsOf(item, pl.variant).map(p => {
    const x0 = pl.flip ? W - p.x - p.w : p.x;
    return [v(x0, p.y), v(x0 + p.w, p.y), v(x0 + p.w, p.y + p.d), v(x0, p.y + p.d)]
      .map(q => { const r = rotV(q, pl.rot); return v(r.x + pl.x, r.y + pl.y); });
  });
}
export function obstaclePoly(o: Obstacle): V[] {
  const r = o.rect;
  return [v(0, 0), v(r.w, 0), v(r.w, r.d), v(0, r.d)].map(q => { const t = rotV(q, r.rot ?? 0); return v(t.x + r.x, t.y + r.y); });
}

export interface HomeG {
  home: Home; rooms: RoomG[]; byId: Map<string, RoomG>; tf: Map<string, Tf>; placed: boolean;
  openings: OpeningG[]; // room frame
}
export function buildHome(home: Home): HomeG {
  const rooms = home.rooms.map(r => buildRoom(home, r));
  const byId = new Map(rooms.map(r => [r.room.id, r]));
  const tf = new Map<string, Tf>();
  let x = 0, placed = true;
  for (const r of rooms) {
    const t = home.assembly.transforms[r.room.id];
    if (t) { tf.set(r.room.id, t); continue; }
    placed = false; // fallback: lay unplaced rooms out in a row so they are at least visible
    const b = bbox(r.poly);
    tf.set(r.room.id, { rot: 0, mirror: false, tx: x - b.x0, ty: -b.y0 });
    x += b.x1 - b.x0 + 36;
  }
  const openings = rooms.flatMap(r => r.room.openings.map(o => buildOpening(r, o)).filter((o): o is OpeningG => !!o));
  return { home, rooms, byId, tf, placed, openings };
}
export const toWorld = (hg: HomeG, roomId: string, p: V) => tfPoint(hg.tf.get(roomId) ?? ID, p);
export const polyToWorld = (hg: HomeG, roomId: string, p: V[]) => p.map(q => toWorld(hg, roomId, q));
export const vecToWorld = (hg: HomeG, roomId: string, p: V) => tfVec(hg.tf.get(roomId) ?? ID, p);
export function findOpening(hg: HomeG, room: string, id: string) { return hg.openings.find(o => o.room === room && o.op.id === id); }
export function itemOf(home: Home, pl: Placement) { return home.items.find(i => i.id === pl.item); }

/** Edge ids in a room whose length is unverified (photo or default). */
export function weakEdges(rg: RoomG, thresh = 0.8) { return rg.edges.filter(e => e.conf < thresh); }
export { meta, val };
