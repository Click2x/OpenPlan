// Comparison sheet: saved layouts side by side, one column each, with product cards, a room plan, renders,
// the verdicts from compare_layouts and what is still unverified. One self-contained printable HTML page.
// Pure: product images and renders arrive as data: URIs from the caller (node/tools.ts); without them the sheet
// still works, with plans and verdicts only. No geometry is computed here beyond what core returns.
import type { Home, Item, SrcT, LayoutSummary } from '../core';
import { compareLayouts, withLayout, itemOf, itemBBox, itemTop, partsOf, val, gapTone } from '../core';
import { planSvg, esc, imageSvg, type PlanImage } from './planSvg';

export interface ComparisonOptions {
  layouts?: string[]; room?: string; title?: string; preparedBy?: string; date?: string;
  /** asset id -> data: URI (product photos). Only these images appear; nothing is fetched. */
  assets?: Record<string, string>;
  /** layout id -> rendered views (data: URIs) */
  renders?: Record<string, { label: string; src: string }[]>;
}

const BADGE: Record<SrcT, [string, string]> = {
  measured: ['measured', 'ok'], user: ['given', 'ok'], 'sketch-label': ['sketch', 'ok'], listing: ['listing', 'info'], 'listing-image': ['listing picture', 'info'],
  'listing-api': ['retailer data', 'info'], derived: ['worked out', 'warn'], photo: ['estimate', 'warn'], default: ['typical size', 'warn'],
};
const badge = (s: SrcT) => `<span class="b ${BADGE[s][1]}">${BADGE[s][0]}</span>`;

/** Rooms whose furniture differs between the layouts: the room a comparison is about. */
export function changedRooms(home: Home, ids: string[]): string[] {
  const key = (id: string) => withLayout(home, id).placements;
  const rooms = new Set<string>();
  const all = ids.map(key);
  for (const r of new Set(all.flat().map(p => p.room))) {
    const sig = all.map(ps => JSON.stringify(ps.filter(p => p.room === r).map(p => [p.item, p.x, p.y, p.rot, p.flip, p.variant]).sort()));
    if (new Set(sig).size > 1) rooms.add(r);
  }
  return [...rooms];
}

export function buildComparisonHtml(home: Home, o: ComparisonOptions = {}): string {
  const ids = o.layouts ?? home.layouts.map(l => l.id);
  if (!ids.length) throw new Error('no layouts saved; save_layout each option first');
  const room = o.room ?? (changedRooms(home, ids).length === 1 ? changedRooms(home, ids)[0] : undefined);
  const rows = compareLayouts(home, { layouts: ids, ...(room && { room }) });
  const sys = home.display ?? 'imperial';
  /** furniture and clearance sizes read better as plain inches (or cm) than feet-and-inches */
  const I = (x: number) => sys === 'metric' ? `${+(x * 2.54).toFixed(1)} cm` : `${+x.toFixed(1)} in`;
  const roomName = room ? home.rooms.find(r => r.id === room)?.name ?? room : 'the home';
  const title = o.title ?? `${roomName}: ${rows.length} options`;
  const heroOf = (it: Item) => it.product?.images.find(i => ['hero', 'front', 'lifestyle', 'side'].includes(i.role)) ?? it.product?.images[0];
  /** the hero photo, cropped as set_product_image recorded it (listing screenshots are mostly phone chrome otherwise) */
  const photoOf = (it: Item): PlanImage | undefined => {
    const hero = heroOf(it), href = hero && o.assets?.[hero.asset], a = hero && home.assets.find(x => x.id === hero.asset);
    return href && a ? { href, w: a.w, h: a.h, crop: hero.crop } : undefined;
  };

  const SEV = { bad: 0, warn: 1, info: 2 } as const;
  const verdict = (r: LayoutSummary) => r.problems ? ['bad', `${r.problems} problem${r.problems > 1 ? 's' : ''}`] : r.warnings ? ['warn', `Fits, ${r.warnings} warning${r.warnings > 1 ? 's' : ''}`] : ['ok', 'Fits, no warnings'];

  const column = (r: LayoutSummary) => {
    const h = withLayout(home, r.id), lay = home.layouts.find(l => l.id === r.id);
    const inRoom = h.placements.filter(p => !room || p.room === room);
    const images: Record<string, PlanImage> = {};
    // only a product photo goes inside a footprint; a size diagram stays on the card
    for (const p of inRoom) { const it = itemOf(h, p), ph = it && it.product?.images.some(i => i.role !== 'dimensions') && heroOf(it)?.role !== 'dimensions' ? photoOf(it) : undefined; if (ph) images[p.id] = ph; }
    const plan = planSvg(h, { roomIds: room ? [room] : undefined, furniture: true, colors: true, items: 'names', dims: true, pad: 14, highlight: inRoom.map(p => p.id), images,
      measure: r.tightest?.span ? [{ a: r.tightest.span[0], b: r.tightest.span[1], label: I(r.tightest.inches), tone: gapTone(r.tightest.inches) }] : [] }).svg;
    const [cls, word] = verdict(r);
    const renders = (o.renders?.[r.id] ?? []).map(x => `<figure><img src="${esc(x.src)}" alt=""><figcaption>${esc(x.label)}</figcaption></figure>`).join('');
    const cards = inRoom.map(p => {
      const it = itemOf(h, p); if (!it) return '';
      const bb = itemBBox(it, p.variant), pr = it.product, img = photoOf(it);
      const status = r.pieces.find(x => x.placement === p.id)?.status ?? 'ok';
      const dims = pr?.dims.length
        ? `<ul class="dims">${pr.dims.map(d => `<li>${esc(d.label)}: <b>${I(d.v)}</b> ${badge(d.src)}${d.quote ? ` <q>${esc(d.quote)}</q>` : ''}</li>`).join('')}</ul>`
        : `<div class="dims">${I(bb.w)} × ${I(bb.d)} × ${I(itemTop(it, p.variant))} ${it.source ? badge(it.source.src) : ''}</div>`;
      const parts = partsOf(it, p.variant).filter(q => q.source && ['derived', 'photo', 'default'].includes(q.source.src));
      return `<div class="card ${status}">${img ? `<svg class="hero" viewBox="0 0 100 100">${imageSvg(img, 0, 0, 100, 100, 'meet')}</svg>` : ''}<div class="ct">
<div class="nm">${esc(it.name)}</div>${pr?.title ? `<div class="pt">${esc(pr.title)}</div>` : ''}
<div class="meta">${[pr?.retailer, pr?.price && `${pr.price.currency === 'USD' ? '$' : pr.price.currency + ' '}${pr.price.v.toFixed(2)} (${esc(pr.price.asOf)})`].filter(Boolean).map(x => esc(String(x))).join(' · ')}${pr?.url ? ` · <a href="${esc(pr.url)}">listing</a>` : ''}</div>
${dims}${parts.map(q => `<div class="est">${esc(q.name ?? 'part')}: ${I(q.w)} × ${I(q.d)} × ${I(val(q.h) ?? it.height)} ${badge(q.source!.src)}${q.source!.note ? ` <small>${esc(q.source!.note)}</small>` : ''}</div>`).join('')}
</div></div>`;
    }).join('');
    const seen = new Set<string>(), issues = r.issues.filter(i => !seen.has(i.message) && !!seen.add(i.message)).sort((a, b) => SEV[a.severity] - SEV[b.severity]);
    const facts = [
      r.tightest && ['Tightest', `${I(r.tightest.inches)} <small>${esc(r.tightest.what)}</small>`],
      r.floorUsedPct !== undefined && ['Floor used', `${r.floorUsedPct}%`],
      ...r.walkways.map(w => ['Walkway', `${I(w.width)} <small>${esc(w.from)} → ${esc(w.to)}</small>`]),
      ...r.doorPassage.map(d => ['Gets in?', `${d.fits ? 'yes' : '<b>no</b>'}${d.door ? ` <small>${esc(d.door)}, ${d.margin! >= 0 ? '+' : ''}${I(d.margin!)}</small>` : ''}`]),
    ].filter(Boolean) as [string, string][];
    return `<section class="col"><h2>${esc(r.name)}</h2>${lay?.note ? `<div class="note">${esc(lay.note)}</div>` : ''}
<div class="verdict ${cls}">${word}</div>
${renders}<div class="plan">${plan}</div>
<table class="facts">${facts.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
${issues.length ? `<ul class="issues">${issues.map(i => `<li class="${i.severity}">${esc(i.message)}</li>`).join('')}</ul>` : ''}
<h3>Pieces</h3>${cards}
${r.unverified.length ? `<h3>Not verified yet</h3><ul class="unv">${r.unverified.map(u => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
</section>`;
  };

  const hasImages = !!o.assets && Object.keys(o.assets).length > 0;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: Letter landscape; margin: .4in } * { box-sizing: border-box }
body { font: 10.5px/1.4 -apple-system, Segoe UI, Helvetica, Arial, sans-serif; color: #26241f; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; background: #fff }
header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #26241f; padding-bottom: 4px; margin-bottom: 10px }
h1 { font-size: 18px; margin: 0 } .sub { color: #7a7568 }
main { display: grid; grid-template-columns: repeat(${rows.length}, minmax(0, 1fr)); gap: 14px }
.col { break-inside: avoid } h2 { font-size: 14px; margin: 0 0 2px } h3 { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: #7a7568; margin: 10px 0 4px }
.note { color: #7a7568; margin-bottom: 4px } .verdict { display: inline-block; font-weight: 700; padding: 2px 8px; border-radius: 10px; margin: 2px 0 6px }
.verdict.ok { background: #dcefe6; color: #1f6b4f } .verdict.warn { background: #fbecc9; color: #8a5a00 } .verdict.bad { background: #f6d6d3; color: #8f241d }
figure { margin: 0 0 6px } figure img { width: 100%; border-radius: 6px; display: block } figcaption { color: #7a7568; font-size: 9px }
.plan { border: 1px solid #e3ded0; border-radius: 6px; background: #f4f1ea; padding: 4px } .plan svg { width: 100%; height: auto; max-height: 2.6in; display: block }
table.facts { border-collapse: collapse; width: 100%; margin-top: 6px } .facts th { text-align: left; color: #7a7568; font-weight: 500; width: 28%; vertical-align: top; padding: 2px 4px 2px 0 } .facts td { padding: 2px 0 } small { color: #7a7568 }
ul { margin: 4px 0; padding-left: 14px } .issues li.bad { color: #8f241d; font-weight: 600 } .issues li.warn { color: #8a5a00 } .issues li.info { color: #9a9484; font-size: 9.5px } .unv li { color: #7a7568 }
.card { display: flex; gap: 8px; border: 1px solid #e3ded0; border-left-width: 4px; border-radius: 6px; padding: 6px; margin-bottom: 6px; break-inside: avoid }
.card.ok { border-left-color: #6fae9b } .card.warn { border-left-color: #e8b24a } .card.bad { border-left-color: #d6564e }
.card .hero { width: 74px; height: 74px; background: #fff; border-radius: 4px; flex: none } .ct { min-width: 0 }
.nm { font-weight: 700 } .pt { color: #4a473e; font-size: 9.5px } .meta { color: #7a7568; font-size: 9.5px } .dims { margin: 3px 0 0; padding-left: 12px } .dims li { margin: 0 }
q { color: #7a7568; font-size: 9px; font-style: italic; quotes: none } q::before { content: '· ' } .est { font-size: 9.5px; margin-top: 2px }
.b { font-size: 8.5px; padding: 0 5px; border-radius: 8px; white-space: nowrap } .b.ok { background: #dcefe6; color: #1f6b4f } .b.info { background: #e3ecf6; color: #2c5383 } .b.warn { background: #fbecc9; color: #8a5a00 }
footer { margin-top: 12px; color: #7a7568; font-size: 9px; border-top: 1px solid #e3ded0; padding-top: 4px }
</style></head><body>
<header><h1>${esc(title)}</h1><div class="sub">${esc(home.name)}${o.preparedBy ? ` · prepared by ${esc(o.preparedBy)}` : ''}${o.date ? ` · ${esc(o.date)}` : ''}</div></header>
<main>${rows.map(column).join('')}</main>
<footer>Checked by OpenPlan from the measurements and listings in this home file. Listing dimensions are as published and treated as 80% certain; sizes marked “worked out” or “estimate” are not on the listing. Clearances ignore baseboards and trim.${hasImages ? ' Product images belong to their owners. Personal use only, not for publication.' : ''}</footer>
</body></html>`;
}
