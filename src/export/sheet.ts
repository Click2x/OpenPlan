// Realtor sheet: one self-contained printable HTML page (inline CSS + SVG, zero network).
// Sanitised by default: no furniture, no source photos, no annotations, no address unless the caller passes one.
import type { Home } from '../core';
import { buildHome, validateHome, bbox, fmtLen } from '../core';
import { planSvg, esc, ftin } from './planSvg';

export interface SheetOptions { furniture?: boolean; address?: string; title?: string; preparedBy?: string; dims?: boolean }
export { ftin };

export function buildSheetHtml(home: Home, opts: SheetOptions = {}): string {
  const metric = home.display === 'metric', L = (x: number) => fmtLen(x, metric ? 'metric' : 'imperial');
  const A = (sqft: number) => metric ? (sqft * 0.092903).toFixed(1) : String(Math.round(sqft)), AU = metric ? 'm²' : 'sq ft';
  const hg = buildHome(home), val = validateHome(home, hg);
  const plan = planSvg(home, { furniture: opts.furniture, items: 'names', dims: opts.dims });
  const rows = hg.rooms.map(rg => {
    const st = val.rooms.find(r => r.id === rg.room.id)!, bb = bbox(rg.poly);
    const wins = rg.room.openings.filter(o => o.kind === 'window').length, doors = rg.room.openings.filter(o => o.kind === 'door').length;
    const note = st.status === 'blocked' ? 'Outline does not close; do not rely on these numbers' : st.weakEdges.length ? 'Some dimensions estimated' : 'Dimensions checked';
    return { name: rg.room.name, size: `${L(bb.x1 - bb.x0)} × ${L(bb.y1 - bb.y0)}${rg.poly.length > 4 ? ' (irregular)' : ''}`, area: Math.abs(rg.area) / 144, ceil: rg.ceilingIsDefault ? '—' : L(rg.ceiling), wins, doors, note };
  });
  const total = rows.reduce((s, r) => s + r.area, 0);
  const title = opts.title ?? home.name;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}: floor plan</title><style>
@page { size: Letter; margin: .5in } * { box-sizing: border-box }
body { font: 11px/1.4 -apple-system, Segoe UI, Helvetica, Arial, sans-serif; color: #26241f; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact }
h1 { font-size: 20px; margin: 0 } .sub { color: #7a7568; margin: 2px 0 10px }
.plan { border: 1px solid #d6d0c2; border-radius: 6px; background: #ece8de; padding: 6px } svg { width: 100%; height: auto; max-height: 6.2in; display: block }
table { border-collapse: collapse; width: 100%; margin-top: 12px } th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #e3ded0 } th { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #7a7568 }
td.n, th.n { text-align: right } tfoot td { font-weight: 600; border-bottom: 0 }
.fine { color: #7a7568; font-size: 9.5px; margin-top: 10px } .bar { display: flex; justify-content: space-between; align-items: baseline }
</style></head><body>
<div class="bar"><h1>${esc(title)}</h1><div class="muted">${opts.preparedBy ? 'Prepared by ' + esc(opts.preparedBy) : ''}</div></div>
<div class="sub">${opts.address ? esc(opts.address) + ' · ' : ''}Floor plan · ${rows.length} room${rows.length === 1 ? '' : 's'} · about ${A(total)} ${AU}</div>
<div class="plan">${plan.svg}</div>
<table><thead><tr><th>Room</th><th>Size (W × D)</th><th class="n">${metric ? 'm²' : 'Sq ft'}</th><th class="n">Ceiling</th><th class="n">Windows</th><th class="n">Doors</th><th>Status</th></tr></thead>
<tbody>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.size}</td><td class="n">${A(r.area)}</td><td class="n">${r.ceil}</td><td class="n">${r.wins}</td><td class="n">${r.doors}</td><td>${esc(r.note)}</td></tr>`).join('')}</tbody>
<tfoot><tr><td>Total</td><td></td><td class="n">${A(total)}</td><td colspan="4"></td></tr></tfoot></table>
<p class="fine">Dimensions are interior, in feet and inches, taken from sketches and measurements and rounded to the nearest inch. Sizes marked * were estimated. Room sizes show the bounding box; square feet use the true outline. Not a survey. Verify critical measurements before purchase or construction.</p>
</body></html>`;
}
