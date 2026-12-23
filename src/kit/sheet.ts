// The room sheet: one phone-sized page, no scripts, no photos, nothing loaded from outside.
import { buildHome, footprint, itemOf, polyToWorld, toWorld, vecToWorld, weakEdges, type V } from '../core';
import { esc, planSvg } from '../export/planSvg';
import { EDGE, type Answer, type Report, type Verdict } from './check';
import type { Piece, RoomFile } from './model';

const TONE: Record<Answer, { bg: string; ink: string; tag: string }> = {
  yes: { bg: '#1f6b52', ink: '#fff', tag: 'Fits' }, catch: { bg: '#f0c26b', ink: '#2a1a3a', tag: 'Fits, with a catch' }, tight: { bg: '#f0c26b', ink: '#2a1a3a', tag: 'Too tight' },
  unsure: { bg: '#d9cfe6', ink: '#2a1a3a', tag: 'Can’t say yet' }, no: { bg: '#b3261e', ink: '#fff', tag: 'Doesn’t fit' },
};
const MARK: Record<Answer, string> = { yes: 'OK', catch: 'Note', tight: 'Tight', unsure: 'Open', no: 'No' };

/** The plan with guessed walls and guessed furniture drawn dashed. */
export function plan(vd: Verdict, r: RoomFile): string {
  const h = vd.home, hg = buildHome(h), rg = hg.rooms[0], P = (p: V) => `${+p.x.toFixed(1)},${+(-p.y).toFixed(1)}`;
  const { svg } = planSvg(h, { furniture: true, colors: true, roomLabels: false, dims: false, compass: false, pad: 26, highlight: [vd.placement] });
  const extra: string[] = [];
  for (const e of weakEdges(rg)) { const n = vecToWorld(hg, rg.room.id, e.nIn), t = rg.thickness / 2, s = (p: V) => { const w = toWorld(hg, rg.room.id, p); return P({ x: w.x - n.x * t, y: w.y - n.y * t }); }; extra.push(`<path class="guess" d="M${s(e.a)}L${s(e.b)}" stroke="#f7f4fa" stroke-width="${+(rg.thickness * 0.7).toFixed(1)}" stroke-dasharray="5 6" fill="none"/>`); }
  r.openings.forEach((o, i) => { // a window or door placed from a photo
    if ([o.fromLeft ?? o.fromRight, o.width].every(x => x!.how === 'measured')) return;
    const q = hg.openings.find(x => x.op.id === `o${i}`)!, n = vecToWorld(hg, rg.room.id, q.nOut), t = rg.thickness, [a, b] = [q.a, q.b].map(p => toWorld(hg, rg.room.id, p)), out = (p: V) => P({ x: p.x + n.x * t, y: p.y + n.y * t });
    extra.push(`<path class="guess" d="M${P(a)}L${P(b)}L${out(b)}L${out(a)}Z" stroke="#2a1a3a" stroke-width="1" stroke-dasharray="4 3" fill="none"/>`);
  });
  r.staying.forEach((s, i) => { if ([s.fromLeft ?? s.fromRight, s.width, s.depth].every(x => x!.how === 'measured')) return; const pl = h.placements.find(p => p.id === `s${i}`)!; for (const q of footprint(itemOf(h, pl)!, pl)) extra.push(`<path class="guess" d="M${polyToWorld(hg, pl.room, q).map(P).join('L')}Z" stroke="#2a1a3a" stroke-width="1.2" stroke-dasharray="4 3" fill="none"/>`); });
  // the two walls the person was asked for, labelled once each, clear of the wall itself
  const label = (id: string, x: { v: number; how: string }, turn: boolean) => {
    const e = rg.edges.find(q => q.id === id)!, n = vecToWorld(hg, rg.room.id, e.nIn), a = toWorld(hg, rg.room.id, e.a), b = toWorld(hg, rg.room.id, e.b), k = rg.thickness + 7, X = (a.x + b.x) / 2 - n.x * k, Y = -((a.y + b.y) / 2 - n.y * k);
    extra.push(`<text x="${X.toFixed(1)}" y="${Y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle"${turn ? ` transform="rotate(-90 ${X.toFixed(1)} ${Y.toFixed(1)})"` : ''} font-size="7" fill="#2a1a3a">${x.how === 'measured' ? '' : 'about '}${Math.round(x.v * 10) / 10} in</text>`);
  };
  label(EDGE.back, r.backWall, false); label(EDGE.left, r.sideWall, true);
  return svg.replace('<svg ', `<svg role="img" aria-label="Plan of ${esc(r.name)} with ${esc(vd.piece)}" `).replace(/<\/svg>$/, extra.join('') + '</svg>');
}

export function sheet(r: RoomFile, pieces: Piece[], rep: Report): string {
  const card = (vd: Verdict, i: number) => {
    const t = TONE[vd.answer], p = pieces[i];
    return `<section><header style="background:${t.bg};color:${t.ink}"><p>${esc(t.tag)}</p><h2>${esc(vd.piece)}</h2>${vd.headline.includes('Some sizes') ? `<p class="rest">${esc(vd.headline.slice(vd.headline.indexOf('Some sizes')))}</p>` : ''}<p>${p.width.v} × ${p.depth.v} × ${p.height.v} in${p.price ? ` · ${esc(p.price)}` : ''}</p></header>`
      + plan(vd, r)
      + `<ul class="checks">${vd.checks.map(c => `<li><b>${MARK[c.answer]}</b><span>${esc(c.text)}</span></li>`).join('')}</ul>`
      + (vd.guesses.length ? `<details${vd.guesses.length <= 6 ? ' open' : ''}><summary>Not measured (${vd.guesses.length})</summary><ul>${vd.guesses.map(g => `<li>${esc(g)}</li>`).join('')}</ul></details>` : '<p class="ok">Every number was measured or listed.</p>')
      + '</section>';
  };
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.name)}: will it fit?</title><style>
:root{color-scheme:light}*{box-sizing:border-box;min-width:0}body{margin:0;background:#f7f4fa;color:#2a1a3a;font:17px/1.45 system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
main{max-width:1160px;margin:auto;padding:20px 16px 40px}h1{font-size:30px;line-height:1.1;margin:8px 0 6px}h1+p{margin:0 0 20px}
.cards{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));align-items:start}
section{background:#fff;border-radius:14px;overflow:hidden;border:1px solid #ddd3e8}header{padding:16px 18px}header p{margin:0;font-weight:600}header .rest{font-weight:400;font-size:15px;order:9}h2{font-size:23px;line-height:1.15;margin:4px 0}
svg{display:block;width:100%;height:auto;max-height:420px;padding:6px 10px}.checks{list-style:none;margin:0;padding:0 18px}.checks li{display:grid;grid-template-columns:56px 1fr;gap:8px;padding:10px 0;border-top:1px solid #eae3f1}
details,.ok{margin:0;padding:12px 18px 16px;border-top:1px solid #eae3f1}summary{cursor:pointer;font-weight:600;min-height:28px}details ul{margin:6px 0 0;padding-left:20px}
.ask{background:#e3b274;border-radius:14px;padding:16px 18px;margin:0 0 20px;font-size:19px}footer{margin-top:22px;font-size:15px;color:#5d4c6e}</style></head><body><main>
<h1>${esc(r.name)}</h1><p>Dashed lines are estimates.${rep.verdicts.length > 1 ? ' Each piece was checked on its own, not together.' : ''}</p>
${rep.nextQuestion ? `<p class="ask"><b>One question:</b> ${esc(rep.nextQuestion)}</p>` : ''}<div class="cards">${rep.verdicts.map(card).join('')}</div>
<footer><p>${esc(rep.notChecked)}</p><p>Made with Before the Box, a free kit for Claude. It earns nothing when you buy.</p></footer></main></body></html>`;
}
