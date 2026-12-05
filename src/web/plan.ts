import { state, act, refresh, toast } from './state';
import { fmtLen, polyToWorld, vecToWorld, toWorld, footprint, obstaclePoly, itemOf, itemBBox, tfVecInv, rotV, v, bbox, centroid, pointInPoly, type V, type Placement } from '../core';

const svg = document.getElementById('plan') as unknown as SVGSVGElement;
const stage = document.getElementById('stage')!;
const W = (p: V) => `${+p.x.toFixed(2)},${+(-p.y).toFixed(2)}`;
const path = (pts: V[]) => 'M' + pts.map(W).join('L') + 'Z';
const COL = { ok: '#3d8f7a', warn: '#e0a021', bad: '#d6453d' } as const;
const FLOOR = '#f7f4ec', GAP = '#e4dfd1';
let vb = { x: 0, y: 0, w: 400, h: 300 };
let fitted = false;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function worldBox() {
  const pts = state.hg.rooms.flatMap(r => polyToWorld(state.hg, r.room.id, r.poly));
  return pts.length ? bbox(pts) : { x0: 0, y0: 0, x1: 300, y1: 200 };
}
export function fitView() {
  const b = worldBox(), pad = 40, r = stage.clientWidth / Math.max(1, stage.clientHeight);
  let w = b.x1 - b.x0 + pad * 2, h = b.y1 - b.y0 + pad * 2;
  if (w / h < r) w = h * r; else h = w / r;
  vb = { x: (b.x0 + b.x1) / 2 - w / 2, y: -((b.y0 + b.y1) / 2) - h / 2, w, h };
  fitted = true;
}
const toWorldPt = (e: { clientX: number; clientY: number }): V => {
  const r = svg.getBoundingClientRect();
  return v(vb.x + ((e.clientX - r.left) / r.width) * vb.w, -(vb.y + ((e.clientY - r.top) / r.height) * vb.h));
};

export function render() {
  if (!fitted && stage.clientWidth) fitView();
  const { hg, home, fit } = state;
  svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  const out: string[] = [];
  // grid
  const gb = worldBox(); const g0 = Math.floor((gb.x0 - 60) / 12) * 12, g1 = Math.ceil((gb.x1 + 60) / 12) * 12, h0 = Math.floor((gb.y0 - 60) / 12) * 12, h1 = Math.ceil((gb.y1 + 60) / 12) * 12;
  const grid: string[] = [];
  for (let x = g0; x <= g1; x += 12) grid.push(`M${x},${-h0}V${-h1}`);
  for (let y = h0; y <= h1; y += 12) grid.push(`M${g0},${-y}H${g1}`);
  out.push(`<path d="${grid.join('')}" stroke="#d9d3c4" stroke-width=".25" fill="none"/>`);

  const blockedDoors = new Set(fit.issues.filter(i => i.code === 'swing-blocked').flatMap(i => i.subjects));
  // rooms
  for (const rg of hg.rooms) {
    const id = rg.room.id, poly = polyToWorld(hg, id, rg.poly);
    if (rg.room.kind !== 'closet') out.push(`<path d="${path(poly)}" fill="none" stroke="#3a372f" stroke-width="${rg.thickness * 2}" stroke-linejoin="miter"/>`);
  }
  for (const rg of hg.rooms) {
    const id = rg.room.id, poly = polyToWorld(hg, id, rg.poly), st = state.val.rooms.find(r => r.id === id);
    out.push(`<path d="${path(poly)}" fill="${FLOOR}" stroke="none"/>`);
    const c = centroid(poly);
    out.push(`<text x="${c.x}" y="${-c.y}" text-anchor="middle" font-size="9" font-weight="600" fill="#b5ae9b">${esc(rg.room.name)}${st?.status === 'blocked' ? ' ⚠ does not close' : ''}</text>`);
  }
  // closets sit inside the house outline: their walls straddle the shared edge so the wall stays visible
  for (const rg of hg.rooms) if (rg.room.kind === 'closet') out.push(`<path d="${path(polyToWorld(hg, rg.room.id, rg.poly))}" fill="none" stroke="#3a372f" stroke-width="${rg.thickness}" stroke-linejoin="miter" pointer-events="none"/>`);
  if (state.arrange) for (const rg of hg.rooms) {
    const sel = rg.room.id === state.selRoom, poly = polyToWorld(hg, rg.room.id, rg.poly);
    out.push(`<path d="${path(poly)}" fill="${sel ? 'rgba(61,143,122,.14)' : 'none'}" stroke="${sel ? '#3d8f7a' : '#9a9484'}" stroke-width="${sel ? 2.4 : 1}" stroke-dasharray="${sel ? '0' : '4 3'}" pointer-events="none"/>`);
  }
  // openings (gaps in walls), swings, labels
  for (const o of hg.openings) {
    const rg = hg.byId.get(o.room)!, a = toWorld(hg, o.room, o.a), b = toWorld(hg, o.room, o.b);
    const n = vecToWorld(hg, o.room, o.nOut), t = rg.thickness;
    const off = (p: V, k: number) => v(p.x + n.x * k, p.y + n.y * k);
    const A = off(a, t / 2), B = off(b, t / 2);
    out.push(`<line x1="${A.x}" y1="${-A.y}" x2="${B.x}" y2="${-B.y}" stroke="${o.op.kind === 'window' ? '#cfe3ee' : GAP}" stroke-width="${t + 0.6}"/>`);
    if (o.op.kind === 'window') { const A2 = off(a, t / 2 + 0.7), B2 = off(b, t / 2 + 0.7), A3 = off(a, t / 2 - 0.7), B3 = off(b, t / 2 - 0.7); out.push(`<path d="M${W(A2)}L${W(B2)}M${W(A3)}L${W(B3)}" stroke="#5b8aa5" stroke-width=".5"/>`); }
    if (o.swingPoly && o.hinge) {
      const sw = polyToWorld(hg, o.room, o.swingPoly), blocked = blockedDoors.has(o.op.id) || (home.links.some(l => (l.a.opening === o.op.id || l.b.opening === o.op.id)) && fit.issues.some(i => i.code === 'swing-blocked' && home.links.some(l => (l.a.opening === o.op.id || l.b.opening === o.op.id) && (i.subjects.includes(l.a.opening) || i.subjects.includes(l.b.opening)))));
      out.push(`<path d="${path(sw)}" fill="${blocked ? 'rgba(224,160,33,.28)' : 'rgba(80,80,70,.07)'}" stroke="${blocked ? '#c98a0a' : '#9a9484'}" stroke-width=".4" stroke-dasharray="2 1.5"/>`);
      const h = toWorld(hg, o.room, o.hinge), open = vecToWorld(hg, o.room, o.swingsIn ? o.edge.nIn : o.nOut);
      out.push(`<line x1="${h.x}" y1="${-h.y}" x2="${h.x + open.x * o.width}" y2="${-(h.y + open.y * o.width)}" stroke="#555" stroke-width="1.1"/>`);
    }
  }
  // obstacles
  for (const rg of hg.rooms) for (const ob of rg.room.obstacles) {
    const p = polyToWorld(hg, rg.room.id, obstaclePoly(ob));
    out.push(`<path d="${path(p)}" fill="${ob.hard ? 'rgba(214,69,61,.28)' : 'rgba(224,160,33,.25)'}" stroke="${ob.hard ? '#b6342d' : '#c98a0a'}" stroke-width=".5"/>`);
  }
  // edge labels
  for (const rg of hg.rooms) for (const e of rg.edges) {
    const a = toWorld(hg, rg.room.id, e.a), b = toWorld(hg, rg.room.id, e.b), n = vecToWorld(hg, rg.room.id, e.nIn);
    const m = v((a.x + b.x) / 2 - n.x * (rg.thickness + 5), (a.y + b.y) / 2 - n.y * (rg.thickness + 5));
    const weak = e.conf < 0.8;
    if (weak) out.push(`<line x1="${a.x}" y1="${-a.y}" x2="${b.x}" y2="${-b.y}" stroke="#e0a021" stroke-width="1.2" stroke-dasharray="3 2"/>`);
    out.push(`<text x="${m.x}" y="${-m.y + 2}" text-anchor="middle" font-size="5" fill="${weak ? '#b9780a' : '#8c8672'}">${home.display === 'metric' ? fmtLen(e.len, 'metric') : +e.len.toFixed(1)}${weak ? ' ?' : ''}</text>`);
  }
  // placements
  for (const pl of home.placements) {
    const item = itemOf(home, pl), rg = hg.byId.get(pl.room);
    if (!item || !rg) continue;
    const parts = footprint(item, pl).map(q => polyToWorld(hg, pl.room, q));
    const status = fit.placements[pl.id]?.status ?? 'ok', col = COL[status];
    const all = parts.flat(), c = centroid(all);
    out.push(`<g class="pl ${state.sel === pl.id ? 'sel' : ''}" data-pl="${pl.id}">` +
      parts.map(p => `<path class="shape" d="${path(p)}" fill="${col}" fill-opacity=".72" stroke="${status === 'ok' ? '#2a6455' : '#222'}" stroke-width=".7"/>`).join('') +
      `<text x="${c.x}" y="${-c.y + 1.8}" text-anchor="middle" font-size="5.5" fill="#fff" font-weight="600">${esc(item.name)}</text></g>`);
  }
  // whiteboard
  for (const n of home.annotations) {
    const done = n.status === 'done', col = done ? '#9a9484' : '#c98a0a';
    if (n.kind === 'circle') out.push(`<ellipse cx="${n.x}" cy="${-n.y}" rx="${n.rx}" ry="${n.ry}" fill="${done ? 'none' : 'rgba(224,160,33,.08)'}" stroke="${col}" stroke-width="1.2" stroke-dasharray="${done ? '2 2' : '0'}"/>`);
    else out.push(`<circle cx="${n.x}" cy="${-n.y}" r="3" fill="${col}"/>`);
    const ty = n.kind === 'circle' ? -n.y - n.ry - 3 : -n.y - 5;
    out.push(`<text x="${n.x}" y="${ty}" text-anchor="middle" font-size="5.5" fill="${col}" font-weight="600">${esc(n.text.slice(0, 60))}${done ? ' ✓' : ''}</text>`);
  }
  if (draft) out.push(`<ellipse cx="${draft.x}" cy="${-draft.y}" rx="${draft.rx}" ry="${draft.ry}" fill="rgba(224,160,33,.1)" stroke="#c98a0a" stroke-width="1" stroke-dasharray="3 2"/>`);
  svg.innerHTML = out.join('');
  svg.style.cursor = state.tool === 'select' ? 'default' : 'crosshair';
  const cp = document.getElementById('compass')!;
  cp.style.display = state.view === 'plan' ? 'flex' : 'none';
  cp.style.transform = `rotate(${-((state.home.north ?? 90) - 90)}deg)`;
}

// ---------- interaction ----------
type Drag =
  | { kind: 'move'; id: string; start: V; origin: V; moved: boolean }
  | { kind: 'pan'; x: number; y: number; vb: typeof vb }
  | { kind: 'room'; id: string; start: V; tx: number; ty: number; moved: boolean }
  | { kind: 'circle'; start: V };
let drag: Drag | null = null;
let draft: { x: number; y: number; rx: number; ry: number } | null = null;
let raf = 0;
const later = (f: () => void) => { cancelAnimationFrame(raf); raf = requestAnimationFrame(f); };

svg.addEventListener('pointerdown', e => {
  const p = toWorldPt(e);
  if (e.button === 1 || (e.button === 0 && e.shiftKey && state.tool === 'select')) { drag = { kind: 'pan', x: e.clientX, y: e.clientY, vb: { ...vb } }; return; }
  if (state.tool === 'circle') { drag = { kind: 'circle', start: p }; draft = { x: p.x, y: p.y, rx: 0, ry: 0 }; return; }
  if (state.tool === 'note') { askText(e.clientX, e.clientY, t => addNote({ kind: 'note', x: p.x, y: p.y, rx: 0, ry: 0 }, t)); return; }
  if (state.arrange) {
    const hit = state.hg.rooms.find(r => pointInPoly(p, polyToWorld(state.hg, r.room.id, r.poly)) !== 'out');
    if (hit) { state.selRoom = hit.room.id; const t = state.home.assembly.transforms[hit.room.id] ?? state.hg.tf.get(hit.room.id)!; drag = { kind: 'room', id: hit.room.id, start: p, tx: t.tx, ty: t.ty, moved: false }; render(); refresh('lite'); }
    else { state.selRoom = null; drag = { kind: 'pan', x: e.clientX, y: e.clientY, vb: { ...vb } }; render(); }
    return;
  }
  const g = (e.target as Element).closest('[data-pl]') as SVGElement | null;
  if (g) {
    const id = g.dataset.pl!, pl = state.home.placements.find(x => x.id === id)!;
    state.sel = id; drag = { kind: 'move', id, start: p, origin: v(pl.x, pl.y), moved: false }; refresh();
  } else { state.sel = null; drag = { kind: 'pan', x: e.clientX, y: e.clientY, vb: { ...vb } }; refresh(); }
});
window.addEventListener('pointermove', e => {
  if (!drag) return;
  if (drag.kind === 'pan') {
    const r = svg.getBoundingClientRect(), d = drag;
    vb = { ...d.vb, x: d.vb.x - ((e.clientX - d.x) / r.width) * d.vb.w, y: d.vb.y - ((e.clientY - d.y) / r.height) * d.vb.h };
    later(render); return;
  }
  const p = toWorldPt(e);
  if (drag.kind === 'circle') { draft = { x: drag.start.x, y: drag.start.y, rx: Math.abs(p.x - drag.start.x), ry: Math.abs(p.y - drag.start.y) }; later(render); return; }
  if (drag.kind === 'room') {
    const d = drag; let x = d.tx + (p.x - d.start.x), y = d.ty + (p.y - d.start.y);
    const s = snapRoom(d.id, x - d.tx, y - d.ty); x = d.tx + s.dx; y = d.ty + s.dy;
    d.moved = true; later(() => { act('place_room', { room: d.id, x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2 }, { quick: true, save: false }); render(); }); return;
  }
  const d = drag, pl = state.home.placements.find(x => x.id === d.id)!;
  const t = state.hg.tf.get(pl.room)!, dl = tfVecInv(t, v(p.x - d.start.x, p.y - d.start.y));
  const snap = (n: number) => Math.round(n * 2) / 2;
  const nx = snap(d.origin.x + dl.x), ny = snap(d.origin.y + dl.y);
  if (nx === pl.x && ny === pl.y) return;
  d.moved = true;
  later(() => { act('move_placement', { id: d.id, x: nx, y: ny }, { quick: true, save: false }); render(); refresh('lite'); });
});
window.addEventListener('pointerup', e => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.kind === 'room') { if (d.moved) { const t = state.home.assembly.transforms[d.id]; act('place_room', { room: d.id, x: t.tx, y: t.ty }); refresh(); } render(); return; }
  if (d.kind === 'move' && d.moved) {
    const pl = state.home.placements.find(x => x.id === d.id)!;
    // dropped inside a different room? re-home it there so it stays exactly where it was dropped
    const it = itemOf(state.home, pl)!, c = centroid(footprint(it, pl).flat().map(q => toWorld(state.hg, pl.room, q)));
    const dest = state.hg.rooms.find(r => r.room.id !== pl.room && pointInPoly(c, polyToWorld(state.hg, r.room.id, r.poly)) === 'in');
    if (dest && state.home.assembly.transforms[dest.room.id] && state.home.assembly.transforms[pl.room]) { const r = act('move_placement', { id: d.id, room: dest.room.id }); if (r.ok) toast(`Moved to ${dest.room.name}`); }
    else act('move_placement', { id: d.id, x: pl.x, y: pl.y }); // full recompute (walkways, passage) + save
    render(); refresh();
  } else if (d.kind === 'circle' && draft) {
    const c = draft; draft = null;
    if (c.rx < 4 && c.ry < 4) { render(); return; }
    askText(e.clientX, e.clientY, t => addNote({ kind: 'circle', ...c }, t));
  }
});
svg.addEventListener('wheel', e => {
  e.preventDefault();
  const p = toWorldPt(e), k = Math.exp(e.deltaY * 0.0015);
  const r = svg.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  vb = { x: vb.x + (vb.w - vb.w * k) * fx, y: vb.y + (vb.h - vb.h * k) * fy, w: vb.w * k, h: vb.h * k };
  void p; render();
}, { passive: false });

function addNote(a: { kind: 'circle' | 'note'; x: number; y: number; rx: number; ry: number }, text: string) {
  // anchor the comment to whatever is inside the circle so the agent knows what "this" means
  const targets: string[] = [];
  const inside = (p: V) => a.kind === 'circle' ? ((p.x - a.x) / a.rx) ** 2 + ((p.y - a.y) / a.ry) ** 2 <= 1 : Math.hypot(p.x - a.x, p.y - a.y) < 14;
  for (const pl of state.home.placements) { const it = itemOf(state.home, pl); if (!it) continue; if (footprint(it, pl).some(q => inside(centroid(polyToWorld(state.hg, pl.room, q))))) targets.push(pl.id); }
  for (const o of state.hg.openings) if (inside(toWorld(state.hg, o.room, o.center))) targets.push(o.op.id);
  for (const rg of state.hg.rooms) for (const ob of rg.room.obstacles) if (inside(centroid(polyToWorld(state.hg, rg.room.id, obstaclePoly(ob))))) targets.push(ob.id);
  act('add_annotation', { ...a, text, targets });
  state.tool = 'select'; document.querySelectorAll('#tools button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.tool === 'select'));
  toast('Saved. Your agent will see it with `list_annotations`.'); render(); refresh();
}
function askText(cx: number, cy: number, done: (t: string) => void) {
  document.querySelector('.pop')?.remove();
  const r = stage.getBoundingClientRect();
  const pop = document.createElement('div'); pop.className = 'pop';
  pop.style.left = Math.min(cx - r.left, r.width - 330) + 'px'; pop.style.top = cy - r.top + 8 + 'px';
  pop.innerHTML = `<input placeholder="Tell Claude what to do here…" /><button class="primary">Add</button>`;
  stage.appendChild(pop);
  const inp = pop.querySelector('input')!; inp.focus();
  const ok = () => { const t = inp.value.trim(); pop.remove(); if (t) done(t); else { draft = null; render(); } };
  pop.querySelector('button')!.addEventListener('click', ok);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') { pop.remove(); draft = null; render(); } });
}

/** Magnet: when a room's bounding box comes within a few inches of another room's (a wall apart), pull it flush. */
function snapRoom(id: string, dx: number, dy: number): { dx: number; dy: number } {
  const hg = state.hg, mine = hg.byId.get(id)!, t = state.home.assembly.transforms[id] ?? hg.tf.get(id)!;
  const base = bbox(polyToWorld(hg, id, mine.poly)), b = { x0: base.x0 + dx - 0, x1: base.x1 + dx, y0: base.y0 + dy, y1: base.y1 + dy };
  void t;
  let bx = 0, by = 0, bestX = 6, bestY = 6;
  for (const o of hg.rooms) { if (o.room.id === id) continue;
    const ob = bbox(polyToWorld(hg, o.room.id, o.poly)), gap = Math.max(mine.thickness, o.thickness);
    for (const c of [ob.x1 + gap - b.x0, ob.x0 - gap - b.x1, ob.x0 - b.x0, ob.x1 - b.x1]) if (Math.abs(c) < bestX) { bestX = Math.abs(c); bx = c; }
    for (const c of [ob.y1 + gap - b.y0, ob.y0 - gap - b.y1, ob.y0 - b.y0, ob.y1 - b.y1]) if (Math.abs(c) < bestY) { bestY = Math.abs(c); by = c; }
  }
  return { dx: dx + bx, dy: dy + by };
}
export function rotateRoom(deg = 90) { const id = state.selRoom; if (!id) return toast('Click a room first'); act('rotate_room', { room: id, deg }); render(); refresh(); }
export function flipRoomInPlace() { const id = state.selRoom; if (!id) return toast('Click a room first'); act('flip_room', { room: id, keepPose: true }); render(); refresh(); }
export function nudgeRoom(dx: number, dy: number) { const id = state.selRoom; if (!id) return; act('move_room', { room: id, dx, dy }); render(); refresh(); }
export function rotateSelected(deg = 90) {
  const pl = state.home.placements.find(p => p.id === state.sel); if (!pl) return;
  const it = itemOf(state.home, pl)!, bb = itemBBox(it, pl.variant), c = v(bb.w / 2, bb.d / 2);
  const rot = (((pl.rot + deg) % 360) + 360) % 360, a = rotV(c, pl.rot), b = rotV(c, rot);
  act('move_placement', { id: pl.id, rot, x: Math.round((pl.x + a.x - b.x) * 2) / 2, y: Math.round((pl.y + a.y - b.y) * 2) / 2 });
  render(); refresh();
}
export function flipSelected() { const pl = state.home.placements.find(p => p.id === state.sel); if (pl) { act('move_placement', { id: pl.id, flip: !pl.flip }); render(); refresh(); } }
export function nudgeSelected(dx: number, dy: number) {
  const pl = state.home.placements.find(p => p.id === state.sel); if (!pl) return;
  const t = state.hg.tf.get(pl.room)!, d = tfVecInv(t, v(dx, dy));
  act('move_placement', { id: pl.id, x: Math.round((pl.x + d.x) * 2) / 2, y: Math.round((pl.y + d.y) * 2) / 2 }); render(); refresh();
}
export function focusOn(id: string) {
  const pl = state.home.placements.find(p => p.id === id);
  if (pl) { state.sel = id; render(); }
}
export { pointInPoly };
