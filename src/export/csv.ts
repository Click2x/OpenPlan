import type { Home } from '../core';
import { buildHome, validateHome, computeFit, itemBBox, itemOf, val, meta, bbox, round } from '../core';

const cell = (x: unknown) => { const s = x === undefined || x === null ? '' : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const table = (head: string[], rows: unknown[][]) => [head, ...rows].map(r => r.map(cell).join(',')).join('\n') + '\n';

export const csvRooms = (home: Home) => { const hg = buildHome(home), vr = validateHome(home, hg);
  return table(['id', 'name', 'kind', 'width_in', 'depth_in', 'area_sqft', 'ceiling_in', 'ceiling_assumed', 'wall_thickness_in', 'windows', 'doors', 'verification', 'closure_error_in', 'unverified_edges'],
    hg.rooms.map(rg => { const b = bbox(rg.poly), st = vr.rooms.find(r => r.id === rg.room.id)!;
      return [rg.room.id, rg.room.name, rg.room.kind, round(b.x1 - b.x0), round(b.y1 - b.y0), round(Math.abs(rg.area) / 144, 10), rg.ceiling, rg.ceilingIsDefault, rg.thickness, rg.room.openings.filter(o => o.kind === 'window').length, rg.room.openings.filter(o => o.kind === 'door').length, st.status, round(st.closureErr), st.weakEdges.join(' ')]; })); };

export const csvOpenings = (home: Home) => table(['room', 'id', 'kind', 'label', 'edge', 'offset_in', 'width_in', 'sill_in', 'height_in', 'hinge', 'swing', 'faces', 'width_source', 'width_confidence'],
  home.rooms.flatMap(r => r.openings.map(o => [r.id, o.id, o.kind, o.label, o.edge, val(o.offset), val(o.width), val(o.sill), val(o.height), o.hinge, o.swing, o.faces, meta(o.width).src, meta(o.width).conf])));

/** Inventory for movers, insurers and spreadsheets: what, how big, where, and whether it fits. */
export const csvInventory = (home: Home) => { const hg = buildHome(home), fit = computeFit(home, hg);
  return table(['placement', 'item', 'room', 'width_in', 'depth_in', 'height_in', 'rotation_deg', 'flipped', 'dimension_source', 'dimension_confidence', 'fit_status', 'door_passage', 'tightest_door', 'margin_in', 'issues'],
    home.placements.map(p => { const it = itemOf(home, p); if (!it) return [p.id, p.item, p.room]; const bb = itemBBox(it, p.variant), ps = fit.passage.find(x => x.placement === p.id), r = fit.placements[p.id];
      return [p.id, it.name, hg.byId.get(p.room)?.room.name ?? p.room, bb.w, bb.d, it.height, p.rot, p.flip, it.source?.src, it.source?.conf, r?.status, ps ? (ps.fits ? 'fits' : 'will not fit') : 'not checked', ps?.tightest?.door, ps?.tightest?.margin, (r?.issues ?? []).filter(i => i.severity !== 'info').map(i => i.message).join(' | ')]; })); };

export const csvQuestions = (home: Home) => table(['impact', 'question', 'why'], validateHome(home).questions.map(q => [q.impact, q.ask, q.why]));
