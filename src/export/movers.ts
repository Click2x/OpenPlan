// Move plan: will it fit, and what goes where. One summary page, then one page per room with numbered pieces and a tick-box list for the crew.
import type { Home } from '../core';
import { buildHome, computeFit, itemBBox, itemOf, validateHome } from '../core';
import { planSvg, esc } from './planSvg';

export interface MoverOptions { title?: string; address?: string; preparedBy?: string }
export function buildMoverSheetHtml(home: Home, opts: MoverOptions = {}): string {
  const hg = buildHome(home), fit = computeFit(home, hg), vr = validateHome(home, hg);
  const title = opts.title ?? `${home.name}: move plan`;
  const entry = home.entry && hg.openings.find(o => o.room === home.entry!.room && o.op.id === home.entry!.opening);
  const verdict = (id: string) => { const p = fit.passage.find(x => x.placement === id); if (!p) return ['—', 'n/a']; if (!p.fits) return ['✗ Will not fit as is', 'bad']; if (p.tightest && p.tightest.margin < 1) return ['⚠ Tight', 'warn']; return ['✓ Fits', 'ok']; };
  const rows = home.placements.flatMap(pl => { const it = itemOf(home, pl); if (!it) return []; const bb = itemBBox(it, pl.variant), p = fit.passage.find(x => x.placement === pl.id), [vt, cls] = verdict(pl.id);
    return [`<tr><td>${esc(it.name)}${pl.variant ? ` <small>(${esc(pl.variant)})</small>` : ''}</td><td>${bb.w} × ${bb.d} × ${it.height}</td><td>${esc(hg.byId.get(pl.room)?.room.name ?? pl.room)}</td><td>${p ? esc(p.route.join(' → ')) : '—'}</td><td>${p?.tightest ? `${esc(p.tightest.door)}: ${p.tightest.clear} in clear, ${p.tightest.margin >= 0 ? '+' : ''}${p.tightest.margin} in` : '—'}</td><td class="${cls}">${vt}</td></tr>`]; });
  const roomPages = hg.rooms.map(rg => {
    const here = home.placements.filter(p => p.room === rg.room.id && itemOf(home, p));
    const plan = planSvg(home, { roomIds: [rg.room.id], furniture: true, items: 'numbers', roomLabels: false, dims: true, pad: 30 });
    const issues = [...new Set(here.flatMap(p => (fit.placements[p.id]?.issues ?? []).filter(i => i.severity === 'warn' || i.severity === 'bad').map(i => i.message)))];
    const door = rg.room.openings.filter(o => o.kind === 'door').map(o => `${esc(o.label ?? o.id)} (${o.width.toString().replace(/\D*(\d+\.?\d*).*/, '$1')} in)`);
    void door;
    return `<section class="page"><h2>${esc(rg.room.name)}</h2><div class="plan">${plan.svg}</div>
      <table><thead><tr><th></th><th>#</th><th>Item</th><th>Size (W × D × H in)</th><th>Note</th></tr></thead><tbody>${plan.numbering.map(nm => { const pl = home.placements.find(p => p.id === nm.placement)!, it = itemOf(home, pl)!, bb = itemBBox(it, pl.variant);
        return `<tr><td class="box">☐</td><td>${nm.n}</td><td>${esc(it.name)}</td><td>${bb.w} × ${bb.d} × ${it.height}</td><td>${pl.rot ? `turned ${pl.rot}° · ` : ''}${pl.flip ? 'mirrored · ' : ''}${esc(it.source?.note ?? '')}</td></tr>`; }).join('') || '<tr><td colspan="5"><em>Nothing placed here yet.</em></td></tr>'}</tbody></table>
      ${issues.length ? `<div class="warn"><b>Watch for:</b><ul>${issues.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>` : ''}</section>`;
  }).join('');
  const route = entry ? `Front door: <b>${esc(entry.op.label ?? entry.op.id)}</b>, ${entry.width} in wide (${(entry.width - 1.75).toFixed(1)} in clear).` : 'No front door set. Door checks use each room’s own doors.';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: Letter; margin: .5in } * { box-sizing: border-box } body { font: 11px/1.4 -apple-system, Segoe UI, Helvetica, Arial, sans-serif; color: #26241f; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact }
h1 { font-size: 20px; margin: 0 } h2 { font-size: 16px; margin: 0 0 8px } .sub { color: #7a7568; margin: 2px 0 12px } .page { break-before: page }
table { border-collapse: collapse; width: 100%; margin-top: 10px } th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #e3ded0; vertical-align: top } th { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #7a7568 }
td.ok { color: #2a7a64; font-weight: 600 } td.warn { color: #b9780a; font-weight: 600 } td.bad { color: #b6342d; font-weight: 600 } td.box { font-size: 14px; width: 18px }
.plan { border: 1px solid #d6d0c2; border-radius: 6px; background: #ece8de; padding: 6px } svg { width: 100%; height: auto; max-height: 4.6in; display: block }
.warn { margin-top: 10px; padding: 8px 10px; background: #fff6e0; border-radius: 6px } .warn ul { margin: 4px 0 0 16px; padding: 0 } .fine { color: #7a7568; font-size: 9.5px; margin-top: 12px }
</style></head><body>
<h1>${esc(title)}</h1><div class="sub">${opts.address ? esc(opts.address) + ' · ' : ''}${opts.preparedBy ? 'Prepared by ' + esc(opts.preparedBy) + ' · ' : ''}${hg.rooms.length} rooms · ${home.placements.length} pieces placed</div>
<p>${route}</p>
<h2>Will it fit?</h2>
<table><thead><tr><th>Item</th><th>W × D × H in</th><th>Goes to</th><th>Route</th><th>Tightest door</th><th>Verdict</th></tr></thead><tbody>${rows.join('') || '<tr><td colspan="6"><em>No furniture placed yet.</em></td></tr>'}</tbody></table>
<p class="fine">The door test is conservative: it compares each piece’s two smallest sides with the clear door width (door width minus 1.75 in for the open leaf) and a height of ${80} in unless measured. It ignores tilting, taking doors off hinges, and turns in tight corners. ${vr.questions.length ? `${vr.questions.length} measurements are still open, so treat margins under 1 in as a coin flip.` : ''}</p>
${roomPages}</body></html>`;
}
