import type { Home } from './schema';
import { val, meta } from './schema';
import { buildHome, HomeG, RoomG, weakEdges, itemOf, obstaclePoly } from './build';
import { polyInside, dot, v, D2R, rotV, len, polysOverlap } from './geom';
import { misreadHint } from './units';

export interface Issue { severity: 'bad' | 'warn' | 'info'; code: string; message: string; subjects: string[]; margin?: number }
export interface Question { id: string; ask: string; why: string; impact: number; subjects: string[] }
export interface RoomStatus {
  id: string; status: 'verified' | 'unverified' | 'blocked'; closureErr: number;
  weakEdges: string[]; suspects: { edge: string; fix: number }[];
}
export interface ValidationReport { ok: boolean; issues: Issue[]; rooms: RoomStatus[]; questions: Question[] }

export const CLOSURE_BLOCK = 1.0; // inches
export const CLOSURE_WARN = 0.25;

export function validateHome(home: Home, hg: HomeG = buildHome(home)): ValidationReport {
  const issues: Issue[] = [];
  const rooms: RoomStatus[] = [];
  const questions: Question[] = [];
  const placedIn = (rid: string) => home.placements.filter(p => p.room === rid).length;

  for (const rg of hg.rooms) {
    const r = rg.room, id = r.id;
    const st: RoomStatus = { id, status: 'verified', closureErr: rg.closure.err, weakEdges: weakEdges(rg).map(e => e.id), suspects: [] };
    if (!rg.turnsOk) {
      issues.push({ severity: 'bad', code: 'turns', message: `${r.name}: turns sum to ${rg.turnSum}°, expected 360° (left turn = +). Walk the outline counter-clockwise.`, subjects: [id] });
      st.status = 'blocked';
    }
    // fixtures that overlap each other mean a size or position is wrong (e.g. sink + tub + door leaf do not fit the wall)
    for (let i = 0; i < r.obstacles.length; i++) for (let j = i + 1; j < r.obstacles.length; j++) {
      const A = r.obstacles[i], B = r.obstacles[j];
      if (polysOverlap(obstaclePoly(A), obstaclePoly(B), 0.05)) issues.push({ severity: 'warn', code: 'obstacle-overlap', message: `${r.name}: ${A.label ?? A.id} and ${B.label ?? B.id} overlap. One of their sizes or positions is wrong, so fit results near them are not reliable.`, subjects: [id, A.id, B.id] });
    }
    // a fixed fixture inside a door's swing means the door cannot open fully
    for (const op of hg.openings.filter(o => o.room === id && o.swingPoly && o.swingsIn)) for (const ob of r.obstacles) {
      if (ob.kind === 'outlet') continue;
      if (polysOverlap(obstaclePoly(ob), op.swingPoly!, 0.5)) issues.push({ severity: 'warn', code: 'fixture-in-swing', message: `${r.name}: ${ob.label ?? ob.id} sits inside the swing of ${op.op.label ?? op.op.id}, so that door cannot open fully.`, subjects: [id, ob.id, op.op.id] });
    }
    const err = rg.closure.err;
    if (err > CLOSURE_WARN) {
      // Which edge could absorb this? Edges whose direction lines up with the residual; least trusted first.
      let h = 0; const cand: { edge: string; fix: number; score: number }[] = [];
      const res = v(rg.closure.dx, rg.closure.dy);
      r.edges.forEach((e, i) => {
        const d = rotV(v(1, 0), h);
        const cos = Math.abs(dot(d, res)) / (len(res) || 1);
        const fix = Math.round(-dot(d, res) * 100) / 100, cur = val(e.length)!;
        // a fix that looks like a classic misread (1<->7, 3<->8...) is much more believable than an arbitrary nudge
        if (cos > 0.9 && cur + fix > 0) cand.push({ edge: e.id, fix, score: cos * (1.2 - meta(e.length).conf) + (misreadHint(cur, cur + fix) ? 1 : 0) });
        h += e.turn;
      });
      cand.sort((a, b) => b.score - a.score);
      st.suspects = cand.slice(0, 3).map(({ edge, fix }) => ({ edge, fix }));
      const worst = st.suspects[0];
      const cur = worst && val(r.edges.find(e => e.id === worst.edge)!.length)!;
      const hint = worst ? misreadHint(cur, cur + worst.fix) : undefined;
      const alts = st.suspects.length > 1 ? ` It could also be ${st.suspects.slice(1).map(x => { const c = val(r.edges.find(e => e.id === x.edge)!.length)!; return `${x.edge} (${+c.toFixed(2)} -> ${+(c + x.fix).toFixed(2)})`; }).join(' or ')}: re-read the sketch before changing anything.` : '';
      issues.push({
        severity: err > CLOSURE_BLOCK ? 'bad' : 'warn', code: 'closure',
        message: `${r.name}: outline misses closing by ${err.toFixed(2)} in (dx ${rg.closure.dx.toFixed(2)}, dy ${rg.closure.dy.toFixed(2)}).` +
          (worst ? ` Most likely edge ${worst.edge}: change its length by ${worst.fix >= 0 ? '+' : ''}${worst.fix} in (${+cur.toFixed(2)} -> ${+(cur + worst.fix).toFixed(2)}).${hint ? ` Possible misread: ${hint}.` : ''}${alts}` : ''),
        subjects: [id, ...st.suspects.map(s => s.edge)], margin: err,
      });
      if (err > CLOSURE_BLOCK) st.status = 'blocked';
    }
    for (const e of r.edges) if (e.written !== undefined && Math.abs(e.written - val(e.length)!) > 0.75)
      issues.push({ severity: 'warn', code: 'label-mismatch', message: `${r.name}, edge ${e.id}: the sketch says ${e.written} in but the value in use is ${+val(e.length)!.toFixed(2)} in. One of them is wrong.`, subjects: [id, e.id], margin: Math.abs(e.written - val(e.length)!) });
    if (r.statedArea) {
      const sq = Math.abs(rg.area) / 144, d = Math.abs(sq - r.statedArea) / r.statedArea;
      if (d > 0.03) issues.push({ severity: 'warn', code: 'area', message: `${r.name}: drawn area ${sq.toFixed(1)} sq ft vs listing ${r.statedArea} (${(d * 100).toFixed(0)}% off).`, subjects: [id] });
    }
    // openings
    const opsByEdge = new Map<string, typeof hg.openings>();
    for (const o of hg.openings.filter(o => o.room === id)) {
      const L = o.edge.len;
      if (o.offset + o.width > L + 0.5) issues.push({ severity: 'bad', code: 'opening-range', message: `${r.name}: ${o.op.id} runs past the end of edge ${o.edge.id} (${(o.offset + o.width).toFixed(1)} > ${L.toFixed(1)}).`, subjects: [id, o.op.id] });
      (opsByEdge.get(o.edge.id) ?? opsByEdge.set(o.edge.id, []).get(o.edge.id)!).push(o);
      if (o.swingPoly && o.swingsIn && !polyInside(o.swingPoly, rg.poly, 0.5))
        issues.push({ severity: 'warn', code: 'swing-leaves-room', message: `${r.name}: door ${o.op.id} swings into the room but its arc leaves the room outline (hit a notch or wall).`, subjects: [id, o.op.id] });
    }
    for (const op of r.openings) if (!rg.edges.some(e => e.id === op.edge)) issues.push({ severity: 'bad', code: 'opening-edge', message: `${r.name}: opening ${op.id} refers to unknown edge ${op.edge}.`, subjects: [id, op.id] });
    for (const list of opsByEdge.values()) {
      const s = [...list].sort((a, b) => a.offset - b.offset);
      for (let i = 1; i < s.length; i++) if (s[i].offset < s[i - 1].offset + s[i - 1].width - 0.01)
        issues.push({ severity: 'bad', code: 'opening-overlap', message: `${r.name}: ${s[i - 1].op.id} and ${s[i].op.id} overlap on edge ${s[i].edge.id}.`, subjects: [id, s[i - 1].op.id, s[i].op.id] });
    }
    if (st.status === 'verified' && (st.weakEdges.length || rg.thicknessIsDefault)) st.status = 'unverified';
    rooms.push(st);

    // ---- ground-truth questions: generated from gaps, never by the model ----
    const near = placedIn(id) ? 20 : 0;
    for (const o of hg.openings.filter(o => o.room === id)) {
      if (o.op.kind === 'door' && (!o.op.hinge || !o.op.swing))
        questions.push({ id: `hinge:${id}:${o.op.id}`, ask: `${r.name}, door ${o.op.label ?? o.op.id}: which end is the hinge (looking along edge ${o.edge.id}: start or end), and does it open into the room or out?`, why: 'Swing clearance cannot be checked and the house cannot be aligned reliably.', impact: 70 + near, subjects: [id, o.op.id] });
      if (o.op.kind === 'window' && val(o.op.sill) === undefined)
        questions.push({ id: `sill:${id}:${o.op.id}`, ask: `${r.name}, window ${o.op.label ?? o.op.id}: sill height from the floor?`, why: 'Tall furniture and radiators under windows.', impact: 35 + near, subjects: [id, o.op.id] });
    }
    for (const e of weakEdges(rg, 0.7)) {
      const src = meta(r.edges[e.i].length).src;
      questions.push({ id: `edge:${id}:${e.id}`, ask: `${r.name}, edge ${e.id} (${e.len.toFixed(1)} in, from ${src}): can you confirm this length?`, why: 'Low-confidence dimension; fit verdicts here carry uncertainty.', impact: 40 + near, subjects: [id, e.id] });
    }
    if (rg.thicknessIsDefault) questions.push({ id: `wall:${id}`, ask: `${r.name}: wall thickness (door depth in the jamb is a good proxy)?`, why: 'Assumed 4.5 in. Affects room-to-room gaps and 3D.', impact: 45, subjects: [id] });
    if (rg.ceilingIsDefault) questions.push({ id: `ceiling:${id}`, ask: `${r.name}: ceiling height?`, why: 'Assumed 96 in. Matters for lofts, wardrobes, 3D.', impact: 30 + near, subjects: [id] });
  }

  for (const l of home.links) {
    const a = hg.openings.find(o => o.room === l.a.room && o.op.id === l.a.opening);
    const b = hg.openings.find(o => o.room === l.b.room && o.op.id === l.b.opening);
    if (!a || !b) { issues.push({ severity: 'bad', code: 'link-ref', message: `Link ${l.id} points at a missing opening.`, subjects: [l.id] }); continue; }
    if (Math.abs(a.width - b.width) > 1) issues.push({ severity: 'warn', code: 'link-width', message: `Link ${l.id}: door is ${a.width} in from one side and ${b.width} in from the other.`, subjects: [l.id, a.op.id, b.op.id] });
  }
  if (home.links.length && !home.assembly.confirmed)
    questions.push({ id: 'assembly', ask: 'The house layout is solved but not confirmed. Run `solve_assembly` and answer its orientation check (left/right) to confirm.', why: 'Rooms were sketched separately; mirrored rooms are the classic silent error.', impact: 80, subjects: [] });
  if (!home.entry) questions.push({ id: 'entry', ask: 'Which door is the front door / where do movers come in?', why: 'Needed to check whether furniture can get through the doors on the way in.', impact: 40, subjects: [] });
  if (home.north === undefined) questions.push({ id: 'north', ask: 'Which way is north (e.g. "the living room windows face south")?', why: 'Checks room orientation, light, and exterior windows.', impact: 25, subjects: [] });
  for (const it of home.items) if (it.source && (it.source.conf ?? 1) < 0.7)
    questions.push({ id: `item:${it.id}`, ask: `${it.name}: footprint is uncertain (${it.source.note ?? it.source.src}). Real dimensions, including slide/run-out or open states?`, why: 'Fit verdicts depend on the real footprint.', impact: 50, subjects: [it.id] });
  for (const it of home.items) it.parts.forEach((p, i) => {
    if (!p.source || !['derived', 'photo', 'default'].includes(p.source.src)) return;
    questions.push({ id: `part:${it.id}:${p.name ?? i}`, ask: `${it.name}: ${p.name ?? `part ${i + 1}`} is ${p.w} × ${p.d} × ${val(p.h) ?? it.height} in, ${p.source.src === 'derived' ? `worked out (${p.source.note ?? 'no note'})` : 'estimated'}. Can you measure it or find it on the listing?`, why: 'The listing does not give this size; heights and clearances around it depend on it.', impact: 35, subjects: [it.id] });
  });
  for (const p of home.placements) {
    if (!itemOf(home, p)) issues.push({ severity: 'bad', code: 'bad-ref', message: `Placement ${p.id} uses unknown item ${p.item}.`, subjects: [p.id] });
    if (!hg.byId.has(p.room)) issues.push({ severity: 'bad', code: 'bad-ref', message: `Placement ${p.id} is in unknown room ${p.room}.`, subjects: [p.id] });
  }

  questions.sort((a, b) => b.impact - a.impact);
  return { ok: !issues.some(i => i.severity === 'bad'), issues, rooms, questions };
}
