// Products: an item that is sold somewhere, with its listed dimensions, per-part heights and photos.
// Rule: every number has a source. A part size that is not on the listing must say how it was worked out.
import { z } from 'zod';
import { SHAPE, shapeParts } from './shapes';
import { Src, Crop, ProductDim, ProductImage, Asset, type Home, type Item, type Part, type SrcT, DEFAULT_CONF } from './schema';

const PartIn = z.object({
  name: z.string().describe('"frame", "headboard", "mattress"'),
  x: z.number().default(0), y: z.number().default(0), w: z.number().positive(), d: z.number().positive(),
  z0: z.number().min(0).optional().describe('bottom above the floor, default 0'),
  h: z.number().positive().describe('height of this part'),
  src: Src.optional().describe('needed when a size is not one of dims; "derived" needs a note with the arithmetic'),
  conf: z.number().min(0).max(1).optional(), note: z.string().optional(), color: z.string().optional(),
});

export const ADD_PRODUCT = z.object({
  id: z.string(), name: z.string(),
  url: z.string().optional(), retailer: z.string().optional(), sku: z.string().optional(), title: z.string().optional(),
  price: z.object({ v: z.number().nonnegative(), currency: z.string(), asOf: z.string() }).optional(),
  dims: z.array(ProductDim).min(1).describe('every dimension as listed, each with src and ideally the quote as written'),
  parts: z.array(PartIn).min(1).optional().describe('boxes in item-local inches; x along the width, y along the depth, back at high y. Or give shape and let a template make them'),
  shape: SHAPE.optional().describe('instead of parts: expand the listed dims into boxes; sizes the template assumes are marked default (unverified)'),
  images: z.array(ProductImage).optional(),
  display: z.enum(['proxy', 'billboard', 'face']).optional(),
  color: z.string().optional(),
});
export const SET_PRODUCT_IMAGE = z.object({
  item: z.string(), asset: z.string(), role: ProductImage.shape.role, crop: Crop.optional(),
  face: z.object({ part: z.union([z.string(), z.number().int().min(0)]).describe('part name or index'), side: z.enum(['front', 'back', 'left', 'right', 'top']) }).optional(),
  cutout: z.string().optional().describe('derived asset with the background removed (cutout_image sets this)'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('colour for the boxes, e.g. the photo\'s dominant colour'),
});
export const REGISTER_ASSET = Asset.omit({ id: true, addedAt: true }).extend({ addedAt: z.string().optional() });

const close = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;
const WORST_FIRST: SrcT[] = ['default', 'photo', 'listing-image', 'listing', 'listing-api', 'derived', 'sketch-label', 'user', 'measured'];

/** Returns the warnings to report. Throws when a number has no source. */
export function addProduct(h: Home, a: z.infer<typeof ADD_PRODUCT>): { message: string; warnings: string[] } {
  for (const im of a.images ?? []) if (!h.assets.some(x => x.id === im.asset)) throw new Error(`image asset "${im.asset}" is not in the home; import it first (import_image)`);
  const warnings: string[] = [];
  if (!a.parts && !a.shape) throw new Error('give parts (one box per part) or shape {kind} to make them from dims');
  const partsIn: z.infer<typeof PartIn>[] = a.parts ?? shapeParts(a.shape!.kind, a.dims);
  const parts: Part[] = partsIn.map(p => {
    const listed = (n: number) => a.dims.find(d => close(d.v, n));
    const missing = ([['width', p.w], ['depth', p.d], ['height', p.h], ...(p.z0 ? [['bottom', p.z0] as const] : [])] as const).filter(([, n]) => !listed(n));
    let source: Part['source'];
    if (p.src) {
      if (p.src === 'derived' && !p.note) throw new Error(`part "${p.name}": src "derived" needs a note showing the arithmetic, e.g. "80 overall - 72 frame"`);
      source = { src: p.src, ...(p.conf !== undefined && { conf: p.conf }), ...(p.note && { note: p.note }) };
    } else if (missing.length) {
      throw new Error(`part "${p.name}": ${missing.map(([k, n]) => `${k} ${n}`).join(', ')} not in dims. Add it to dims with its source, or give the part src "derived" (with a note) or "photo" (an estimate).`);
    } else {
      // every size is on the listing: inherit the least certain source among them
      const srcs = [p.w, p.d, p.h].map(n => listed(n)!.src);
      const src = WORST_FIRST.find(s => srcs.includes(s))!;
      source = { src };
    }
    return { x: p.x, y: p.y, w: p.w, d: p.d, name: p.name, h: p.h, ...(p.z0 && { z0: p.z0 }), ...(p.color && { color: p.color }), source };
  });
  // the boxes together should match the listed overall size
  const W = Math.max(...parts.map(p => p.x + p.w)), D = Math.max(...parts.map(p => p.y + p.d)), H = Math.max(...parts.map(p => (p.z0 ?? 0) + (p.h as number)));
  const overall = (re: RegExp) => a.dims.find(d => /overall|^(length|width|depth|height)$/i.test(d.label) && re.test(d.label));
  const L = overall(/length|long/i), Wd = overall(/width|wide|depth|deep/i), Ht = overall(/height|tall|high/i);
  if (L && Wd) {
    const want = [L.v, Wd.v].sort((x, y) => x - y), got = [W, D].sort((x, y) => x - y);
    if (!close(want[0], got[0], 0.5) || !close(want[1], got[1], 0.5)) warnings.push(`parts cover ${W} × ${D} in but the listing says ${L.v} × ${Wd.v} in overall`);
  }
  if (Ht && !close(Ht.v, H, 0.5)) warnings.push(`tallest part is ${H} in but the listing says ${Ht.v} in overall height`);
  const est = parts.filter(p => p.source && ['derived', 'photo', 'default'].includes(p.source.src));
  if (est.length) warnings.push(`estimated, please confirm: ${est.map(p => `${p.name} (${p.source!.src}${p.source!.note ? `: ${p.source!.note}` : ''})`).join('; ')}`);

  const srcs = parts.map(p => p.source!.src), src = WORST_FIRST.find(s => srcs.includes(s))!;
  const conf = Math.min(...parts.map(p => p.source!.conf ?? DEFAULT_CONF[p.source!.src]));
  const prev = h.items.find(i => i.id === a.id);
  const item: Item = {
    id: a.id, name: a.name, parts, height: H,
    source: { src, conf, note: a.title ?? a.url ?? 'product listing' },
    ...(a.color ?? prev?.color ? { color: a.color ?? prev?.color } : {}),
    product: {
      ...(a.url && { url: a.url }), ...(a.retailer && { retailer: a.retailer }), ...(a.sku && { sku: a.sku }), ...(a.title && { title: a.title }), ...(a.price && { price: a.price }),
      dims: a.dims, images: a.images ?? prev?.product?.images ?? [], ...(a.display && { display: a.display }),
    },
  };
  h.items = h.items.filter(i => i.id !== a.id).concat(item);
  return { message: `${prev ? 'replaced' : 'added'} product ${a.id}: ${parts.length} part(s), ${W} × ${D} × ${H} in${warnings.length ? '. CHECK: ' + warnings.join('. ') : ''}`, warnings };
}

export function setProductImage(h: Home, a: z.infer<typeof SET_PRODUCT_IMAGE>): string {
  const it = h.items.find(i => i.id === a.item); if (!it) throw new Error(`no item ${a.item}`);
  if (!h.assets.some(x => x.id === a.asset)) throw new Error(`no asset ${a.asset}; import it first (import_image)`);
  it.product ??= { dims: [], images: [] };
  if (a.cutout && !h.assets.some(x => x.id === a.cutout)) throw new Error(`no asset ${a.cutout}`);
  // re-cropping keeps the image's place in the list (the first hero is the one shown)
  const entry = { asset: a.asset, role: a.role, ...(a.crop && { crop: a.crop }), ...(a.cutout && { cutout: a.cutout }) }, at = it.product.images.findIndex(i => i.asset === a.asset);
  if (at >= 0) it.product.images[at] = entry; else it.product.images.push(entry);
  if (a.color) { it.color = a.color; for (const p of it.parts) p.color = a.color; }
  if (a.face) {
    const p = typeof a.face.part === 'number' ? it.parts[a.face.part] : it.parts.find(q => q.name === a.face!.part);
    if (!p) throw new Error(`item ${a.item} has no part ${a.face.part} (parts: ${it.parts.map((q, i) => q.name ?? i).join(', ')})`);
    p.face = { side: a.face.side, image: a.asset, ...(a.crop && { crop: a.crop }) };
  }
  return `${a.item}: ${a.role} image ${a.asset}${a.cutout ? ` (cutout ${a.cutout})` : ''}${a.face ? ` on the ${a.face.side} of ${a.face.part}` : ''}${a.color ? `, colour ${a.color}` : ''}`;
}

/** Assets are keyed by content hash, so the same image added twice is one asset. */
export function registerAsset(h: Home, a: z.infer<typeof REGISTER_ASSET>): { id: string; existed: boolean } {
  const found = h.assets.find(x => x.sha256 === a.sha256);
  if (found) return { id: found.id, existed: true };
  const id = 'img_' + a.sha256.slice(0, 12);
  h.assets.push({ ...a, id, addedAt: a.addedAt ?? new Date().toISOString() });
  return { id, existed: false };
}
