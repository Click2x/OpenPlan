// Named camera presets, resolved by pure geometry, so an agent never has to invent camera coordinates.
// World plan coordinates in inches (x east, y north), z = height above the floor.
import type { Home } from './schema';
import { buildHome, HomeG, polyToWorld, toWorld, vecToWorld, footprint, itemOf } from './build';
import { V, v, add, sub, mul, len, dot, bbox, centroid, pointInPoly, segDist } from './geom';

export interface P3 { x: number; y: number; z: number }
export interface ResolvedCamera {
  preset: string;
  projection: 'perspective' | 'orthographic';
  pos: P3; target: P3;
  fov: number; // vertical degrees (perspective)
  half?: { w: number; h: number }; // orthographic half extents in inches; the renderer widens one to match the image
  up?: P3; // default +z; straight-down views use north
  cutaway: number; ceilings: boolean; // wall height cut (0 = full) and whether ceilings are drawn
  room?: string; target_placement?: string;
  clip?: { x0: number; x1: number; y0: number; y1: number }; // draw only what is inside this plan box (room views)
  visible: string[]; // placement ids roughly inside the view
  note: string;
}
export interface ViewArgs { preset?: string; room?: string; target?: string; eye?: number; fov?: number; x?: number; y?: number; yaw?: number; pitch?: number }

export const VIEW_PRESETS = ['orbit', 'top', 'eye', 'doorway:<room>[/<opening>]', 'corner:<room>', 'top:<room>', 'iso:<room>', 'elevation:<room>/<edge>'] as const;
const EYE = 62;

/** A point well inside a polygon: its centroid if inside, else the grid point farthest from the edges. */
export function interiorPoint(poly: V[]): V {
  const c = centroid(poly); if (pointInPoly(c, poly) === 'in') return c;
  const b = bbox(poly); let best = c, score = -1;
  const ed = (p: V) => Math.min(...poly.map((a, i) => { const q = poly[(i + 1) % poly.length], ab = sub(q, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))); return len(sub(p, add(a, mul(ab, t)))); }));
  for (let x = b.x0; x <= b.x1; x += 3) for (let y = b.y0; y <= b.y1; y += 3) { const p = v(x, y); if (pointInPoly(p, poly) !== 'in') continue; const s = ed(p); if (s > score) { score = s; best = p; } }
  return best;
}
const roomWorld = (hg: HomeG, id: string) => { const rg = hg.byId.get(id); if (!rg) throw new Error(`no room ${id}. Rooms: ${hg.rooms.map(r => r.room.id).join(', ')}`); return { rg, poly: polyToWorld(hg, id, rg.poly) }; };
const placementCenter = (home: Home, hg: HomeG, id: string): { c: V; top: number; room: string } => {
  const pl = home.placements.find(p => p.id === id); if (!pl) throw new Error(`no placement ${id} in the active layout`);
  const it = itemOf(home, pl); if (!it) throw new Error(`placement ${id} has no item`);
  const pts = footprint(it, pl).flatMap(q => polyToWorld(hg, pl.room, q)), b = bbox(pts);
  return { c: v((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), top: it.height, room: pl.room };
};

/** Placements whose middle falls inside a perspective view's horizontal field (aspect 16:10) or an ortho box. */
function visibleFrom(home: Home, hg: HomeG, cam: Omit<ResolvedCamera, 'visible'>): string[] {
  const out: string[] = [];
  for (const pl of home.placements) {
    let c: V; try { c = placementCenter(home, hg, pl.id).c; } catch { continue; }
    if (cam.room && pl.room !== cam.room) continue; // walls hide the other rooms
    if (cam.projection === 'orthographic') { out.push(pl.id); continue; }
    const f = v(cam.target.x - cam.pos.x, cam.target.y - cam.pos.y), d = sub(c, v(cam.pos.x, cam.pos.y));
    if (len(d) < 1 || len(f) < 1e-6) { out.push(pl.id); continue; }
    const hfov = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * 1.6);
    if (Math.acos(Math.max(-1, Math.min(1, dot(f, d) / (len(f) * len(d))))) <= hfov) out.push(pl.id);
  }
  return out;
}

export function resolveView(home: Home, a: ViewArgs, hg: HomeG = buildHome(home)): ResolvedCamera {
  const preset = a.preset ?? 'orbit';
  const [kind, rest = ''] = preset.split(':') as [string, string?];
  const [roomArg, sub2] = rest.split('/');
  const room = roomArg || a.room;
  const done = (c: Omit<ResolvedCamera, 'visible' | 'preset'>): ResolvedCamera => { const cam = { preset, ...c }; return { ...cam, visible: visibleFrom(home, hg, cam) }; };
  const all = () => bbox(hg.rooms.flatMap(r => polyToWorld(hg, r.room.id, r.poly)));
  const tgt = a.target ? placementCenter(home, hg, a.target) : undefined;

  if (kind === 'orbit' && !room) {
    const b = all(), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, span = Math.max(b.x1 - b.x0, b.y1 - b.y0);
    return done({ projection: 'perspective', pos: { x: cx + span * 0.2, y: cy - span * 0.55, z: span * 1.15 }, target: { x: cx, y: cy, z: 0 }, fov: a.fov ?? 60, cutaway: 54, ceilings: false, note: 'whole home from above the south side, walls cut at 54 in' });
  }
  if (kind === 'top' && !room) {
    const b = all(), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    return done({ projection: 'orthographic', pos: { x: cx, y: cy, z: 400 }, target: { x: cx, y: cy, z: 0 }, up: { x: 0, y: 1, z: 0 }, half: { w: (b.x1 - b.x0) / 2 * 1.06, h: (b.y1 - b.y0) / 2 * 1.06 }, fov: 0, cutaway: 0, ceilings: false, note: 'whole home straight down, north up' });
  }
  if (kind === 'eye') {
    if (a.x === undefined || a.y === undefined || a.yaw === undefined) throw new Error('preset "eye" needs x, y and yaw (degrees, 0 = north, positive turns left)');
    const yaw = (a.yaw * Math.PI) / 180, pitch = ((a.pitch ?? 0) * Math.PI) / 180, z = a.eye ?? EYE;
    const f = v(-Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch));
    return done({ projection: 'perspective', pos: { x: a.x, y: a.y, z }, target: { x: a.x + f.x * 100, y: a.y + f.y * 100, z: z + Math.sin(pitch) * 100 }, fov: a.fov ?? 60, cutaway: 0, ceilings: true, note: `eye level at (${a.x}, ${a.y})` });
  }
  if (!room) throw new Error(`preset "${preset}" needs a room: ${kind}:<room>. Presets: ${VIEW_PRESETS.join(', ')}`);
  const { rg, poly } = roomWorld(hg, room);
  const mid = interiorPoint(poly), lookAt = tgt?.c ?? mid, lookZ = tgt ? Math.min(tgt.top / 2, 30) : 30;
  const b = bbox(poly), m = rg.thickness + 1, clip = { x0: b.x0 - m, x1: b.x1 + m, y0: b.y0 - m, y1: b.y1 + m };

  if (kind === 'doorway') {
    const doors = hg.openings.filter(o => o.room === room && o.op.kind !== 'window');
    if (!doors.length) throw new Error(`${rg.room.name} has no door or opening`);
    const closetLink = (o: typeof doors[number]) => home.links.some(l => [l.a, l.b].some(s => s.room === room && s.opening === o.op.id) && [l.a, l.b].some(s => hg.byId.get(s.room)?.room.kind === 'closet'));
    const d = sub2 ? doors.find(o => o.op.id === sub2) : (doors.find(o => !closetLink(o)) ?? doors[0]);
    if (!d) throw new Error(`${rg.room.name} has no opening ${sub2}. Openings: ${doors.map(o => o.op.id).join(', ')}`);
    const c = toWorld(hg, room, d.center), n = vecToWorld(hg, room, d.edge.nIn);
    let p = add(c, mul(n, 12));
    if (pointInPoly(p, poly) !== 'in') p = add(c, mul(n, 24));
    const z = a.eye ?? EYE;
    return done({ projection: 'perspective', pos: { x: p.x, y: p.y, z }, target: { x: lookAt.x, y: lookAt.y, z: lookZ }, fov: a.fov ?? 75, cutaway: 0, ceilings: true, room, ...(a.target && { target_placement: a.target }), note: `standing 12 in inside ${d.op.label ?? d.op.id} of ${rg.room.name} at ${z} in eye height` });
  }
  if (kind === 'corner') {
    // the convex corner farthest from what we look at, stepped into the room, clear of door swings and with a line of sight
    const swings = hg.openings.filter(o => o.swingPoly && hg.byId.has(o.room)).map(o => polyToWorld(hg, o.room, o.swingPoly!));
    let best: { p: V; d: number } | undefined;
    poly.forEach((q, i) => {
      const prev = poly[(i + poly.length - 1) % poly.length], next = poly[(i + 1) % poly.length];
      const bis = add(mul(sub(prev, q), 1 / (len(sub(prev, q)) || 1)), mul(sub(next, q), 1 / (len(sub(next, q)) || 1)));
      if (len(bis) < 1e-6) return;
      const p = add(q, mul(bis, 14 / len(bis)));
      if (pointInPoly(p, poly) !== 'in') return; // reflex corner
      if (swings.some(sp => pointInPoly(p, sp) !== 'out' || sp.some((a, k) => segDist(p, a, sp[(k + 1) % sp.length]) < 12))) return; // in or next to a door's swing
      for (let t = 0.05; t < 1; t += 0.05) if (pointInPoly(add(p, mul(sub(lookAt, p), t)), poly) === 'out') return; // no line of sight
      const d = len(sub(p, lookAt)); if (!best || d > best.d) best = { p, d };
    });
    if (!best) throw new Error(`no usable corner in ${rg.room.name}`);
    const z = a.eye ?? EYE;
    return done({ projection: 'perspective', pos: { x: best.p.x, y: best.p.y, z }, target: { x: lookAt.x, y: lookAt.y, z: lookZ }, fov: a.fov ?? 75, cutaway: 0, ceilings: true, room, ...(a.target && { target_placement: a.target }), note: `from the far corner of ${rg.room.name}` });
  }
  if (kind === 'top') {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    return done({ projection: 'orthographic', pos: { x: cx, y: cy, z: 400 }, target: { x: cx, y: cy, z: 0 }, up: { x: 0, y: 1, z: 0 }, half: { w: (b.x1 - b.x0) / 2 + 12, h: (b.y1 - b.y0) / 2 + 12 }, fov: 0, cutaway: 0, ceilings: false, room, clip, note: `${rg.room.name} straight down, north up` });
  }
  if (kind === 'iso') {
    const span = Math.max(b.x1 - b.x0, b.y1 - b.y0), dir = v(0.55, -0.8);
    return done({ projection: 'perspective', pos: { x: mid.x + dir.x * span * 1.1, y: mid.y + dir.y * span * 1.1, z: span * 1.25 }, target: { x: mid.x, y: mid.y, z: 0 }, fov: a.fov ?? 50, cutaway: 54, ceilings: false, room, clip, note: `${rg.room.name} from above the south-east, walls cut at 54 in, neighbouring rooms cut away` });
  }
  if (kind === 'elevation') {
    const e = rg.edges.find(x => x.id === sub2); if (!e) throw new Error(`elevation needs a wall: elevation:${room}/<edge>. Edges: ${rg.edges.map(x => `${x.id} (${x.len} in)`).join(', ')}`);
    const A = toWorld(hg, room, e.a), B = toWorld(hg, room, e.b), m = mul(add(A, B), 0.5), n = vecToWorld(hg, room, e.nIn);
    // walk straight back from the wall until we would leave the room (a notch or closet can stop us early)
    let depth = 1; const far = Math.max(...poly.map(q => dot(sub(q, m), n)));
    while (depth < far && pointInPoly(add(m, mul(n, depth + 1)), poly) === 'in') depth++;
    const p = add(m, mul(n, Math.max(6, depth - rg.thickness - 2))), H = rg.ceiling; // stay clear of the far wall's own thickness
    return done({ projection: 'orthographic', pos: { x: p.x, y: p.y, z: H / 2 }, target: { x: m.x, y: m.y, z: H / 2 }, half: { w: e.len / 2 + 8, h: H / 2 + 6 }, fov: 0, cutaway: 0, ceilings: false, room, clip, note: `wall ${e.id} of ${rg.room.name} (${e.len} in) seen straight on from inside the room` });
  }
  throw new Error(`unknown preset "${preset}". Presets: ${VIEW_PRESETS.join(', ')}`);
}
