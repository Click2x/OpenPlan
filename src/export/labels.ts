import type { Home } from '../core';
import { buildHome } from '../core';
import { planSvg, esc } from './planSvg';
import type { ExportOptions } from './index';

/** One big label per room: name, a mini plan with the room highlighted, and the exit/entry cue. Print and tape up. */
export function boxLabelsHtml(home: Home, o: ExportOptions = {}): string {
  const hg = buildHome(home);
  const pages = hg.rooms.map((rg, i) => {
    const mini = planSvg(home, { dims: false, roomLabels: false, furniture: false }).svg
      .replace('</svg>', `${highlight(home, rg.room.id)}</svg>`);
    return `<section><div class="n">${i + 1}</div><h1>${esc(rg.room.name)}</h1><div class="plan">${mini}</div>${o.title ? `<p>${esc(o.title)}</p>` : ''}</section>`;
  });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Box labels</title><style>
@page{size:letter landscape;margin:.4in}body{font-family:Helvetica,Arial,sans-serif;margin:0}
section{page-break-after:always;height:7.4in;display:flex;flex-direction:column;align-items:center;justify-content:center}
h1{font-size:96px;margin:.1em 0;text-align:center}.n{font-size:40px;border:4px solid #000;border-radius:50%;width:70px;height:70px;display:flex;align-items:center;justify-content:center;font-weight:700}
.plan svg{width:5in;height:3.4in}p{font-size:20px}</style></head><body>${pages.join('')}</body></html>`;
}
import { polyToWorld } from '../core';
function highlight(home: Home, roomId: string): string {
  const hg = buildHome(home), rg = hg.byId.get(roomId)!;
  const pts = polyToWorld(hg, roomId, rg.poly).map(p => `${+p.x.toFixed(2)},${+(-p.y).toFixed(2)}`).join('L');
  return `<path d="M${pts}Z" fill="#e8b24a" fill-opacity=".75" stroke="#000" stroke-width="2"/>`;
}
