// Intake of the Watson St prototype data (home.json from the hand prototype) through the public verbs only,
// the way a user's agent would. Output: homes/watson/home.json plus a printed report.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { applyVerb, parseHome, validateHome, computeFit, buildHome, type Home } from '../src/core';

const src = JSON.parse(readFileSync(process.argv[2], 'utf8'));
let home: Home = parseHome({ schema: 1, name: src.name, units: 'in', rooms: [], items: [], placements: [], links: [], annotations: [], assembly: { transforms: {}, confirmed: false } });
const log: string[] = [];
const run = (verb: string, args: object) => { const r = applyVerb(home, verb, args as never); if (!r.ok) { log.push(`FAILED ${verb} ${JSON.stringify(args).slice(0, 120)}: ${r.message}`); return r; } home = r.home; return r; };

type P = [number, number];
const heading = (a: P, b: P) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
const norm = (d: number) => ((d + 540) % 360) - 180;
/** prototype frame is y-down; we are y-up. Flip y, make it counter-clockwise, return edges (with turn at the end of each) */
function toEdges(poly: P[]) {
  let q: P[] = poly.map(([x, y]) => [x, -y]);
  const area = q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + (p[0] * n[1] - n[0] * p[1]); }, 0);
  if (area < 0) q = q.slice().reverse();
  const n = q.length;
  const edges = q.map((p, i) => { const nx = q[(i + 1) % n], nn = q[(i + 2) % n]; return { a: p, b: nx, length: Math.hypot(nx[0] - p[0], nx[1] - p[1]), turn: Math.round(norm(heading(nx, nn) - heading(p, nx))) }; });
  const h0 = heading(q[0], q[1]);
  /** prototype (flipped) point -> room frame: the walk starts at q[0] heading along +x */
  const T = (p: P): P => { const a = (-h0 * Math.PI) / 180, dx = p[0] - q[0][0], dy = p[1] - q[0][1]; return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]; };
  return { q, edges, h0, T };
}
// lengths a person actually wrote down on the sketches (everything else was derived by the prototype)
const WRITTEN: Record<string, number[]> = {
  jill: [106, 35.5, 131, 166.5, 139.5, 54.5, 49.5, 9, 25],
  junie: [119, 118, 56.5, 21.5, 96.5, 27.5, 50, 23.5],
  living: [105, 111, 77.5, 48.5, 27.5, 12.5, 46.5],
  bath: [37, 58.5, 67.75, 30.75, 15.75, 26.5, 14],
};
const frames: Record<string, { h0: number; T: (p: P) => P }> = {};
const near = (x: number, arr: number[]) => arr.some(w => Math.abs(w - x) < 0.01);

for (const [id, r] of Object.entries<any>(src.rooms)) {
  if (!r.polygon) continue;
  const { q, edges, h0, T } = toEdges(r.polygon); frames[id] = { h0, T };
  const wr = WRITTEN[id] ?? [];
  run('add_room', { id, name: id[0].toUpperCase() + id.slice(1), edges: edges.map(e => near(e.length, wr) ? { length: e.length, turn: e.turn, src: 'sketch-label', conf: 0.9 } : { length: e.length, turn: e.turn, src: 'derived', conf: 0.5 }) });
  const room = home.rooms.find(x => x.id === id)!;
  const flip = ([x, y]: P): P => [x, -y];
  const onEdge = (p1: P, p2: P) => { // which edge (in walk order) holds both ends, and where along it
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i], dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], L = e.length;
      const t = (p: P) => ((p[0] - e.a[0]) * dx + (p[1] - e.a[1]) * dy) / L, d = (p: P) => Math.abs(((p[0] - e.a[0]) * dy - (p[1] - e.a[1]) * dx) / L);
      if (d(p1) < 0.6 && d(p2) < 0.6 && t(p1) > -0.6 && t(p2) > -0.6 && t(p1) < L + 0.6 && t(p2) < L + 0.6) return { edge: room.edges[i].id, t1: t(p1), t2: t(p2), L };
    }
    return null;
  };
  (r.openings ?? []).forEach((o: number[], k: number) => {
    const p1 = flip([o[0], o[1]]), p2 = flip([o[2], o[3]]), loc = onEdge(p1, p2);
    const door = (r.doors ?? []).find((d: any) => { const h = flip(d.hinge); return Math.hypot(h[0] - p1[0], h[1] - p1[1]) < 0.6 || Math.hypot(h[0] - p2[0], h[1] - p2[1]) < 0.6; });
    if (!loc) { log.push(`${id}: opening ${k} does not sit on one wall (${o.join(',')})`); return; }
    const off = Math.min(loc.t1, loc.t2), width = Math.abs(loc.t2 - loc.t1);
    const base: any = { room: id, id: door ? `d${k + 1}` : `o${k + 1}`, edge: loc.edge, kind: door ? 'door' : 'opening', offset: Math.round(off * 100) / 100, width: Math.round(width * 100) / 100 };
    if (door) { const h = flip(door.hinge), ht = ((h[0] - edges.find(e => room.edges[edges.indexOf(e)].id === loc.edge)!.a[0]) ); void ht; const hAtStart = Math.abs((loc.t1 < loc.t2 ? loc.t1 : loc.t2) - ((): number => { const e = edges.find((_, i) => room.edges[i].id === loc.edge)!; const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1]; return ((h[0] - e.a[0]) * dx + (h[1] - e.a[1]) * dy) / e.length; })()) < 0.6; base.hinge = hAtStart ? 'start' : 'end'; base.swing = 'in'; base.label = `door ${k + 1}`; }
    run('add_opening', base);
  });
  (r.windows ?? []).forEach((w: any, k: number) => {
    const wall = w.wall ?? w, p1 = flip([wall[0], wall[1]]), p2 = flip([wall[2], wall[3]]), loc = onEdge(p1, p2);
    if (!loc) return log.push(`${id}: window ${k} not on a wall`);
    const [ww, wh] = String(w.size).split('x').map(Number);
    run('add_opening', { room: id, id: `w${k + 1}`, edge: loc.edge, kind: 'window', offset: Math.min(loc.t1, loc.t2), width: Math.abs(loc.t2 - loc.t1), sill: w.sill, height: wh, label: 'window', ...(w.faces && { faces: ({ south: 'S', north: 'N', east: 'E', west: 'W' } as any)[w.faces] }) });
    void ww;
  });
  (r.heaters ?? []).forEach((h: number[], k: number) => { const a = T([h[0], -h[1]]), b = T([h[0] + h[2], -(h[1] + h[3])]); run('add_obstacle', { room: id, id: `heat${k + 1}`, kind: 'heater', label: 'baseboard heater', hard: true, rect: { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), d: Math.abs(a[1] - b[1]) } }); });
  void q;
}
// ---- furniture from the prototype ----
const items = [
  { id: 'ldesk', name: 'L desk (reversible)', parts: [{ x: 0, y: 0, w: 50.5, d: 19 }, { x: 31.5, y: 19, w: 19, d: 23.5 }], height: 29, source: { src: 'listing', conf: 0.95, note: 'Amazon listing: 50.5 x 42.5, 29 high' } },
  { id: 'loft', name: 'Loft bed + slide', parts: [{ x: 0, y: 0, w: 76.7, d: 57.2 }], height: 60, source: { src: 'listing', conf: 0.5, note: 'listing: 76.7 long; total footprint with slide run-out unconfirmed' } },
  { id: 'toyshelf', name: 'Toy storage shelf', parts: [{ x: 0, y: 0, w: 57, d: 12.5 }], height: 31, source: { src: 'listing', conf: 0.9 } },
  { id: 'playkit', name: 'Play kitchen', parts: [{ x: 0, y: 0, w: 49.4, d: 11.73 }], height: 43.5, source: { src: 'listing', conf: 0.95 } },
];
run('add_items', { items });
// seeded placements from the prototype: its (x, y) is the top-left of the box, y down; turned variants are baked into the footprint
run('add_items', { items: [
  { id: 'ldesk_r', name: 'L desk (turned)', parts: [{ x: 23.5, y: 0, w: 19, d: 50.5 }, { x: 0, y: 0, w: 23.5, d: 19 }], height: 29, source: { src: 'listing', conf: 0.95 } },
  { id: 'toyshelf_r', name: 'Toy shelf (turned)', parts: [{ x: 0, y: 0, w: 12.5, d: 57 }], height: 31, source: { src: 'listing', conf: 0.9 } } ] });
const put = (id: string, item: string, room: string, x: number, yDown: number, boxH: number) => { const f = frames[room], o = f.T([x, -(yDown + boxH)]); run('place_item', { id, item, room, x: o[0], y: o[1], rot: ((Math.round(-f.h0) % 360) + 360) % 360 }); };
put('p_desk', 'ldesk_r', 'jill', 63.5, 116, 50.5); put('p_loft', 'loft', 'junie', 42.3, 0, 57.2); put('p_shelf', 'toyshelf_r', 'junie', 8, 4, 57);
mkdirSync('homes/watson', { recursive: true });
writeFileSync('homes/watson/home.json', JSON.stringify(home, null, 2));
const hg = buildHome(home), vr = validateHome(home, hg);
console.log(JSON.stringify({ failures: log, rooms: vr.rooms.map(r => ({ id: r.id, status: r.status, closureErr: +(r as any).closureErr?.toFixed?.(3), weak: r.weakEdges })), issues: vr.issues.map(i => `${i.severity}: ${i.message}`), questions: vr.questions.slice(0, 12).map(q => `[${q.impact}] ${q.ask}`) }, null, 1));
void computeFit;
