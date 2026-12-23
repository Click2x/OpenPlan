// The agent-facing API. Every edit is a verb that returns a report; raw JSON edits go through `patch` and are re-validated.
import { Home, parseHome, val, meta, Placement } from './schema';
import type { Edge, Room } from './schema';
import { buildHome, buildRoom, itemBBox, itemOf, polyToWorld } from './build';
import { validateHome, ValidationReport } from './validate';
import { computeFit, FitReport } from './fit';
import { PRESETS } from './presets';
import { calibrateScale } from './calibrate';
import { suggestPlacements } from './suggest';
import { solveAssembly, applyCandidate, AssemblyResult } from './assemble';
import { normalizeLengths, parseLength } from './units';
import { checkVerbArgs } from './verbArgs';
import { addProduct, setProductImage, registerAsset } from './product';
import { saveLayout, useLayout, removeLayout, compareLayouts, tryItems, withLayout } from './layouts';
import { resolveView } from './views';
import { wallPlacement } from './placeWall';
import { v, rotV, dirDeg, sub, round, frameMap, ID, centroid } from './geom';

export interface VerbResult { ok: boolean; message: string; home: Home; data?: unknown; summary?: Summary }
export interface Summary { rooms: { id: string; status: string; closureErr: number }[]; problems: string[]; warnings: number; topQuestions: string[] }
type A = Record<string, any>;

export function summarize(home: Home): Summary {
  const hg = buildHome(home), val_ = validateHome(home, hg), fit = computeFit(home, hg);
  const all = [...val_.issues, ...fit.issues];
  return {
    rooms: val_.rooms.map(r => ({ id: r.id, status: r.status, closureErr: round(r.closureErr) })),
    problems: all.filter(i => i.severity === 'bad').map(i => i.message),
    warnings: all.filter(i => i.severity === 'warn').length,
    topQuestions: val_.questions.slice(0, 5).map(q => q.ask),
  };
}

const roomOf = (h: Home, id: string) => { const r = h.rooms.find(r => r.id === id); if (!r) throw new Error(`unknown room "${id}" (rooms: ${h.rooms.map(r => r.id).join(', ')})`); return r; };
const claim = (a: A, key: string) => (a.src || a.conf !== undefined ? { v: a[key], ...(a.src && { src: a.src }), ...(a.conf !== undefined && { conf: a.conf }) } : a[key]);
/** Hand placement of rooms: pin every room where it is drawn now, so moving one never shifts the others. */
function freezePoses(h: Home) { const hg = buildHome(h); for (const r of h.rooms) if (!h.assembly.transforms[r.id]) { const t = hg.tf.get(r.id)!; h.assembly.transforms[r.id] = { rot: t.rot, mirror: t.mirror, tx: t.tx, ty: t.ty }; } h.assembly.confirmed = false; }
const worldCentre = (h: Home, id: string) => { const hg = buildHome(h); return centroid(polyToWorld(hg, id, hg.byId.get(id)!.poly)); };
const invalidateAssembly = (h: Home, ...rooms: string[]) => { for (const r of rooms) delete h.assembly.transforms[r]; h.assembly.confirmed = false; };

function edgesFor(a: A): Edge[] {
  if (a.rect) { const { w, d } = a.rect; return [w, d, w, d].map((length, i) => ({ id: `e${i + 1}`, length, turn: 90 })); }
  if (a.lshape) { // notch cut from the far (+x,+y) corner
    const { w, d, notchW: nw, notchD: nd } = a.lshape;
    const L = [w, d - nd, nw, nd, w - nw, d], T = [90, 90, -90, 90, 90, 90];
    return L.map((length, i) => ({ id: `e${i + 1}`, length, turn: T[i] }));
  }
  if (Array.isArray(a.edges)) return a.edges.map((e: any, i: number): Edge => ({ id: e.id ?? `e${i + 1}`, length: e.src || e.conf !== undefined ? { v: e.length, src: e.src, conf: e.conf } : e.length, turn: e.turn ?? 90 }));
  throw new Error('add_room needs rect:{w,d}, lshape:{w,d,notchW,notchD}, or edges:[{length,turn}] (left turn=+, walk counter-clockwise)');
}

/** Mirror the room's sketch left-right ("the bump is on the other side"). Everything inside the room frame is carried along. */
function flipRoom(h: Home, id: string) {
  const room = roomOf(h, id), rg = buildRoom(h, room), n = room.edges.length;
  const M = (p: { x: number; y: number }) => v(-p.x, p.y);
  const h0 = dirDeg(M(sub(rg.poly[n - 1], rg.poly[0]))), phi = -h0;
  const old = room.edges;
  room.edges = old.map((_, k) => { const e = (n - 1 - k) % n; return { id: old[e].id, length: old[e].length, turn: old[(e - 1 + n) % n].turn }; });
  for (const o of room.openings) {
    const e = rg.edges.find(e => e.id === o.edge)!;
    const w = val(o.width)!, off = val(o.offset)!;
    const no = round(e.len - off - w);
    o.offset = typeof o.offset === 'object' ? { ...o.offset, v: no } : no;
    if (o.hinge) o.hinge = o.hinge === 'start' ? 'end' : 'start';
  }
  const xf = (x: number, y: number, rot: number, W: number) => { // mirror about x=0, then rotate by phi
    const t = rotV(v(W, 0), -rot), m = v(-x - t.x, y - t.y), r = rotV(m, phi);
    return { x: round(r.x), y: round(r.y), rot: round(-rot + phi) };
  };
  for (const o of room.obstacles) { const r = xf(o.rect.x, o.rect.y, o.rect.rot ?? 0, o.rect.w); o.rect = { ...o.rect, ...r }; }
  for (const p of h.placements.filter(p => p.room === id)) {
    const it = itemOf(h, p); if (!it) continue;
    Object.assign(p, xf(p.x, p.y, p.rot, itemBBox(it, p.variant).w), { flip: !p.flip });
  }
  invalidateAssembly(h, id);
}

/** Re-home a placement in another room so it stays exactly where it is in the house. */
function rehome(h: Home, p: Placement, to: string) {
  const hg = buildHome(h), a = hg.tf.get(p.room), b = hg.tf.get(to), it = itemOf(h, p);
  if (!a || !b || !it || !hg.byId.has(to)) throw new Error(`cannot move ${p.id} to room "${to}"`);
  if (!h.assembly.transforms[p.room] || !h.assembly.transforms[to]) throw new Error('rooms are not aligned yet: run solve_assembly first');
  const G = frameMap(a ?? ID, b ?? ID), pos = rotV(v(G.mirror ? -p.x : p.x, p.y), G.rot);
  if (!G.mirror) { p.rot = round(p.rot + G.rot); p.x = round(pos.x + G.tx); p.y = round(pos.y + G.ty); }
  else { // reflection between the two frames: same maths as flip_room, plus the translation
    const t = rotV(v(itemBBox(it, p.variant).w, 0), -p.rot), m = rotV(v(-p.x - t.x, p.y - t.y), G.rot);
    p.x = round(m.x + G.tx); p.y = round(m.y + G.ty); p.rot = round(-p.rot + G.rot); p.flip = !p.flip;
  }
  p.rot = ((p.rot % 360) + 360) % 360; p.room = to;
}

function patchArgs(a: A): A {
  const lengthField = /(length|width|offset|sill|height|ceiling|wallThickness|radius)$/.test(String(a.path));
  const value = typeof a.value === 'string' ? (lengthField && /\d/.test(a.value) ? parseLength(a.value) : a.value) : a.value && typeof a.value === 'object' ? normalizeLengths(a.value) : a.value;
  return { ...a, value };
}

function setPath(h: any, path: string, value: unknown) {
  const segs = path.replace(/\[(\w+)\]/g, '.$1').split('.').filter(Boolean);
  let cur = h;
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    cur = Array.isArray(cur) ? (cur.find((x: any) => x?.id === s) ?? cur[Number(s)]) : cur[s];
    if (cur === undefined) throw new Error(`path breaks at "${s}"`);
  }
  const last = segs[segs.length - 1];
  if (Array.isArray(cur)) { const i = cur.findIndex((x: any) => x?.id === last); cur[i >= 0 ? i : Number(last)] = value; } else cur[last] = value;
}

export const VERBS = [
  'add_room', 'set_edge', 'flip_room', 'place_room', 'move_room', 'rotate_room', 'remove_room', 'add_opening', 'update_opening', 'remove_opening', 'add_obstacle', 'update_obstacle', 'remove_obstacle', 'add_link', 'set_entry',
  'add_item', 'add_items', 'add_preset', 'add_product', 'set_product_image', 'register_asset', 'save_layout', 'use_layout', 'remove_layout', 'compare_layouts', 'try_items', 'add_view', 'remove_view', 'resolve_view', 'place_item', 'move_placement', 'remove_placement', 'solve_assembly', 'confirm_assembly',
  'add_annotation', 'resolve_annotation', 'list_annotations', 'patch', 'validate', 'fit_report', 'questions', 'suggest_placement', 'calibrate_scale',
] as const;
export type VerbName = typeof VERBS[number];
export const READONLY = new Set<string>(['compare_layouts', 'resolve_view', 'validate', 'fit_report', 'questions', 'list_annotations', 'suggest_placement', 'calibrate_scale']);

export function applyVerb(input: Home, verb: string, a: A = {}): VerbResult {
  const h: Home = structuredClone(input);
  a = verb === 'patch' ? patchArgs(a) : resolveAssetNames(h, normalizeLengths(a));
  let message = 'ok', data: unknown;
  try {
    a = checkVerbArgs(verb, a);
    switch (verb) {
      case 'add_room': {
        if (h.rooms.some(r => r.id === a.id)) throw new Error(`room ${a.id} exists`);
        const room: Room = { id: a.id, name: a.name ?? a.id, kind: a.kind ?? 'room', edges: edgesFor(a), openings: [], obstacles: [], ...(a.wallThickness && { wallThickness: a.wallThickness }), ...(a.ceiling && { ceiling: a.ceiling }), ...(a.statedArea && { statedArea: a.statedArea }) };
        h.rooms.push(room); message = `added room ${a.id}`; break;
      }
      case 'set_edge': {
        const e = roomOf(h, a.room).edges.find(e => e.id === a.edge); if (!e) throw new Error(`no edge ${a.edge}`);
        const before = val(e.length); e.length = claim(a, 'length'); if (a.turn !== undefined) e.turn = a.turn;
        message = `${a.room}.${a.edge}: ${before} -> ${a.length}`; break;
      }
      case 'flip_room': {
        const keep = a.keepPose ? (freezePoses(h), { c: worldCentre(h, a.room), tf: { ...h.assembly.transforms[a.room] } }) : null;
        flipRoom(h, a.room);
        if (keep) { h.assembly.transforms[a.room] = keep.tf; const c2 = worldCentre(h, a.room); h.assembly.transforms[a.room].tx += keep.c.x - c2.x; h.assembly.transforms[a.room].ty += keep.c.y - c2.y; h.assembly.confirmed = false; }
        message = keep ? `mirrored ${a.room} in place` : `mirrored ${a.room}; re-run solve_assembly`; break;
      }
      case 'place_room': { roomOf(h, a.room); freezePoses(h); const t = h.assembly.transforms[a.room]; if (a.x !== undefined) t.tx = a.x; if (a.y !== undefined) t.ty = a.y; if (a.rot !== undefined) t.rot = ((a.rot % 360) + 360) % 360; if (a.mirror !== undefined) t.mirror = !!a.mirror; message = `placed ${a.room}`; break; }
      case 'move_room': { roomOf(h, a.room); freezePoses(h); const t = h.assembly.transforms[a.room]; t.tx += a.dx ?? 0; t.ty += a.dy ?? 0; message = `moved ${a.room}`; break; }
      case 'rotate_room': { // about the room's own centre in the house, so it turns on the spot
        roomOf(h, a.room); freezePoses(h); const c = worldCentre(h, a.room), t = h.assembly.transforms[a.room], d = a.deg ?? 90;
        const q = rotV(v(t.tx - c.x, t.ty - c.y), d); t.rot = (((t.rot + d) % 360) + 360) % 360; t.tx = c.x + q.x; t.ty = c.y + q.y; message = `turned ${a.room} by ${d} degrees`; break; }
      case 'remove_room': h.rooms = h.rooms.filter(r => r.id !== a.room); h.links = h.links.filter(l => l.a.room !== a.room && l.b.room !== a.room); h.placements = h.placements.filter(p => p.room !== a.room); invalidateAssembly(h, a.room); break;
      case 'add_opening': {
        const r = roomOf(h, a.room);
        if (!r.edges.some(e => e.id === a.edge)) throw new Error(`no edge ${a.edge} in ${a.room}`);
        const { room: _r, ...o } = a;
        r.openings.push({ ...o, offset: o.offset, width: o.width } as any); message = `added ${a.kind} ${a.id}`; break;
      }
      case 'update_opening': { const o = roomOf(h, a.room).openings.find(o => o.id === a.id); if (!o) throw new Error(`no opening ${a.id}`); const { room: _r, id: _i, ...rest } = a; Object.assign(o, rest); if ('hinge' in rest || 'swing' in rest) invalidateAssembly(h); break; }
      case 'remove_opening': { const r = roomOf(h, a.room); r.openings = r.openings.filter(o => o.id !== a.id); h.links = h.links.filter(l => !(l.a.room === a.room && l.a.opening === a.id) && !(l.b.room === a.room && l.b.opening === a.id)); break; }
      case 'add_obstacle': { const { room, ...o } = a; roomOf(h, room).obstacles.push({ hard: true, ...o, rect: { rot: 0, ...a.rect } } as any); break; }
      case 'update_obstacle': { const o = roomOf(h, a.room).obstacles.find(o => o.id === a.id); if (!o) throw new Error(`no obstacle ${a.id}`); const { room: _r, id: _i, rect, ...rest } = a; Object.assign(o, rest); if (rect) o.rect = { ...o.rect, ...rect }; message = `updated ${a.id}`; break; }
      case 'remove_obstacle': { const r = roomOf(h, a.room); if (!r.obstacles.some(o => o.id === a.id)) throw new Error(`no obstacle ${a.id}`); r.obstacles = r.obstacles.filter(o => o.id !== a.id); message = `removed ${a.id}`; break; }
      case 'add_link': h.links.push({ id: a.id ?? `l${h.links.length + 1}`, a: a.a, b: a.b }); invalidateAssembly(h); break;
      case 'set_entry': h.entry = { room: a.room, opening: a.opening }; break;
      case 'add_item': { h.items = h.items.filter(i => i.id !== a.item.id).concat(a.item); break; }
      case 'add_items': { for (const it of a.items ?? []) h.items = h.items.filter(i => i.id !== it.id).concat(it); message = `${(a.items ?? []).length} item(s) added`; break; }
      case 'add_product': { const r = addProduct(h, a as any); message = r.message; data = { warnings: r.warnings }; break; }
      case 'set_product_image': message = setProductImage(h, a as any); break;
      case 'register_asset': { const r = registerAsset(h, a as any); data = r; message = r.existed ? `already have this image as ${r.id}` : `registered ${r.id}`; break; }
      case 'save_layout': message = saveLayout(h, a as any); break;
      case 'use_layout': message = useLayout(h, a as any); break;
      case 'remove_layout': message = removeLayout(h, a as any); break;
      case 'compare_layouts': { const r = compareLayouts(h, a as any); data = r; message = r.map(l => `${l.id}: ${l.problems} problem(s), ${l.warnings} warning(s)${l.tightest ? `, tightest ${l.tightest.inches} in` : ''}`).join('; '); break; }
      case 'try_items': { const r = tryItems(h, a as any), rows = compareLayouts(h, { layouts: r.layouts, room: r.room }); data = { ...r, comparison: rows }; message = rows.map(l => `${l.id}: ${l.problems} problem(s), ${l.warnings} warning(s)${l.tightest ? `, tightest ${l.tightest.inches} in` : ''}`).join('; '); break; }
      case 'add_view': { h.views = h.views.filter(x => x.id !== a.id).concat(a as any); resolveView(withLayout(h, a.layout), a as any); message = `saved view ${a.id}`; break; }
      case 'remove_view': h.views = h.views.filter(x => x.id !== a.id); break;
      case 'resolve_view': { const sv = a.view ? h.views.find(x => x.id === a.view) : undefined; if (a.view && !sv) throw new Error(`no view ${a.view}`); const args = { ...sv, ...a }; const r = resolveView(withLayout(h, args.layout), args as any); data = r; message = r.note; break; }
      case 'add_preset': { const pr = PRESETS.find(x => x.id === a.preset); if (!pr) throw new Error(`unknown preset "${a.preset}". Presets: ${PRESETS.map(x => x.id).join(', ')}`); h.items = h.items.filter(i => i.id !== (a.as ?? pr.id)).concat({ ...structuredClone(pr), id: a.as ?? pr.id, ...(a.name && { name: a.name }) }); message = `added ${pr.name} at a typical size (low confidence: ask for the real dimensions)`; break; }
      case 'calibrate_scale': { const c = calibrateScale(a.refs ?? [], { tolerancePct: a.tolerancePct }); data = c; message = [c.message, ...c.actions].join(' '); break; }
      case 'suggest_placement': { data = suggestPlacements(h, a.item, a.room, { n: a.n, standard: a.standard, ignore: a.ignore }); message = `${(data as unknown[]).length} spot(s), best first. Apply one with move_placement or place_item.`; break; }
      case 'place_item': {
        const id = a.id ?? `p_${a.item}_${h.placements.length + 1}`;
        let x = a.x, y = a.y, rot = a.rot ?? 0, where = '';
        if (a.wall !== undefined) { const w = wallPlacement(h, { item: a.item, room: a.room, wall: String(a.wall), at: a.at, gap: a.gap, variant: a.variant, flip: a.flip, ignore: id }); ({ x, y, rot } = w); where = w.note; }
        else if (x === undefined || y === undefined) throw new Error('place_item needs wall (an edge id or N/E/S/W) or x and y');
        h.placements = h.placements.filter(p => p.id !== id);
        h.placements.push({ id, item: a.item, room: a.room, x, y, rot, flip: a.flip ?? false, variant: a.variant });
        const fit = computeFit(h, buildHome(h)).placements[id];
        data = { placement: id, x, y, rot, status: fit?.status ?? 'ok', issues: (fit?.issues ?? []).map(i => `${i.severity}: ${i.message}`) };
        message = `placed ${id}${where ? `: ${where}` : ''}. Fit: ${fit?.status ?? 'ok'}${fit?.issues.length ? ` (${fit.issues.map(i => i.message).join(' ')})` : ''}`;
        break;
      }
      case 'move_placement': { const p = h.placements.find(p => p.id === a.id); if (!p) throw new Error(`no placement ${a.id}`); if (a.room !== undefined && a.room !== p.room && a.keepWorld !== false) rehome(h, p, a.room);
        for (const k of ['x', 'y', 'rot', 'flip', 'room', 'variant'] as const) if (a[k] !== undefined && !(k === 'room' && a.keepWorld !== false)) (p as any)[k] = a[k]; break; }
      case 'remove_placement': h.placements = h.placements.filter(p => p.id !== a.id); break;
      case 'solve_assembly': {
        const res: AssemblyResult = solveAssembly(h); data = res;
        if (res.candidates[0] && a.apply !== false) { applyCandidate(h, res.candidates[a.pick ?? 0]); h.assembly.root = res.root; h.assembly.confirmed = false; }
        message = res.message + (res.confirmQuestion ? ` CHECK: ${res.confirmQuestion}` : ''); break;
      }
      case 'confirm_assembly': h.assembly.confirmed = true; message = 'assembly confirmed'; break;
      case 'add_annotation': h.annotations.push({ id: a.id ?? `a${h.annotations.length + 1}`, kind: a.kind ?? 'note', x: a.x, y: a.y, rx: a.rx ?? 0, ry: a.ry ?? 0, targets: a.targets ?? [], text: a.text ?? '', status: 'open', author: a.author ?? 'user' }); break;
      case 'resolve_annotation': { const n = h.annotations.find(n => n.id === a.id); if (!n) throw new Error(`no annotation ${a.id}`); n.status = 'done'; if (a.reply) n.reply = a.reply; break; }
      case 'list_annotations': data = h.annotations.filter(n => a.all || n.status === 'open'); message = `${(data as unknown[]).length} annotation(s)`; break;
      case 'patch': setPath(h, a.path, a.value); message = `set ${a.path}`; break;
      case 'validate': data = validateHome(h); message = 'validated'; break;
      case 'fit_report': data = computeFit(h, undefined, { standard: a.standard }); message = 'fit report'; break;
      case 'questions': data = validateHome(h).questions; message = 'open questions'; break;
      default: throw new Error(`unknown verb "${verb}". Verbs: ${VERBS.join(', ')}`);
    }
    const next = READONLY.has(verb) ? input : parseHome(h);
    return { ok: true, message, home: next, data, summary: summarize(next) };
  } catch (e: any) {
    return { ok: false, message: e?.issues ? `schema: ${e.issues.map((i: any) => `${i.path.join('.')} ${i.message}`).join('; ')}` : String(e?.message ?? e), home: input };
  }
}
export type { ValidationReport, FitReport };

/** Apply a list of commands from any agent. Stops at the first failure and says which one; everything before it is kept. */
/** Image references may name the file the user dropped ("dino-dims.png") instead of its asset id; a chat AI only knows the filenames. */
export function resolveAssetNames(h: Home, a: A): A {
  if (!h.assets.length) return a;
  const byName = (v: string) => {
    if (h.assets.some(x => x.id === v)) return v;
    const k = v.toLowerCase().replace(/^.*[\\/]/, '');
    const hit = h.assets.filter(x => (x.note ?? '').toLowerCase() === k);
    return hit.length === 1 ? hit[0].id : v; // unknown or ambiguous: leave it, the verb reports the missing asset
  };
  const walk = (x: unknown, key?: string): unknown => {
    if (typeof x === 'string') return key && ['asset', 'cutout', 'image'].includes(key) ? byName(x) : x;
    if (Array.isArray(x)) return x.map(y => walk(y, key === 'images' ? undefined : key));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, k)]));
    return x;
  };
  return walk(a) as A;
}
export function applyBatch(home: Home, commands: { verb: string; args?: Record<string, unknown> }[]): { home: Home; applied: number; failed?: { index: number; verb: string; message: string }; messages: string[] } {
  let cur = home; const messages: string[] = [];
  for (let i = 0; i < commands.length; i++) {
    const c = commands[i];
    if (!c || typeof c.verb !== 'string') return { home: cur, applied: i, failed: { index: i, verb: String(c?.verb), message: 'command has no "verb"' }, messages };
    const r = applyVerb(cur, c.verb, (c.args ?? {}) as Record<string, unknown>);
    if (!r.ok) return { home: cur, applied: i, failed: { index: i, verb: c.verb, message: r.message }, messages };
    cur = r.home; messages.push(`${c.verb}: ${r.message}`);
  }
  return { home: cur, applied: commands.length, messages };
}
/** Accepts {commands:[...]}, a bare array, or a reply that wraps the JSON in prose or a code fence. */
export function parseCommands(text: string): { commands: { verb: string; args?: Record<string, unknown> }[]; questions: string[] } {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  let j: unknown;
  try { j = JSON.parse(t); } catch {
    const a = t.search(/[\[{]/), z = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (a < 0 || z < a) throw new Error('No JSON found. Paste the assistant\'s whole reply.');
    j = JSON.parse(t.slice(a, z + 1));
  }
  const commands = Array.isArray(j) ? j : (j as { commands?: unknown }).commands;
  if (!Array.isArray(commands)) throw new Error('Expected a list of commands (an array, or {"commands":[...]}).');
  const questions = Array.isArray((j as { questions?: unknown }).questions) ? ((j as { questions: unknown[] }).questions).map(String) : [];
  return { commands: commands as { verb: string; args?: Record<string, unknown> }[], questions };
}
