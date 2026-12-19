// How a product shows in 3D: a photo cutout standing in its footprint (billboard), a floating photo card,
// or plain true-size boxes (proxy). Decided here, in core, so the live view, snapshots and the agent agree,
// and so the reason for a fallback can be reported in words.
import type { Home, Item, Placement } from './schema';
import { itemBBox, itemTop } from './build';

type Crop = { x: number; y: number; w: number; h: number };
export interface ItemDisplay {
  mode: 'proxy' | 'billboard' | 'card';
  /** the image to draw (a cutout for billboards) and the part of it to use */
  asset?: string; crop?: Crop;
  /** true size of the billboard: width along the item's long side, height to its tallest part. Inches. */
  w: number; h: number;
  /** pixel aspect (width / height) of the image after cropping */
  aspect?: number;
  reason?: string;
}

const HERO_ROLES = ['hero', 'front', 'side'];
/** Billboards need a photo within this fraction of the item's own width:height, otherwise it is not a straight-on view. */
export const BILLBOARD_TOLERANCE = 0.1;

export function itemDisplay(home: Home, it: Item, variant?: string): ItemDisplay {
  const bb = itemBBox(it, variant), w = Math.max(bb.w, bb.d), h = itemTop(it, variant);
  const pr = it.product, want = pr?.display;
  if (!pr || want === 'proxy' || want === 'face') return { mode: 'proxy', w, h };
  const imgs = pr.images.filter(i => HERO_ROLES.includes(i.role));
  const hero = imgs.find(i => i.cutout) ?? imgs[0];
  if (!hero) return { mode: 'proxy', w, h, reason: 'no hero photo' };
  const sizeOf = (id: string, crop?: Crop) => { const a = home.assets.find(x => x.id === id); return a ? (a.w * (crop?.w ?? 1)) / (a.h * (crop?.h ?? 1)) : undefined; };
  if (hero.cutout) {
    const aspect = sizeOf(hero.cutout);
    if (aspect === undefined) return { mode: 'proxy', w, h, reason: `cutout ${hero.cutout} is missing` };
    const claimed = w / h, off = aspect / claimed - 1;
    if (Math.abs(off) <= BILLBOARD_TOLERANCE) return { mode: 'billboard', asset: hero.cutout, w, h, aspect };
    return { mode: 'card', asset: hero.cutout, w, h, aspect, reason: `the cutout is ${aspect.toFixed(2)}:1 but the listed size is ${claimed.toFixed(2)}:1 (${w} × ${h} in), so the photo is not a straight-on view; shown as a card` };
  }
  const aspect = sizeOf(hero.asset, hero.crop);
  if (aspect === undefined) return { mode: 'proxy', w, h, reason: `image ${hero.asset} is missing` };
  return { mode: 'card', asset: hero.asset, crop: hero.crop, w, h, aspect, reason: 'no cutout yet (cutout_image removes a white background); shown as a card' };
}

/** Every asset a set of placements needs in 3D: display images and box-face images. */
export function assetsForPlacements(home: Home, pls: Placement[]): string[] {
  const ids = new Set<string>();
  for (const p of pls) {
    const it = home.items.find(i => i.id === p.item); if (!it) continue;
    const d = itemDisplay(home, it, p.variant); if (d.asset) ids.add(d.asset);
    if (it.product?.display !== 'proxy') for (const q of it.parts) if (q.face) ids.add(q.face.image);
  }
  return [...ids];
}
