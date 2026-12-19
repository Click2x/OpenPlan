// Furniture chips (name, W x D x H, fit status) and floor status rings. DOM labels through CSS2DRenderer, so the
// headless snapshot captures exactly what the live view would show. Imports only three and core.
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { itemOf, itemBBox, itemTop, footprint, polyToWorld, type Home, type HomeG } from '../core';

export const CHIP_CSS = `.op-chip{font:600 12px/1.25 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#26241f;background:rgba(255,255,255,.92);border-radius:7px;padding:3px 8px 4px;box-shadow:0 1px 4px rgba(0,0,0,.18);white-space:nowrap;text-align:center;border-left:4px solid #6fae9b}
.op-chip small{display:block;font-weight:500;color:#6b6757;font-size:10.5px}.op-chip.warn{border-left-color:#e8b24a}.op-chip.bad{border-left-color:#d6564e}`;
const RING = { warn: '#e8b24a', bad: '#d6564e' } as const;
const n1 = (x: number) => `${+x.toFixed(1)}`;

/** Add a chip above each listed placement (all when `only` is omitted) and a coloured outline on the floor under any that do not fit cleanly. */
export function addLabels(group: THREE.Group, home: Home, hg: HomeG, o: { only?: string[]; status?: Record<string, 'ok' | 'warn' | 'bad'>; chips?: boolean; /** placement id -> height a chip must clear (a photo card) */ lift?: Record<string, number> } = {}) {
  for (const pl of home.placements) {
    if (o.only && !o.only.includes(pl.id)) continue;
    const it = itemOf(home, pl); if (!it || !hg.byId.has(pl.room)) continue;
    const polys = footprint(it, pl).map(q => polyToWorld(hg, pl.room, q)), pts = polys.flat();
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const st = o.status?.[pl.id] ?? 'ok', bb = itemBBox(it, pl.variant), top = itemTop(it, pl.variant);
    if (o.chips !== false && typeof document !== 'undefined') {
      const el = document.createElement('div'); el.className = `op-chip ${st}`;
      el.textContent = it.name; const s = document.createElement('small'); s.textContent = `${n1(bb.w)} × ${n1(bb.d)} × ${n1(top)} in`; el.appendChild(s);
      const obj = new CSS2DObject(el); obj.position.set(cx, Math.max(top + 6, (o.lift?.[pl.id] ?? 0) + 3), -cy); obj.center.set(0.5, 1); group.add(obj);
    }
    if (st !== 'ok') for (const q of polys) {
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(q.map(p => new THREE.Vector3(p.x, 0.3, -p.y))), new THREE.LineBasicMaterial({ color: RING[st] }));
      group.add(line);
      // a wider soft band so the outline still reads at small sizes
      const band = new THREE.Mesh(ringGeometry(q, 2.5), new THREE.MeshBasicMaterial({ color: RING[st], transparent: true, opacity: 0.75, depthWrite: false }));
      band.position.y = 0.25; group.add(band);
    }
  }
}

/** A flat band just outside a polygon's edges (three coords, y up). */
function ringGeometry(q: { x: number; y: number }[], w: number) {
  const c = q.reduce((s, p) => ({ x: s.x + p.x / q.length, y: s.y + p.y / q.length }), { x: 0, y: 0 });
  const out = q.map(p => { const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy) || 1; return { x: p.x + dx / l * w, y: p.y + dy / l * w }; });
  const pos: number[] = [];
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length], A = out[i], B = out[(i + 1) % q.length];
    for (const p of [a, b, B, a, B, A]) pos.push(p.x, 0, -p.y);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}

/** Hide chips that would overlap one already shown (nearest the camera wins, by CSS2D z-index). Call after a labels render. */
export function declutter(root: HTMLElement) {
  const chips = Array.from(root.querySelectorAll<HTMLElement>('.op-chip'));
  for (const c of chips) c.style.visibility = '';
  const shown: DOMRect[] = [];
  chips.sort((a, b) => (+b.style.zIndex || 0) - (+a.style.zIndex || 0));
  for (const c of chips) {
    if (c.style.display === 'none') continue;
    const r = c.getBoundingClientRect();
    if (shown.some(o => r.left < o.right + 2 && r.right > o.left - 2 && r.top < o.bottom + 2 && r.bottom > o.top - 2)) c.style.visibility = 'hidden';
    else shown.push(r);
  }
}
