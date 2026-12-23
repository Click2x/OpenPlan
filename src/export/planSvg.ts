import type { Home } from '../core';
import { closetWallQuads, fmtLen, itemBBox, itemTop, buildHome, polyToWorld, toWorld, vecToWorld, footprint, itemOf, partsOf, obstaclePoly, bbox, centroid, v, len, sub, mul, type V } from '../core';

export const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const ftin = (inches: number) => { const t = Math.round(inches); const f = Math.floor(t / 12); const i = t - f * 12; return i ? `${f}′ ${i}″` : `${f}′`; };
const clip = (t: string, n: number) => t.length > n ? t.slice(0, n - 1) + '…' : t;
const P = (p: V) => `${+p.x.toFixed(2)},${+(-p.y).toFixed(2)}`;
const path = (pts: V[]) => 'M' + pts.map(P).join('L') + 'Z';

export interface PlanSvgOptions {
  roomIds?: string[]; furniture?: boolean; items?: 'names' | 'numbers' | 'none'; dims?: boolean; roomLabels?: boolean;
  status?: Record<string, 'ok' | 'warn' | 'bad'>; background?: string; pad?: number;
  /** print to scale: 48 means 1/4 in = 1 ft (1:48). Sets physical width/height so it prints true size. */ scale?: number;
  /** fill furniture with its own colour (part or item colour) instead of neutral grey */ colors?: boolean;
  /** placement ids drawn with a dark outline */ highlight?: string[];
  /** placement id -> image drawn faintly inside the footprint. Only the comparison sheet passes these. */ images?: Record<string, PlanImage>;
  /** dimension lines across gaps (world plan coords), e.g. the tightest clearance from compare_layouts */ measure?: Measure[];
  /** product cards in a column right of the plan, each with a leader line to its piece */ cards?: PlanCard[];
  /** false when nobody said which way is north */ compass?: boolean;
}
export interface PlanCard { placement: string; title: string; sub?: string; image?: PlanImage }
const CARD_W = 104, CARD_H = 30, CARD_GAP = 5;
/** Cards for the pieces that have a product (or every piece when none do). Photos only for assets given in assets (asset id -> URI). */
export function planCards(home: Home, o: { roomIds?: string[]; assets?: Record<string, string> } = {}): PlanCard[] {
  const pls = home.placements.filter(p => !o.roomIds || o.roomIds.includes(p.room)).map(p => ({ p, it: itemOf(home, p) })).filter(x => x.it);
  const withProduct = pls.filter(x => x.it!.product);
  return (withProduct.length ? withProduct : pls).map(({ p, it }) => {
    const bb = itemBBox(it!, p.variant), hero = it!.product?.images.find(i => ['hero', 'front', 'side', 'lifestyle'].includes(i.role));
    const a = hero && home.assets.find(x => x.id === hero.asset), href = hero && o.assets?.[hero.asset];
    const r = (x: number) => Math.round(x * 10) / 10;
    return { placement: p.id, title: it!.name, sub: `${r(bb.w)} × ${r(bb.d)} × ${r(itemTop(it!, p.variant))} in`, ...(a && href && { image: { href, w: a.w, h: a.h, crop: hero!.crop } }) };
  });
}
export interface Measure { a: V; b: V; label: string; tone?: 'ok' | 'warn' | 'bad' }
const TONE = { ok: '#2f7d64', warn: '#b45309', bad: '#b91c1c' } as const;
/** A dimension line from a to b: ticks at both ends, the label in a pill at the middle. Plan SVG units (y down). */
export function measureSvg(m: Measure): string {
  const col = TONE[m.tone ?? 'warn'], A = v(m.a.x, -m.a.y), B = v(m.b.x, -m.b.y), d = len(sub(B, A));
  if (d < 0.5) return '';
  const u = mul(sub(B, A), 1 / d), n = v(-u.y, u.x), t = 2.2, mid = v((A.x + B.x) / 2, (A.y + B.y) / 2);
  const tick = (p: V) => `M${p.x + n.x * t},${p.y + n.y * t}L${p.x - n.x * t},${p.y - n.y * t}`;
  const w = m.label.length * 3.1 + 5;
  // a gap narrower than its label gets the label beside the line, not over it
  if (d < w + 4) { const k = Math.abs(n.x) * (w / 2 + 2) + Math.abs(n.y) * 6.5, s = n.y > 0 || (n.y === 0 && n.x > 0) ? -1 : 1; mid.x += n.x * k * s; mid.y += n.y * k * s; }
  return `<g class="measure"><path d="M${A.x},${A.y}L${B.x},${B.y}${tick(A)}${tick(B)}" stroke="${col}" stroke-width=".9" fill="none"/>`
    + `<rect x="${mid.x - w / 2}" y="${mid.y - 4.2}" width="${w}" height="8.4" rx="4.2" fill="#fff" stroke="${col}" stroke-width=".6"/>`
    + `<text x="${mid.x}" y="${mid.y + 2.1}" text-anchor="middle" font-size="5.8" font-weight="700" fill="${col}">${esc(m.label)}</text></g>`;
}
/** An image (usually a data: URI) with its pixel size and an optional crop in 0..1 fractions. */
export interface PlanImage { href: string; w: number; h: number; crop?: { x: number; y: number; w: number; h: number } }
/** The image as an SVG fragment filling the box (x, y, w, h), cropped and centred. */
export function imageSvg(im: PlanImage, x: number, y: number, w: number, h: number, fit: 'slice' | 'meet', extra = '') {
  const c = im.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${+(c.x * im.w).toFixed(1)} ${+(c.y * im.h).toFixed(1)} ${+(c.w * im.w).toFixed(1)} ${+(c.h * im.h).toFixed(1)}" preserveAspectRatio="xMidYMid ${fit}"${extra}><image href="${esc(im.href)}" width="${im.w}" height="${im.h}"/></svg>`;
}
export interface PlanSvg { svg: string; viewBox: string; numbering: { n: number; placement: string }[] }

/** Vector plan used by the sheets and the SVG export. Pure string output, no DOM. */
export function planSvg(home: Home, o: PlanSvgOptions = {}): PlanSvg {
  const hg = buildHome(home), pad = o.pad ?? 36, sys = home.display ?? 'imperial', L = (x: number) => fmtLen(x, sys);
  const rooms = hg.rooms.filter(r => !o.roomIds || o.roomIds.includes(r.room.id));
  const all = rooms.flatMap(r => polyToWorld(hg, r.room.id, r.poly));
  const b = bbox(all.length ? all : [v(0, 0), v(100, 100)]);
  const out: string[] = [], numbering: PlanSvg['numbering'] = [];
  const STATUS = { ok: '#6fae9b', warn: '#e8b24a', bad: '#d6564e' };
  for (const rg of rooms) if (rg.room.kind !== 'closet') out.push(`<path d="${path(polyToWorld(hg, rg.room.id, rg.poly))}" fill="none" stroke="#2b2924" stroke-width="${rg.thickness * 2}"/>`);
  for (const rg of rooms) {
    const w = polyToWorld(hg, rg.room.id, rg.poly), c = centroid(w), bb = bbox(rg.poly);
    out.push(`<path d="${path(w)}" fill="#fbf9f3"/>`);
    if (o.roomLabels !== false) out.push(`<text x="${c.x}" y="${-c.y - 1}" text-anchor="middle" font-size="9" font-weight="600" fill="#3a372f">${esc(rg.room.name)}</text><text x="${c.x}" y="${-c.y + 9}" text-anchor="middle" font-size="7" fill="#7a7568">${L(bb.x1 - bb.x0)} × ${L(bb.y1 - bb.y0)}${rg.poly.length > 4 ? ' (irregular)' : ''}</text>`);
  }
  for (const q of closetWallQuads(hg, o.roomIds)) out.push(`<path d="${path(q)}" fill="#2b2924"/>`);
  for (const op of hg.openings.filter(x => rooms.some(r => r.room.id === x.room))) {
    const rg = hg.byId.get(op.room)!, a = toWorld(hg, op.room, op.a), c = toWorld(hg, op.room, op.b), n = vecToWorld(hg, op.room, op.nOut), t = rg.thickness;
    const A = v(a.x + n.x * t / 2, a.y + n.y * t / 2), B = v(c.x + n.x * t / 2, c.y + n.y * t / 2);
    out.push(`<line x1="${A.x}" y1="${-A.y}" x2="${B.x}" y2="${-B.y}" stroke="${op.op.kind === 'window' ? '#bcd9e8' : '#fbf9f3'}" stroke-width="${t + 0.6}"/>`);
    if (op.swingPoly && op.swingsIn) out.push(`<path d="${path(polyToWorld(hg, op.room, op.swingPoly))}" fill="none" stroke="#9a9484" stroke-width=".5" stroke-dasharray="2 1.5"/>`);
  }
  if (o.furniture) {
    for (const rg of rooms) for (const ob of rg.room.obstacles) out.push(`<path d="${path(polyToWorld(hg, rg.room.id, obstaclePoly(ob)))}" fill="#e8b4ae" stroke="#b6342d" stroke-width=".4"/>`);
    let n = 0;
    for (const pl of home.placements) {
      const it = itemOf(home, pl); if (!it || !rooms.some(r => r.room.id === pl.room)) continue;
      const parts = footprint(it, pl).map(q => polyToWorld(hg, pl.room, q)), c = centroid(parts.flat());
      const src = partsOf(it, pl.variant), hl = o.highlight?.includes(pl.id);
      parts.forEach((q, k) => {
        const fill = o.status ? STATUS[o.status[pl.id] ?? 'ok'] : o.colors ? (src[k]?.color ?? it.color ?? '#c9c2b0') : '#d9d3c4';
        out.push(`<path d="${path(q)}" fill="${fill}" fill-opacity="${o.status ? 0.75 : o.colors ? 0.55 : 1}" stroke="${hl ? '#26241f' : '#6b6757'}" stroke-width="${hl ? 1.2 : 0.5}"/>`);
      });
      const img = o.images?.[pl.id];
      if (img) {
        const bb = bbox(parts.flat()), id = `clip_${pl.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        out.push(`<clipPath id="${id}">${parts.map(q => `<path d="${path(q)}"/>`).join('')}</clipPath><g opacity=".35" clip-path="url(#${id})">${imageSvg(img, bb.x0, -bb.y1, bb.x1 - bb.x0, bb.y1 - bb.y0, 'slice')}</g>`);
      }
      if (o.items === 'numbers') { n++; numbering.push({ n, placement: pl.id }); out.push(`<circle cx="${c.x}" cy="${-c.y}" r="5.5" fill="#26241f"/><text x="${c.x}" y="${-c.y + 2.4}" text-anchor="middle" font-size="7" font-weight="700" fill="#fff">${n}</text>`); }
      else if (o.items !== 'none') out.push(`<text x="${c.x}" y="${-c.y + 2}" text-anchor="middle" font-size="5.5" fill="#3a372f">${esc(it.name)}</text>`);
    }
  }
  if (o.dims !== false) for (const rg of rooms) for (const e of rg.edges) {
    if (e.len < 30) continue;
    const a = toWorld(hg, rg.room.id, e.a), c = toWorld(hg, rg.room.id, e.b), n = vecToWorld(hg, rg.room.id, e.nIn);
    const m = v((a.x + c.x) / 2 - n.x * (rg.thickness + 6), (a.y + c.y) / 2 - n.y * (rg.thickness + 6));
    out.push(`<text x="${m.x}" y="${-m.y + 2}" text-anchor="middle" font-size="5.5" fill="${e.conf < 0.8 ? '#b9780a' : '#8c8672'}">${L(e.len)}${e.conf < 0.8 ? '*' : ''}</text>`);
  }
  for (const m of o.measure ?? []) out.push(measureSvg(m));
  // cards stacked in the order their pieces sit from top to bottom, so leader lines do not cross
  const cards = (o.cards ?? []).map(cd => {
    const pl = home.placements.find(p => p.id === cd.placement), it = pl && itemOf(home, pl);
    const pts = it ? footprint(it, pl!).flatMap(q => polyToWorld(hg, pl!.room, q)) : [];
    return { cd, pts, at: pts.length ? centroid(pts) : undefined };
  }).filter(x => x.at).sort((x, y) => y.at!.y - x.at!.y);
  const cx0 = b.x1 + pad + 4, stackH = cards.length * (CARD_H + CARD_GAP) - CARD_GAP, top0 = -(b.y1 + b.y0) / 2 - stackH / 2;
  cards.forEach(({ cd, pts }, k) => {
    const y = top0 + k * (CARD_H + CARD_GAP), img = cd.image ? 26 : 0;
    // the leader leaves the piece from its edge nearest the card, clear of the name in its middle
    const anchor = v(cx0, -(y + CARD_H / 2));
    const at = pts.reduce((m, q) => len(sub(q, anchor)) < len(sub(m, anchor)) ? q : m, pts[0]);
    out.push(`<g class="plan-card"><path d="M${at!.x},${-at!.y}L${cx0},${y + CARD_H / 2}" stroke="#6b6757" stroke-width=".5" fill="none"/><circle cx="${at!.x}" cy="${-at!.y}" r="1.4" fill="#26241f"/>`
      + `<rect x="${cx0}" y="${y}" width="${CARD_W}" height="${CARD_H}" rx="3" fill="#fff" stroke="#c9c2b0" stroke-width=".6"/>`
      + (cd.image ? imageSvg(cd.image, cx0 + 2, y + 2, 26, 26, 'meet') : '')
      + `<text x="${cx0 + 4 + img}" y="${y + 12}" font-size="6.2" font-weight="700" fill="#26241f">${esc(clip(cd.title, cd.image ? 22 : 30))}</text>`
      + (cd.sub ? `<text x="${cx0 + 4 + img}" y="${y + 21}" font-size="5.2" fill="#6b6757">${esc(cd.sub)}</text>` : '') + '</g>');
  });
  const extra = cards.length ? CARD_W + 8 : 0;
  const sx = b.x0 - pad + 8, sy = -(b.y0 - pad + 10);
  out.push(`<path d="M${sx},${sy}h${sys === 'metric' ? 39.37 : 60}" stroke="#2b2924" stroke-width="1.5"/><text x="${sx}" y="${sy - 3}" font-size="6" fill="#2b2924">${sys === 'metric' ? '1 m' : '5′'}</text>`);
  const nAng = (home.north ?? 90) - 90;
  // tight crops (comparison sheet) have no room above the plan: put the arrow in the right margin instead of on the wall
  const [nx, ny] = pad >= 30 ? [b.x1 + pad - 14, -(b.y1 + pad - 16)] : [b.x1 + pad / 2 + 1, -b.y1 + 14];
  if (o.compass !== false) out.push(`<g transform="translate(${nx} ${ny}) rotate(${-nAng})"><path d="M0,-9L4,5L0,2L-4,5Z" fill="#2b2924"/><text y="-12" text-anchor="middle" font-size="7" font-weight="700">N</text></g>`);
  const vw = b.x1 - b.x0 + pad * 2 + extra, vh = Math.max(b.y1 - b.y0 + pad * 2, stackH + 10), vy = Math.min(-(b.y1 + pad), top0 - 5);
  const viewBox = `${b.x0 - pad} ${vy} ${vw} ${vh}`;
  const bg = o.background ? `<rect x="${b.x0 - pad}" y="${vy}" width="${vw}" height="${vh}" fill="${o.background}"/>` : '';
  const phys = o.scale && o.scale > 0 ? ` width="${+(vw / o.scale).toFixed(3)}in" height="${+(vh / o.scale).toFixed(3)}in"` : '';
  return { svg: `<svg viewBox="${viewBox}"${phys} xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif">${bg}${out.join('')}</svg>`, viewBox, numbering };
}
