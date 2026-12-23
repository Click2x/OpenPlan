// The verdict. Geometry comes from the core engine; this file weighs each margin against the doubt in the numbers behind it.
//   margin beyond the doubt  -> yes / no
//   margin inside the doubt  -> "can't say yet", and the one number that would settle it
import { applyVerb, buildHome, computeFit, footprint, itemBBox, itemOf, obstaclePoly, partsOf, Home, v, sub, dot, type EdgeG, type HomeG, type V } from '../core';
import { doubt, type How, type Piece, type RoomFile, type Size } from './model';

export type Answer = 'yes' | 'no' | 'unsure' | 'tight' | 'catch';
export interface Check { id: 'wall' | 'depth' | 'door' | 'swing' | 'heads-up'; answer: Answer; margin?: number; doubt?: number; text: string; ask?: string; askDoubt?: number }
export interface Verdict { piece: string; answer: Answer; headline: string; checks: Check[]; guesses: string[]; home: Home; placement: string }
export interface Report { verdicts: Verdict[]; nextQuestion?: string; notChecked: string }

export const NOT_CHECKED = 'Not checked: turns in hallways, on stairs or in elevators.';
const SRC: Record<How, { src: string; conf: number }> = { measured: { src: 'measured', conf: 1 }, listing: { src: 'listing', conf: 0.8 }, told: { src: 'user', conf: 0.6 }, photo: { src: 'photo', conf: 0.5 }, guess: { src: 'default', conf: 0.3 } };
export const EDGE = { front: 'e1', right: 'e2', back: 'e3', left: 'e4' } as const;
/** For each wall, the neighbour whose left end (as you face it) is the shared corner. */
const NEAR_LEFT = { back: 'right', right: 'front', front: 'left', left: 'back' } as const;
const ROOM = 'room', WALK = 24, LOW = 20;
/** A sofa's profile is an L, so it can often be angled through a gap narrower than its smallest side. Beyond this it is a no. Rule of thumb. */
const ANGLE = 8, SOFT = ['sofa', 'armchair'];
interface What { label: string; size: Size; /** a product size: look it up, nobody can measure it yet */ listing?: boolean }
const n1 = (n: number) => String(Math.round(n * 10) / 10);
const the = (name: string) => (/^(the|her|his|my|our|your) /i.test(name) ? name : `the ${name.charAt(0).toLowerCase()}${name.slice(1)}`);
/** Only as exact as the numbers behind it. */
const about = (n: number, d: number) => (d > 1.5 ? `about ${Math.round(n)}` : n1(n));
const HOW_TEXT: Record<How, string> = { measured: 'measured', listing: 'listing', told: 'as you told me', photo: 'from a photo', guess: 'assumed' };

function must(h: Home, verb: string, args: Record<string, unknown>): Home {
  const r = applyVerb(h, verb, args); if (!r.ok) throw new Error(r.message); return r.home;
}
const wallSize = (r: RoomFile, w: keyof typeof EDGE) => (w === 'back' || w === 'front' ? r.backWall : r.sideWall);
const wallName = (r: RoomFile, w: keyof typeof EDGE) => (w === 'back' && r.backWallName ? the(r.backWallName) : `the ${w} wall`);
interface Placed { wall: keyof typeof EDGE; fromLeft?: Size; fromRight?: Size; width: Size }
const leftOf = (r: RoomFile, o: Placed) => (o.fromLeft ? o.fromLeft.v : wallSize(r, o.wall).v - o.fromRight!.v - o.width.v);
/** Doubt in the free length left and right of something on a wall. Measured from that end, only that number counts. */
function ends(r: RoomFile, o: Placed, name: string) {
  const L = wallSize(r, o.wall), p = (o.fromLeft ?? o.fromRight)!, side = o.fromLeft ? 'left' : 'right', near = doubt(p), far = doubt(L) + near + doubt(o.width);
  const own: What[] = [{ label: `how far ${name} is from the ${side} end of its wall`, size: p }], all: What[] = [...own, { label: wallName(r, o.wall), size: L }, { label: `the width of ${name}`, size: o.width }];
  return { dLeft: o.fromLeft ? near : far, dRight: o.fromLeft ? far : near, left: o.fromLeft ? own : all, right: o.fromLeft ? all : own };
}
/** "From the left as you face the wall" -> distance from the engine's edge start (edges run right to left as you face them). */
const along = (r: RoomFile, w: keyof typeof EDGE, fromLeft: number, width: number) => Math.round((wallSize(r, w).v - fromLeft - width) * 100) / 100;

/** The room as an engine home: walls, openings, fixtures and what stays. */
export function roomHome(r: RoomFile): Home {
  let h: Home = Home.parse({ schema: 1, units: 'in', name: r.name, rooms: [], ...(r.ceiling && { ceiling: { v: r.ceiling.v, ...SRC[r.ceiling.how] } }) });
  const e = (s: Size) => ({ length: s.v, ...SRC[s.how] });
  h = must(h, 'add_room', { id: ROOM, name: r.name, edges: [e(r.backWall), e(r.sideWall), e(r.backWall), e(r.sideWall)] });
  const over = (what: string, w: keyof typeof EDGE, left: number, width: number) => { if (left < -0.5 || left + width > wallSize(r, w).v + 0.5) throw new Error(`${what} runs past the end of the ${w} wall (${n1(wallSize(r, w).v)} in): it would sit from ${n1(left)} to ${n1(left + width)} in. fromLeft and fromRight count from that end as you face the wall.`); };
  r.openings.forEach((o, i) => {
    const name = o.name ?? `${o.kind} ${i + 1}`; const left = leftOf(r, o); over(name, o.wall, left, o.width.v);
    h = must(h, 'add_opening', { room: ROOM, id: `o${i}`, label: name, edge: EDGE[o.wall], kind: o.kind, offset: along(r, o.wall, left, o.width.v), width: o.width.v,
      ...(o.sill && { sill: o.sill.v }), ...(o.swing && { swing: o.swing }), ...(o.hinge && { hinge: o.hinge === 'left' ? 'end' : 'start' }) });
  });
  const hg = buildHome(h), rg = hg.byId.get(ROOM)!;
  r.fixtures.forEach((f, i) => {
    over(f.name, f.wall, leftOf(r, f), f.width.v);
    const g = rg.edges.find(x => x.id === EDGE[f.wall])!, a = along(r, f.wall, leftOf(r, f), f.width.v);
    const p = (s: number, t: number) => v(g.a.x + g.dir.x * s + g.nIn.x * t, g.a.y + g.dir.y * s + g.nIn.y * t), q = [p(a, 0), p(a + f.width.v, f.depth.v)];
    const x = Math.min(q[0].x, q[1].x), y = Math.min(q[0].y, q[1].y);
    h = must(h, 'add_obstacle', { room: ROOM, id: `f${i}`, kind: 'other', label: f.name, rect: { x, y, w: Math.abs(q[0].x - q[1].x), d: Math.abs(q[0].y - q[1].y) } });
  });
  r.staying.forEach((s, i) => {
    over(s.name, s.wall, leftOf(r, s), s.width.v);
    h = must(h, 'add_item', { item: { id: `s${i}`, name: s.name, color: '#cfc7d8', height: s.height.v, parts: [{ x: 0, y: 0, w: s.width.v, d: s.depth.v }], source: SRC[s.width.how] } });
    h = must(h, 'place_item', { id: `s${i}`, item: `s${i}`, room: ROOM, wall: EDGE[s.wall], at: along(r, s.wall, leftOf(r, s), s.width.v), ...(s.offWall && { gap: s.offWall.v }) });
  });
  return h;
}

/** The widest free stretch of a wall, looking `deep` inches into the room, and the doubt in its length. */
function stretch(r: RoomFile, h: Home, hg: HomeG, w: keyof typeof EDGE, deep: number): { width: number; doubt: number; what: What[] } {
  const g = hg.byId.get(ROOM)!.edges.find(e => e.id === EDGE[w])!, L = wallSize(r, w), wall: What = { label: wallName(r, w), size: L };
  // engine distances run from the right end: a = a thing's right side, b = its left side
  type Block = { a: number; b: number } & ReturnType<typeof ends>;
  const blocks: Block[] = [];
  const add = (poly: V[], o: Placed & { depth: Size; offWall?: Size }, name: string) => {
    const f = frame(g, poly); if (f.t0 >= deep - 0.01 || f.t1 <= 0.01) return;
    if (o.wall === w) { blocks.push({ a: f.s0, b: f.s1, ...ends(r, o, name) }); return; }
    // on another wall, it reaches into this one's corner by its depth
    const d = doubt(L) + doubt(o.depth) + (o.offWall ? doubt(o.offWall) : 0), what = [wall, { label: `the depth of ${name}`, size: o.depth }];
    blocks.push({ a: f.s0, b: f.s1, dLeft: d, dRight: d, left: what, right: what });
  };
  r.openings.forEach((o, i) => { if (o.wall === w && o.kind !== 'window') { const a = along(r, w, leftOf(r, o), o.width.v); blocks.push({ a, b: a + o.width.v, ...ends(r, o, o.name ?? `${o.kind} ${i + 1}`) }); } });
  hg.byId.get(ROOM)!.room.obstacles.forEach((o, i) => add(obstaclePoly(o), r.fixtures[i], the(r.fixtures[i].name)));
  r.staying.forEach((s, i) => { const pl = h.placements.find(p => p.id === `s${i}`)!; for (const q of footprint(itemOf(h, pl)!, pl)) add(q, s, the(s.name)); });
  blocks.sort((x, y) => x.a - y.a);
  let best = { width: -1, doubt: 0, what: [] as What[] }, prev: Block | undefined;
  const take = (next?: Block) => {
    const from = prev ? prev.b : 0, width = (next ? next.a : L.v) - from; if (width <= best.width) return;
    best = !prev && !next ? { width, doubt: doubt(L), what: [wall] } : !prev ? { width, doubt: next!.dRight, what: next!.right } : !next ? { width, doubt: prev.dLeft, what: prev.left }
      : { width, doubt: Math.min(prev.dLeft + next.dLeft, prev.dRight + next.dRight), what: [...prev.left, ...next.right] };
  };
  for (const b of blocks) { take(b); if (!prev || b.b > prev.b) prev = b; }
  take();
  return best;
}
/** A shape in a wall's own frame: s along the wall, t into the room. */
function frame(g: EdgeG, poly: V[]) { const s = poly.map(p => dot(sub(p, g.a), g.dir)), t = poly.map(p => dot(sub(p, g.a), g.nIn)); return { s0: Math.min(...s), s1: Math.max(...s), t0: Math.min(...t), t1: Math.max(...t) }; }

const judge = (margin: number, d: number): 'yes' | 'no' | 'unsure' => (margin > d ? 'yes' : margin < -d ? 'no' : 'unsure');
/** Turn "inside the doubt" into a question about the shakiest number, or "too tight" when a tape cannot settle it. */
function settle(c: Check, what: What[]): Check {
  if (c.answer !== 'unsure') return c;
  const worst = [...what].sort((a, b) => doubt(b.size) - doubt(a.size))[0];
  if (!worst || worst.size.how === 'measured' || worst.size.how === 'listing') return { ...c, answer: 'tight', text: `${c.text} That is closer than a tape measure can settle.` };
  return { ...c, ask: `Can you ${worst.listing ? 'check the listing for' : 'measure'} ${worst.label}? I have ${n1(worst.size.v)} in, ${HOW_TEXT[worst.size.how]}.`, askDoubt: doubt(worst.size) };
}

function doorCheck(r: RoomFile, p: Piece): Check {
  if (p.arrives === 'flat-packed') return { id: 'door', answer: 'yes', text: 'It arrives flat-packed, so the doors are not a problem.' };
  if (!r.doorsOnTheWay.length) return { id: 'door', answer: 'unsure', text: 'I don’t know the doors it has to come through.', ask: 'How wide is the narrowest door on the way in? Open it and measure the clear gap.', askDoubt: 999 };
  // the two smallest sides go through the door; a listed diagonal depth stands in for the smallest one
  const sides = [p.width, p.depth, p.height].sort((a, b) => a.v - b.v), small = p.diagonalDepth && p.diagonalDepth.v < sides[0].v ? p.diagonalDepth : sides[0], next = sides[1];
  let worst: Check | undefined;
  for (const d of r.doorsOnTheWay) {
    const H = d.height ?? { v: 80, how: 'guess' as How }, hDoubt = d.height ? doubt(d.height) : 1; // interior and front doors are 80 in or taller
    const across = d.clear.v - small.v, up = H.v - next.v, turned = Math.min(d.clear.v - next.v, H.v - small.v);
    const margin = Math.max(Math.min(across, up), turned), byHeight = margin === up && up < across;
    const dd = byHeight ? hDoubt + doubt(next) : doubt(d.clear) + doubt(small);
    let a: Answer = judge(margin, dd);
    const gap = `${d.name}: ${n1(d.clear.v)} in clear, and its smallest side is ${n1(small.v)} in${small === p.diagonalDepth ? ' (diagonal depth)' : ''}`;
    let c: Check = { id: 'door', answer: a, margin, doubt: dd, text: a === 'yes' ? `Goes through ${d.name}${p.arrives === 'unknown' && !SOFT.includes(p.kind) ? ', even if it arrives built,' : ''} with ${about(margin, dd)} in to spare.` : a === 'no' ? `Won’t go through ${gap}.` : `Very close at ${gap}.` };
    const flat = Math.max(Math.min(d.clear.v - sides[0].v, H.v - next.v), turned);
    if (a === 'yes' && small === p.diagonalDepth && judge(flat, dd) !== 'yes') c = { ...c, answer: 'catch', text: `Goes through ${d.name} only if you angle it in: ${about(margin, dd)} in to spare, going by the listing’s diagonal depth. Straight on, it’s too big.` };
    else if (a !== 'yes' && SOFT.includes(p.kind) && !p.diagonalDepth && margin > -ANGLE) { a = 'unsure'; c = { ...c, answer: a, text: `Too wide to go straight through ${gap}. It may still go in at an angle.`, ask: `Does the listing for ${p.name} give a “diagonal depth”? That decides whether it can be angled through ${d.name}.`, askDoubt: 500 }; }
    else if (a !== 'yes' && p.arrives === 'unknown' && !SOFT.includes(p.kind)) c = { ...c, answer: 'unsure', text: `Built, it won’t clearly go through ${gap}. Flat-packed, it would.`, ask: `Does ${p.name} arrive flat-packed or already built?`, askDoubt: 500 };
    else c = settle(c, [{ label: `the clear gap of ${d.name} with the door open`, size: d.clear }, { label: `the ${small === p.diagonalDepth ? 'diagonal depth' : small === p.width ? 'width' : small === p.depth ? 'depth' : 'height'} of ${p.name}`, size: small, listing: true }]);
    if (!worst || RANK[c.answer] > RANK[worst.answer] || (c.answer === worst.answer && c.margin! < worst.margin!)) worst = c;
  }
  return worst!;
}
const RANK: Record<Answer, number> = { yes: 0, catch: 1, tight: 2, unsure: 3, no: 4 };

export function checkPiece(r: RoomFile, p: Piece): Verdict {
  const base = roomHome(r), id = 'new';
  const dims = [{ label: 'overall width', s: p.width }, { label: 'overall depth', s: p.depth }, { label: 'overall height', s: p.height }, ...Object.entries(p.details).map(([label, s]) => ({ label, s }))];
  let h = must(base, 'add_product', { id, name: p.name, dims: dims.map(d => ({ label: d.label, v: d.s.v, ...SRC[d.s.how] })), shape: { kind: p.kind === 'armchair' ? 'sofa' : ['wardrobe', 'cabinet', 'other'].includes(p.kind) ? 'box' : p.kind } });
  h.items = h.items.map(i => (i.id === id ? { ...i, color: '#e3b274', parts: i.parts.map(({ color: _c, name, ...q }) => (i.parts.length > 1 ? { ...q, name } : q)) } : i));
  const bb = itemBBox(itemOf(h, { item: id } as never)!), checks: Check[] = [];

  // 1. along the wall
  const st = stretch(r, h, buildHome(h), p.wall, bb.d), m = st.width - bb.w, wd = st.doubt + doubt(p.width);
  const whole = Math.abs(st.width - wallSize(r, p.wall).v) < 0.01, where = whole ? `${wallName(r, p.wall)} (${about(st.width, st.doubt)} in)` : `the widest free stretch of ${wallName(r, p.wall)} (${about(st.width, st.doubt)} in)`;
  const wa = judge(m, wd);
  checks.push(settle({ id: 'wall', answer: wa, margin: m, doubt: wd, text: m >= 0 ? `${wa === 'yes' ? 'Fits' : 'Might fit'} ${where} with ${about(m, wd)} in to spare.` : `${about(-m, wd)} in too long for ${where}.` }, [...st.what, { label: `the width of ${p.name}`, size: p.width, listing: true }]));
  const put = (at: string) => must(h, 'place_item', { id, item: id, room: ROOM, wall: EDGE[p.wall], at });
  h = put(m >= 0 ? 'free' : 'center');

  // 2. out into the room: what it faces
  const hg = buildHome(h), g = hg.byId.get(ROOM)!.edges.find(e => e.id === EDGE[p.wall])!, pl = h.placements.find(q => q.id === id)!;
  const me = frame(g, footprint(itemOf(h, pl)!, pl).flat()), cross = p.wall === 'back' || p.wall === 'front' ? r.sideWall : r.backWall;
  let facing = { t: cross.v, name: 'the opposite wall', d: doubt(cross), what: [{ label: `the ${p.wall === 'back' || p.wall === 'front' ? 'side' : 'back'} wall`, size: cross }] as What[] };
  r.staying.forEach((s, i) => {
    const q = h.placements.find(x => x.id === `s${i}`)!, f = frame(g, footprint(itemOf(h, q)!, q).flat());
    if (s.height.v < LOW || f.s1 <= me.s0 + 0.5 || f.s0 >= me.s1 - 0.5 || f.t0 < me.t1 - 0.5 || f.t0 >= facing.t) return;
    const nm = the(s.name), off = s.offWall ? doubt(s.offWall) : 0;
    if (s.wall === p.wall) facing = { t: f.t0, name: nm, d: off, what: s.offWall ? [{ label: `how far ${nm} is from ${wallName(r, p.wall)}`, size: s.offWall }] : [] };
    else if (wallSize(r, s.wall) === wallSize(r, p.wall)) facing = { t: f.t0, name: nm, d: doubt(cross) + doubt(s.depth) + off, what: [...facing.what.slice(0, 1), { label: `the depth of ${nm}`, size: s.depth }] };
    else { // beside: its near end is the one toward the new piece's wall
      const e = ends(r, s, nm), nearLeft = NEAR_LEFT[p.wall] === s.wall; facing = { t: f.t0, name: nm, d: nearLeft ? e.dLeft : e.dRight, what: nearLeft ? e.left : e.right };
    }
  });
  const front = facing.t - me.t1, fd = facing.d + doubt(p.depth);
  if (front < 0 || judge(front, fd) !== 'yes') checks.push(settle({ id: 'depth', answer: judge(front, fd), margin: front, doubt: fd, text: front < 0 ? `${about(-front, fd)} in too deep: it runs into ${facing.name}.` : `Only ${about(front, fd)} in left between its front and ${facing.name}.` }, facing.what));
  else if (front < WALK) checks.push({ id: 'depth', answer: 'catch', margin: front, doubt: fd, text: `Leaves only ${about(front, fd)} in between its front and ${facing.name}. ${WALK} in is a comfortable minimum to walk through.` });
  else checks.push({ id: 'depth', answer: 'yes', margin: front, doubt: fd, text: `Leaves ${about(front, fd)} in between its front and ${facing.name}.` });

  // 3. the way in
  checks.push(doorCheck(r, p));

  // 4. what else the engine sees; wall, depth and door-passage are judged above
  if (m >= 0 && front >= 0) {
    const key = (i: { code: string; subjects: string[] }) => i.code + i.subjects.join(), before = new Map(computeFit(base).issues.map(i => [key(i), i.margin])), seen = new Set<string>();
    for (const i of computeFit(h, hg).issues) {
      if (i.severity === 'info' || ['door-passage', 'out-of-room'].includes(i.code) || (before.has(key(i)) && (i.margin ?? 0) >= (before.get(key(i)) ?? 0) - 1)) continue; // already so before the new piece
      if (!i.subjects.includes(id) && !['walkway-narrow', 'door-blocked'].includes(i.code)) continue;
      const text = i.message.replace(/ \(room has unverified edges:[^)]*\)/, ''); if (seen.has(text)) continue; seen.add(text);
      const hard = i.code === 'above-ceiling' && !!r.ceiling && judge(i.margin ?? 0, doubt(r.ceiling) + doubt(p.height)) === 'no';
      checks.push({ id: 'heads-up', answer: hard ? 'no' : 'catch', margin: i.margin, text });
    }
  }
  if (m >= 0 && front >= 0 && r.openings.some(o => o.swing === 'in') && !checks.some(c => /blocks the swing/.test(c.text))) checks.push({ id: 'swing', answer: 'yes', text: 'Doors can still swing open.' });
  const answer = checks.reduce<Answer>((a, c) => (RANK[c.answer] > RANK[a] ? c.answer : a), 'yes');
  const lead = checks.find(c => c.answer === answer)!;
  const rests = (lead.doubt ?? 0) > 1.5 || (answer === 'yes' && checks.some(c => (c.doubt ?? 0) > 1.5));
  const headline = (answer === 'yes' ? 'It fits.' : answer === 'no' ? 'Don’t order it.' : answer === 'tight' ? 'Too tight to count on.' : answer === 'unsure' ? 'I can’t say yet.' : 'It fits, with a catch.') + (rests && answer !== 'unsure' ? ' Some sizes are estimates, but the answer holds even if they’re off by a bit.' : '');
  return { piece: p.name, answer, headline, checks, guesses: guesses(r, p, h), home: h, placement: id };
}

/** Every number that is not measured or listed, in plain words. */
function guesses(r: RoomFile, p: Piece, h: Home): string[] {
  const out: string[] = [], g = (label: string, s?: Size) => { if (s && s.how !== 'measured' && s.how !== 'listing') out.push(`${label}: ${n1(s.v)} in, ${HOW_TEXT[s.how]}`); };
  g(r.backWallName ?? 'Back wall', r.backWall); g('Side wall', r.sideWall); g('Ceiling', r.ceiling);
  for (const d of r.doorsOnTheWay) { g(`${d.name}, clear gap`, d.clear); g(`${d.name}, height`, d.height); }
  if (p.arrives !== 'flat-packed' && r.doorsOnTheWay.some(d => !d.height)) out.push('Door heights: 80 in, assumed');
  r.openings.forEach((o, i) => { const n = o.name ?? `${o.kind} ${i + 1}`; g(`${n}, from the left`, o.fromLeft); g(`${n}, from the right`, o.fromRight); g(`${n}, width`, o.width); g(`${n}, sill`, o.sill); if (o.kind === 'window' && !o.sill) out.push(`${n}, sill height: assumed`); });
  for (const x of [...r.fixtures, ...r.staying]) { g(`${x.name}, from the left`, x.fromLeft); g(`${x.name}, from the right`, x.fromRight); g(`${x.name}, width`, x.width); g(`${x.name}, depth`, x.depth); const y = x as Partial<RoomFile['staying'][number]>; g(`${x.name}, height`, y.height); g(`${x.name}, gap from the wall`, y.offWall); }
  g(`${p.name}, width`, p.width); g(`${p.name}, depth`, p.depth); g(`${p.name}, height`, p.height); g(`${p.name}, diagonal depth`, p.diagonalDepth);
  const it = h.items.find(i => i.id === 'new')!;
  // arms and seats only shape the drawing; a bed's or daybed's part heights can decide whether it covers a window
  if (!SOFT.includes(p.kind) && partsOf(it).some(q => q.source?.src === 'default')) out.push(`${p.name}, sizes of its parts: typical for a ${p.kind}`);
  return out;
}

export function check(r: RoomFile, pieces: Piece[]): Report {
  const verdicts = pieces.map(p => checkPiece(r, p));
  // one question at a time: the shakiest number that is holding up a piece not already ruled out
  const q = verdicts.filter(x => x.answer === 'unsure').flatMap(x => x.checks).filter(c => c.ask).sort((a, b) => b.askDoubt! - a.askDoubt!)[0];
  return { verdicts, nextQuestion: q?.ask, notChecked: NOT_CHECKED };
}
