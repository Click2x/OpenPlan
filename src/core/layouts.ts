// Layouts: saved furniture arrangements in one home, so options can be compared and re-checked after any correction.
// home.placements is always the arrangement being edited; activeLayout says which saved layout it belongs to.
import { z } from 'zod';
import type { Home } from './schema';
import { buildHome, footprint, itemOf, partsOf, weakEdges } from './build';
import { computeFit, type FitStandard } from './fit';
import { polyArea, type V } from './geom';
import { View } from './schema';

export const SAVE_LAYOUT = z.object({ id: z.string(), name: z.string().optional(), note: z.string().optional() });
export const USE_LAYOUT = z.object({ id: z.string() });
export const REMOVE_LAYOUT = z.object({ id: z.string() });
export const COMPARE_LAYOUTS = z.object({ layouts: z.array(z.string()).optional().describe('default: all saved layouts'), room: z.string().optional(), standard: z.enum(['standard', 'accessible']).optional() });
export const ADD_VIEW = View;

/** The home with a saved layout's furniture in place (the active one if id is omitted). */
export function withLayout(h: Home, id?: string): Home {
  if (!id || id === h.activeLayout) return h;
  const l = h.layouts.find(x => x.id === id); if (!l) throw new Error(`no layout ${id}. Layouts: ${h.layouts.map(x => x.id).join(', ') || '(none saved)'}`);
  return { ...h, placements: structuredClone(l.placements), activeLayout: id };
}

export function saveLayout(h: Home, a: z.infer<typeof SAVE_LAYOUT>): string {
  const prev = h.layouts.find(x => x.id === a.id);
  const l = { id: a.id, name: a.name ?? prev?.name ?? a.id, ...(a.note ?? prev?.note ? { note: a.note ?? prev?.note } : {}), placements: structuredClone(h.placements) };
  h.layouts = prev ? h.layouts.map(x => (x.id === a.id ? l : x)) : [...h.layouts, l];
  h.activeLayout = a.id;
  return `${prev ? 'updated' : 'saved'} layout ${a.id} (${h.placements.length} piece(s)); it is now the one being edited`;
}

/** Switch arrangements. Changes made since the last save go back into the layout being left, so nothing is lost. */
export function useLayout(h: Home, a: z.infer<typeof USE_LAYOUT>): string {
  const l = h.layouts.find(x => x.id === a.id); if (!l) throw new Error(`no layout ${a.id}. Layouts: ${h.layouts.map(x => x.id).join(', ') || '(none saved)'}`);
  let kept = '';
  if (h.activeLayout && h.activeLayout !== a.id) {
    const cur = h.layouts.find(x => x.id === h.activeLayout);
    if (cur && JSON.stringify(cur.placements) !== JSON.stringify(h.placements)) { cur.placements = structuredClone(h.placements); kept = ` (your changes were kept in ${cur.id})`; }
  } else if (!h.activeLayout && h.placements.length && !h.layouts.some(x => JSON.stringify(x.placements) === JSON.stringify(h.placements))) {
    throw new Error('the current arrangement is not saved; save_layout it first (or it would be lost)');
  }
  h.placements = structuredClone(l.placements); h.activeLayout = a.id;
  return `using layout ${a.id}: ${l.name}${kept}`;
}

export function removeLayout(h: Home, a: z.infer<typeof REMOVE_LAYOUT>): string {
  if (!h.layouts.some(x => x.id === a.id)) throw new Error(`no layout ${a.id}`);
  h.layouts = h.layouts.filter(x => x.id !== a.id);
  if (h.activeLayout === a.id) delete h.activeLayout;
  return `removed layout ${a.id}${h.activeLayout ? '' : '; the current arrangement is unsaved'}`;
}

export interface LayoutSummary {
  id: string; name: string;
  pieces: { placement: string; item: string; name: string; room: string; status: string; issues: string[] }[];
  /** Narrowest gap that matters: walkways between doors, and gaps between pieces or a piece and a wall that are too small to walk. Inches. */
  tightest?: { inches: number; what: string; /** the two ends of the gap, world plan coords */ span?: [V, V] };
  walkways: { from: string; to: string; width: number }[];
  doorPassage: { item: string; fits: boolean; door?: string; margin?: number }[];
  floorUsedPct?: number;
  problems: number; warnings: number;
  /** Every fit issue counted above (and info notes), for the room and its pieces. */
  issues: { severity: 'bad' | 'warn' | 'info'; code: string; message: string }[];
  /** Numbers the verdicts rest on that are not measured. */
  unverified: string[];
}

/** Walkways and the narrowest gap that matters in one room (or the whole home): walkways between doors, and gaps
 *  between pieces, or a piece and a wall, too small to walk. The gap carries its two ends for a dimension line. */
export function gapsIn(home: Home, fit: ReturnType<typeof computeFit>, room?: string, pids: string[] = home.placements.filter(p => !room || p.room === room).map(p => p.id)) {
  const inRoom = (r: string) => !room || r === room;
  const doorName = (rm: string, id: string) => { const op = home.rooms.find(r => r.id === rm)?.openings.find(o => o.id === id); return op?.label ?? id; };
  const walkways = fit.walkways.filter(w => inRoom(w.room)).map(w => ({ from: doorName(w.room, w.from), to: doorName(w.room, w.to), width: Math.round(w.width * 10) / 10, span: w.span }));
  const gaps = fit.issues.filter(i => ['narrow-gap', 'walkway-narrow', 'access-narrow'].includes(i.code) && i.margin !== undefined && (!room || i.subjects.some(s => s === room || pids.includes(s))));
  const cands = [...walkways.map(w => ({ inches: w.width, what: `walkway ${w.from} → ${w.to}`, span: w.span })), ...gaps.map(i => ({ inches: Math.round(i.margin! * 10) / 10, what: i.message, span: i.span }))];
  return { walkways, tightest: cands.sort((x, y) => x.inches - y.inches)[0] as { inches: number; what: string; span?: [V, V] } | undefined };
}
/** Colour for a clearance: red under 18 in, amber under 24 in, green above. */
export const gapTone = (inches: number): 'ok' | 'warn' | 'bad' => inches < 18 ? 'bad' : inches < 24 ? 'warn' : 'ok';

export function compareLayouts(h: Home, a: z.infer<typeof COMPARE_LAYOUTS>): LayoutSummary[] {
  const ids = a.layouts ?? h.layouts.map(x => x.id);
  if (!ids.length) throw new Error('no layouts saved yet; save_layout each arrangement first');
  return ids.map(id => {
    const home = withLayout(h, id), hg = buildHome(home), fit = computeFit(home, hg, { standard: a.standard as FitStandard | undefined });
    const inRoom = (r: string) => !a.room || r === a.room;
    const pls = home.placements.filter(p => inRoom(p.room));
    const pieces = pls.map(p => { const it = itemOf(home, p); const r = fit.placements[p.id]; return { placement: p.id, item: p.item, name: it?.name ?? p.item, room: p.room, status: r?.status ?? 'ok', issues: (r?.issues ?? []).map(i => i.message) }; });
    const { walkways, tightest } = gapsIn(home, fit, a.room, pls.map(p => p.id));
    const doorPassage = fit.passage.filter(p => pls.some(q => q.id === p.placement)).map(p => ({ item: p.item, fits: p.fits, door: p.tightest?.door, margin: p.tightest?.margin }));
    let floorUsedPct: number | undefined;
    if (a.room) { const rg = hg.byId.get(a.room); if (rg) floorUsedPct = Math.round((pls.reduce((s, p) => { const it = itemOf(home, p); return s + (it ? footprint(it, p).reduce((t, q) => t + Math.abs(polyArea(q)), 0) : 0); }, 0) / rg.area) * 1000) / 10; }
    const unverified: string[] = [];
    for (const p of pls) { const it = itemOf(home, p); if (!it) continue;
      for (const q of partsOf(it, p.variant)) if (q.source && ['derived', 'photo', 'default'].includes(q.source.src)) unverified.push(`${it.name} ${q.name ?? 'part'}: ${q.source.src}${q.source.note ? ` (${q.source.note})` : ''}`);
      if (it.source && (it.source.conf ?? 1) < 1 && !it.parts.some(q => q.source)) unverified.push(`${it.name}: ${it.source.src} dimensions`);
      const pics = it.product?.dims.filter(d => d.src === 'listing-image') ?? [];
      if (pics.length) unverified.push(`${it.name}: ${pics.map(d => d.label).join(', ')} read off a listing picture`); }
    for (const rg of hg.rooms.filter(r => inRoom(r.room.id))) { const w = weakEdges(rg); if (w.length) unverified.push(`${rg.room.name} walls ${w.map(e => e.id).join(', ')} not measured`); }
    const issues = fit.issues.filter(i => i.subjects.some(s => pls.some(p => p.id === s)) || (a.room && i.subjects.includes(a.room)));
    return { id, name: h.layouts.find(x => x.id === id)?.name ?? id, pieces, tightest, walkways: walkways.map(({ span: _s, ...w }) => w), doorPassage, floorUsedPct, problems: issues.filter(i => i.severity === 'bad').length, warnings: issues.filter(i => i.severity === 'warn').length, issues: issues.map(i => ({ severity: i.severity as 'bad' | 'warn' | 'info', code: i.code, message: i.message })), unverified: [...new Set(unverified)] };
  });
}
