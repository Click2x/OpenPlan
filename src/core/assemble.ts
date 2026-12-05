// Multi-room alignment. Each room was sketched alone, so we recover how they sit together from the shared doors.
// A shared door pins position and rotation exactly; what stays ambiguous is mirroring. We enumerate it
// and score every candidate against hinge/swing/compass/overlap evidence instead of trusting drawing order.
import type { Home } from './schema';
import { buildHome, HomeG, OpeningG } from './build';
import { V, v, Tf, tfPoint, tfVec, dirDeg, rotV, sub, add, mul, dot, cross, polysOverlap, len, D2R, ID } from './geom';

export interface Candidate { mirrors: Record<string, boolean>; transforms: Record<string, Tf>; score: number; breakdown: string[] }
export interface AssemblyResult {
  ok: boolean; root: string; candidates: Candidate[]; ambiguous: boolean; unlinked: string[];
  confirmQuestion?: string; message: string;
}

function place(hg: HomeG, home: Home, root: string, mirrors: Record<string, boolean>): { tf: Record<string, Tf>; unlinked: string[] } | null {
  const tf: Record<string, Tf> = { [root]: { ...ID, mirror: !!mirrors[root] } };
  const q = [root];
  const find = (r: string, id: string) => hg.openings.find(o => o.room === r && o.op.id === id)!;
  while (q.length) {
    const a = q.shift()!;
    for (const l of home.links) {
      let mine, other;
      if (l.a.room === a && !tf[l.b.room]) { mine = l.a; other = l.b; } else if (l.b.room === a && !tf[l.a.room]) { mine = l.b; other = l.a; } else continue;
      const A = find(mine.room, mine.opening), B = find(other.room, other.opening);
      if (!A || !B) return null;
      const TA = tf[a];
      const dA = tfVec(TA, A.edge.dir), outA = tfVec(TA, A.nOut), cA = tfPoint(TA, A.center);
      const m = !!mirrors[other.room];
      const t0: Tf = { rot: 0, mirror: m, tx: 0, ty: 0 };
      const dB0 = tfVec(t0, B.edge.dir);
      // B's interior must land on the outward side of A's wall. Interior is left of an unmirrored edge and right of
      // a mirrored one, so B's door direction is outA rotated -90 (unmirrored) or +90 (mirrored). This holds whatever A's handedness.
      const rot = dirDeg(rotV(outA, m ? 90 : -90)) - dirDeg(dB0);
      const gap = Math.max(hg.byId.get(mine.room)!.thickness, hg.byId.get(other.room)!.thickness);
      const target = add(cA, mul(outA, gap));
      const rb = tfPoint({ rot, mirror: m, tx: 0, ty: 0 }, B.center);
      tf[other.room] = { rot: ((rot % 360) + 360) % 360, mirror: m, tx: target.x - rb.x, ty: target.y - rb.y };
      q.push(other.room);
    }
  }
  return { tf, unlinked: hg.rooms.map(r => r.room.id).filter(id => !tf[id]) };
}

function score(hg: HomeG, home: Home, tf: Record<string, Tf>): { s: number; why: string[] } {
  let s = 0; const why: string[] = [];
  const op = (r: string, id: string) => hg.openings.find(o => o.room === r && o.op.id === id)!;
  for (const l of home.links) {
    const A = op(l.a.room, l.a.opening), B = op(l.b.room, l.b.opening);
    if (!tf[A.room] || !tf[B.room]) continue;
    const dw = Math.abs(A.width - B.width); if (dw > 0.5) { s += dw; why.push(`${l.id}: widths differ ${dw.toFixed(1)}`); }
    // loops: the two door centres must meet across the wall
    const ca = tfPoint(tf[A.room], A.center), cb = tfPoint(tf[B.room], B.center);
    const gap = Math.max(hg.byId.get(A.room)!.thickness, hg.byId.get(B.room)!.thickness);
    const miss = Math.abs(len(sub(cb, ca)) - gap); if (miss > 0.5) { s += miss; why.push(`${l.id}: doors miss by ${miss.toFixed(1)} in`); }
    if (A.hinge && B.hinge) {
      const dA = tfVec(tf[A.room], A.edge.dir);
      const hm = Math.abs(dot(sub(tfPoint(tf[A.room], A.hinge), tfPoint(tf[B.room], B.hinge)), dA));
      if (hm > 1) { s += 10 + hm / 4; why.push(`${l.id}: hinge sits on opposite sides (${hm.toFixed(0)} in apart)`); }
    }
    if (A.op.swing && B.op.swing && A.op.swing === B.op.swing) { s += 8; why.push(`${l.id}: both sides claim the door swings ${A.op.swing}`); }
  }
  const polys = hg.rooms.map(r => ({ id: r.room.id, p: r.poly.map(q => tfPoint(tf[r.room.id] ?? ID, q)), placed: !!tf[r.room.id] })).filter(r => r.placed);
  for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++)
    if (polysOverlap(polys[i].p, polys[j].p, 0.3)) { s += 100; why.push(`${polys[i].id} overlaps ${polys[j].id}`); }
  if (home.north !== undefined) for (const o of hg.openings) {
    if (!o.op.faces || !tf[o.room]) continue;
    const out = tfVec(tf[o.room], o.nOut);
    const exp = home.north + ({ N: 0, E: -90, S: -180, W: -270 } as Record<string, number>)[o.op.faces];
    const d = Math.abs(((dirDeg(out) - exp + 540) % 360) - 180);
    if (d > 20) { s += d / 10; why.push(`${o.room}/${o.op.id} should face ${o.op.faces} but faces ${d.toFixed(0)}° off`); }
  }
  return { s, why };
}

export function solveAssembly(home: Home): AssemblyResult {
  const hg = buildHome(home);
  if (!hg.rooms.length) return { ok: false, root: '', candidates: [], ambiguous: false, unlinked: [], message: 'No rooms.' };
  const root = home.assembly.root ?? home.rooms[0].id;
  const probe = place(hg, home, root, {});
  if (!probe) return { ok: false, root, candidates: [], ambiguous: false, unlinked: [], message: 'A link refers to a missing opening.' };
  const free = hg.rooms.map(r => r.room.id).filter(id => id !== root && probe.tf[id]);
  if (free.length > 12) return { ok: false, root, candidates: [], ambiguous: false, unlinked: probe.unlinked, message: 'Too many linked rooms to enumerate (limit 13).' };
  const cands: Candidate[] = [];
  for (let m = 0; m < 1 << free.length; m++) {
    const mirrors: Record<string, boolean> = {};
    free.forEach((id, i) => (mirrors[id] = !!(m & (1 << i))));
    const p = place(hg, home, root, mirrors)!;
    const { s, why } = score(hg, home, p.tf);
    cands.push({ mirrors, transforms: p.tf, score: Math.round(s * 100) / 100, breakdown: why });
  }
  cands.sort((a, b) => a.score - b.score);
  const best = cands[0], second = cands.find(c => free.some(id => c.mirrors[id] !== best.mirrors[id]));
  const ambiguous = !!second && second.score - best.score < 1;
  const res: AssemblyResult = {
    ok: best.score < 1 && probe.unlinked.length === 0, root, candidates: cands.slice(0, 3), ambiguous, unlinked: probe.unlinked,
    message: probe.unlinked.length ? `${probe.unlinked.length} room(s) are not connected to ${root} by a shared door (${probe.unlinked.join(', ')}), so there is no evidence to place them. Declare each shared door with add_link; if rooms only meet through a hall or opening you have not modelled, add that space as a room first.${hg.rooms.length - probe.unlinked.length > 1 ? ' ' : ''}${best.score < 1 && hg.rooms.length - probe.unlinked.length > 1 ? 'The linked rooms are aligned.' : ''}` : best.score < 1 ? (ambiguous ? 'Aligned, but a mirrored arrangement fits the evidence equally well. Confirm orientation.' : 'Aligned. Confirm orientation once to lock it in.') : `Best alignment still has residuals (score ${best.score}): ${best.breakdown.join('; ')}`,
  };
  if (second) {
    // Left/right check a human can answer without seeing coordinates.
    const diff = free.find(id => best.mirrors[id] !== second.mirrors[id])!;
    const link = home.links.find(l => (l.a.room === diff || l.b.room === diff) && (probe.tf[l.a.room] && probe.tf[l.b.room]));
    if (link) {
      const mineSide = link.b.room === diff ? link.a : link.b, otherSide = link.b.room === diff ? link.b : link.a;
      const A = hg.openings.find(o => o.room === mineSide.room && o.op.id === mineSide.opening)!;
      const feat = featureOf(hg, diff, otherSide.opening);
      if (feat) {
        const tfB = best.transforms[diff], tfA = best.transforms[mineSide.room];
        const door = tfPoint(tfA, A.center), walk = tfVec(tfA, A.nOut), f = tfPoint(tfB, feat.p);
        const side = cross(walk, sub(f, door)) > 0 ? 'LEFT' : 'RIGHT';
        res.confirmQuestion = `Stand in ${hg.byId.get(mineSide.room)!.room.name}, face the door into ${hg.byId.get(diff)!.room.name}, and walk through. Is the ${feat.label} on your ${side}? (If not, say "flip ${diff}".)`;
      }
    }
  }
  return res;
}
function featureOf(hg: HomeG, room: string, exceptOpening: string): { label: string; p: V } | undefined {
  const rg = hg.byId.get(room)!;
  const o = hg.openings.find(o => o.room === room && o.op.id !== exceptOpening);
  if (o) return { label: `${o.op.kind} ${o.op.label ?? o.op.id}`, p: o.center };
  const ob = rg.room.obstacles[0];
  if (ob) return { label: ob.label ?? ob.kind, p: v(ob.rect.x + ob.rect.w / 2, ob.rect.y + ob.rect.d / 2) };
  // fall back to the outline's farthest corner (any asymmetric room still gives a usable check)
  const far = rg.poly.reduce((a, b) => (len(b) > len(a) ? b : a));
  return { label: 'far corner', p: far };
}
export function applyCandidate(home: Home, c: Candidate) { home.assembly.transforms = c.transforms; }
export { rotV, D2R };
