// A two-bedroom rental authored in WORLD coordinates (the truth), then converted into what a user would actually
// give us: each room sketched on its own, starting at a different wall, some of them mirrored.
// The solver has to recover the truth from the doors alone. Tests check that it does.
import { Home, parseHome } from './schema';
import { V, v, rotV, dirDeg, sub, round, len } from './geom';
import { applyVerb } from './verbs';

interface WOpening { id: string; edge: number; kind: 'door' | 'window'; offset: number; width: number; hinge?: 'start' | 'end'; swing?: 'in' | 'out'; sill?: number; height?: number; faces?: 'N' | 'E' | 'S' | 'W'; label?: string }
interface WRect { id: string; kind: 'heater' | 'outlet'; x: number; y: number; w: number; d: number; hard: boolean; label: string }
interface WRoom { id: string; name: string; verts: V[]; start: number; mirror: boolean; openings: WOpening[]; obstacles: WRect[]; weak?: number; statedArea?: number }
interface WPlace { id: string; item: string; room: string; x: number; y: number; rot?: number; flip?: boolean }

const P = (x: number, y: number) => v(x, y);
const T = 4.5;
const rooms: WRoom[] = [
  { id: 'living', name: 'Living room', start: 0, mirror: false, statedArea: 163,
    verts: [P(0, 0), P(180, 0), P(180, 96), P(120, 96), P(120, 150), P(0, 150)],
    openings: [
      { id: 'liv_hall', edge: 1, kind: 'door', offset: 30, width: 32, hinge: 'end', swing: 'out', label: 'to hall' },
      { id: 'liv_bed2', edge: 4, kind: 'door', offset: 68, width: 32, hinge: 'end', swing: 'out', label: 'to bedroom 2' },
      { id: 'liv_win_s', edge: 0, kind: 'window', offset: 60, width: 60, sill: 30, height: 54, faces: 'S', label: 'south window' },
      { id: 'liv_win_w', edge: 5, kind: 'window', offset: 50, width: 60, sill: 36, height: 54, faces: 'W', label: 'west window' },
    ],
    obstacles: [
      { id: 'liv_heater', kind: 'heater', x: 62, y: 0, w: 56, d: 6, hard: true, label: 'baseboard heater' },
      { id: 'liv_outlet', kind: 'outlet', x: 150, y: 0, w: 6, d: 2, hard: false, label: 'outlet' },
    ] },
  { id: 'hall', name: 'Hall', start: 3, mirror: true,
    verts: [P(184.5, 0), P(232.5, 0), P(232.5, 132), P(184.5, 132)],
    openings: [
      { id: 'hall_front', edge: 0, kind: 'door', offset: 11.5, width: 36, hinge: 'start', swing: 'in', label: 'front door' },
      { id: 'hall_liv', edge: 3, kind: 'door', offset: 70, width: 32, hinge: 'start', swing: 'in', label: 'to living' },
      { id: 'hall_bed1', edge: 2, kind: 'door', offset: 4.5, width: 32, hinge: 'start', swing: 'out', label: 'to bedroom 1' },
    ], obstacles: [] },
  { id: 'bed1', name: 'Bedroom 1', start: 2, mirror: false,
    verts: [P(184.5, 136.5), P(304.5, 136.5), P(304.5, 246.5), P(220.5, 246.5), P(220.5, 222.5), P(184.5, 222.5)],
    openings: [
      { id: 'b1_hall', edge: 0, kind: 'door', offset: 11.5, width: 32, hinge: 'end', swing: 'in', label: 'to hall' },
      { id: 'b1_win', edge: 1, kind: 'window', offset: 33.5, width: 40, sill: 36, height: 48, faces: 'E', label: 'east window' },
    ],
    obstacles: [{ id: 'b1_heater', kind: 'heater', x: 298.5, y: 166, w: 6, d: 48, hard: true, label: 'baseboard heater' }] },
  { id: 'bed2', name: 'Bedroom 2', start: 1, mirror: true, weak: 2,
    verts: [P(0, 154.5), P(110, 154.5), P(110, 250.5), P(0, 250.5)],
    openings: [
      { id: 'b2_living', edge: 0, kind: 'door', offset: 20, width: 32, hinge: 'start', swing: 'in', label: 'to living' },
      { id: 'b2_win', edge: 2, kind: 'window', offset: 10, width: 40, sill: 30, height: 54, faces: 'N', label: 'north window' },
    ],
    obstacles: [{ id: 'b2_heater', kind: 'heater', x: 62, y: 244.5, w: 36, d: 6, hard: true, label: 'baseboard heater' }] },
];
const items = [
  { id: 'queen', name: 'Queen bed', parts: [{ x: 0, y: 0, w: 60, d: 80 }], height: 24, source: { src: 'listing' as const, conf: 0.95 } },
  { id: 'dresser', name: 'Dresser', parts: [{ x: 0, y: 0, w: 36, d: 18 }], height: 32, source: { src: 'listing' as const, conf: 0.9 } },
  { id: 'ldesk', name: 'L desk', parts: [{ x: 0, y: 0, w: 60, d: 24 }, { x: 36, y: 24, w: 24, d: 36 }], height: 30, source: { src: 'listing' as const, conf: 0.9 } },
  { id: 'sofa', name: 'Sofa', parts: [{ x: 0, y: 0, w: 84, d: 36 }], height: 34, source: { src: 'listing' as const, conf: 0.9 } },
  { id: 'shelf', name: 'Bookshelf', parts: [{ x: 0, y: 0, w: 30, d: 12 }], height: 72, source: { src: 'listing' as const, conf: 0.9 } },
  { id: 'loft', name: 'Loft bed', parts: [{ x: 0, y: 0, w: 40, d: 76 }], height: 70,
    variants: { 'slide out': [{ x: 0, y: 0, w: 40, d: 76 }, { x: 40, y: 10, w: 22, d: 60 }] },
    source: { src: 'listing' as const, conf: 0.5, note: 'listing screenshot does not show the slide run-out' } },
];
const worldPlacements: WPlace[] = [
  { id: 'p_bed', item: 'queen', room: 'bed1', x: 232, y: 160 },
  { id: 'p_dresser1', item: 'dresser', room: 'bed1', x: 202.5, y: 178, rot: 90 },
  { id: 'p_sofa', item: 'sofa', room: 'living', x: 36, y: 8, rot: 90 },
  { id: 'p_shelf', item: 'shelf', room: 'living', x: 126, y: 84 },
  { id: 'p_desk', item: 'ldesk', room: 'bed2', x: 62, y: 250.5, rot: 180 },
  { id: 'p_loft', item: 'loft', room: 'bed2', x: 70, y: 168 },
  { id: 'p_dresser2', item: 'dresser', room: 'bed2', x: 24, y: 160 }, // deliberately in the door's swing
];

export interface Sample { home: Home; truth: Record<string, V[]> }
export function buildSample(): Sample {
  const truth: Record<string, V[]> = {};
  const homeRooms: any[] = [];
  const startFrame: Record<string, { o: V; h: number }> = {};
  for (const r of rooms) {
    const n = r.verts.length, vs = r.verts.map((_, i) => r.verts[(r.start + i) % n]);
    truth[r.id] = r.verts;
    const o = vs[0], h = dirDeg(sub(vs[1], vs[0]));
    startFrame[r.id] = { o, h };
    const toLocal = (p: V) => { const q = rotV(sub(p, o), -h); return v(round(q.x), round(q.y)); };
    const edgeId = (worldEdge: number) => `e${((worldEdge - r.start + n) % n) + 1}`;
    const edges = vs.map((a, i) => {
      const b = vs[(i + 1) % n], c = vs[(i + 2) % n];
      const d1 = sub(b, a), d2 = sub(c, b);
      const turn = Math.round(((dirDeg(d2) - dirDeg(d1) + 540) % 360) - 180);
      const L = round(len(d1));
      return { id: `e${i + 1}`, length: r.weak === i ? { v: L, src: 'photo', conf: 0.5 } : { v: L, src: 'sketch-label', conf: 0.9 }, turn };
    });
    homeRooms.push({
      id: r.id, name: r.name, statedArea: r.statedArea, edges,
      openings: r.openings.map(({ edge, ...o }) => ({ ...o, edge: edgeId(edge) })),
      obstacles: r.obstacles.map(o => { const c = toLocal(P(o.x, o.y)); return { id: o.id, kind: o.kind, hard: o.hard, label: o.label, rect: { x: c.x, y: c.y, w: o.w, d: o.d, rot: round(-h) } }; }),
    });
  }
  let home = parseHome({
    schema: 1, name: 'Two-bedroom rental (sample)', units: 'in', north: 90,
    entry: { room: 'hall', opening: 'hall_front' },
    rooms: homeRooms,
    links: [
      { id: 'l1', a: { room: 'living', opening: 'liv_hall' }, b: { room: 'hall', opening: 'hall_liv' } },
      { id: 'l2', a: { room: 'living', opening: 'liv_bed2' }, b: { room: 'bed2', opening: 'b2_living' } },
      { id: 'l3', a: { room: 'hall', opening: 'hall_bed1' }, b: { room: 'bed1', opening: 'b1_hall' } },
    ],
    assembly: { root: 'living', transforms: {}, confirmed: false },
    items,
    placements: worldPlacements.map(p => {
      const { o, h } = startFrame[p.room]; const q = rotV(sub(P(p.x, p.y), o), -h);
      return { id: p.id, item: p.item, room: p.room, x: round(q.x), y: round(q.y), rot: round((p.rot ?? 0) - h), flip: p.flip ?? false };
    }),
    annotations: [{ id: 'a1', kind: 'circle', x: 42, y: 169, rx: 30, ry: 22, targets: ['p_dresser2', 'b2_living'], text: 'Dresser blocks the door. Find it another wall?', status: 'open', author: 'user' }],
  });
  for (const r of rooms) if (r.mirror) home = applyVerb(home, 'flip_room', { room: r.id }).home; // the sketch came out mirrored
  return { home, truth };
}
