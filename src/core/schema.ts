import { z } from 'zod';

// A claim is a value plus where it came from. Plain values count as "user, certain".
// listing: spec text on a product page. listing-image: read off a dimension diagram. listing-api: a structured retailer feed.
export const Src = z.enum(['sketch-label', 'listing', 'listing-image', 'listing-api', 'photo', 'user', 'measured', 'default', 'derived']);
export type SrcT = z.infer<typeof Src>;
const claim = <T extends z.ZodTypeAny>(t: T) =>
  z.union([t, z.object({ v: t, src: Src.optional(), conf: z.number().min(0).max(1).optional(), note: z.string().optional() })]);
export type Claim<T> = T | { v: T; src?: SrcT; conf?: number; note?: string };

export const Edge = z.object({
  id: z.string(),
  length: claim(z.number().positive()),
  turn: z.number(), // degrees at the END of this edge; left turn (counter-clockwise) is +
  written: z.number().optional(), // the number actually written on the sketch for this edge, if any, to cross-check against `length`
});

export const Opening = z.object({
  id: z.string(),
  edge: z.string(), // edge id in the same room
  kind: z.enum(['door', 'window', 'opening']),
  offset: claim(z.number().min(0)), // inches from edge start to the opening's near side
  width: claim(z.number().positive()),
  sill: claim(z.number()).optional(), // windows: floor to sill
  height: claim(z.number()).optional(), // opening height (door default 80)
  hinge: z.enum(['start', 'end']).optional(), // which end of the opening along the edge direction
  swing: z.enum(['in', 'out']).optional(), // relative to the room that owns this opening
  radius: z.number().optional(),
  faces: z.enum(['N', 'E', 'S', 'W']).optional(), // compass direction the outside faces
  label: z.string().optional(),
});

export const Rect = z.object({ x: z.number(), y: z.number(), w: z.number(), d: z.number(), rot: z.number().default(0) });
export const Obstacle = z.object({
  id: z.string(),
  kind: z.enum(['heater', 'outlet', 'vent', 'column', 'other']),
  rect: Rect,
  hard: z.boolean().default(true), // hard = furniture may not overlap (red); soft = warning (amber)
  label: z.string().optional(),
});

export const Room = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['room', 'closet', 'hall', 'bath', 'kitchen']).default('room'),
  edges: z.array(Edge).min(3),
  openings: z.array(Opening).default([]),
  obstacles: z.array(Obstacle).default([]),
  wallThickness: claim(z.number().positive()).optional(),
  ceiling: claim(z.number().positive()).optional(),
  statedArea: z.number().optional(), // sq ft from a listing, used as a cross-check
});

export const Link = z.object({
  id: z.string(),
  a: z.object({ room: z.string(), opening: z.string() }),
  b: z.object({ room: z.string(), opening: z.string() }),
});

const TfS = z.object({ rot: z.number(), mirror: z.boolean(), tx: z.number(), ty: z.number() });

const Source = z.object({ src: Src, conf: z.number().min(0).max(1).optional(), note: z.string().optional() });
/** Non-destructive crop, fractions 0..1 of the original image. */
export const Crop = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().positive().max(1), h: z.number().positive().max(1) });
export const Part = z.object({
  x: z.number(), y: z.number(), w: z.number().positive(), d: z.number().positive(),
  name: z.string().optional(), // "headboard", "frame", "mattress"
  z0: z.number().min(0).optional(), // bottom above the floor, default 0
  h: claim(z.number().positive()).optional(), // own height, default Item.height
  color: z.string().optional(),
  source: Source.optional(), // provenance of this part's own numbers
  face: z.object({ side: z.enum(['front', 'back', 'left', 'right', 'top']), image: z.string(), crop: Crop.optional() }).optional(),
});
export const ProductImage = z.object({
  asset: z.string(),
  role: z.enum(['hero', 'front', 'side', 'top', 'dimensions', 'lifestyle']),
  crop: Crop.optional(),
  cutout: z.string().optional(), // derived asset id with the background removed
});
export const ProductDim = z.object({
  label: z.string(), // "overall length", "headboard height"
  v: z.number().positive(),
  src: Src, conf: z.number().min(0).max(1).optional(),
  quote: z.string().optional(), // the text as written on the listing: 80"L x 43"W
  asset: z.string().optional(), // the image it was read from
});
export const Product = z.object({
  url: z.string().optional(), retailer: z.string().optional(), sku: z.string().optional(), title: z.string().optional(),
  price: z.object({ v: z.number().nonnegative(), currency: z.string(), asOf: z.string() }).optional(),
  dims: z.array(ProductDim).default([]),
  images: z.array(ProductImage).default([]),
  display: z.enum(['proxy', 'billboard', 'face']).optional(), // default billboard if a hero image exists
});
export const Asset = z.object({
  id: z.string(), file: z.string().optional(), // file under assets/; none for hotlinked images
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp']), w: z.number().int().positive(), h: z.number().int().positive(),
  bytes: z.number().int().nonnegative(), sha256: z.string(),
  origin: z.enum(['user-upload', 'user-fetch', 'api-hotlink', 'derived']),
  sourceUrl: z.string().optional(), derivedFrom: z.string().optional(), note: z.string().optional(), addedAt: z.string(),
});
export const Item = z.object({
  id: z.string(),
  name: z.string(),
  parts: z.array(Part).min(1), // footprint rectangles in item-local inches (composite pieces = several parts)
  height: z.number().positive(),
  variants: z.record(z.string(), z.array(Part)).optional(), // e.g. "slide out"
  source: z.object({ src: Src, conf: z.number().optional(), note: z.string().optional() }).optional(),
  color: z.string().optional(),
  product: Product.optional(), // where it is sold, its listed dimensions and photos
});
export const Placement = z.object({
  id: z.string(),
  item: z.string(),
  room: z.string(),
  x: z.number(),
  y: z.number(),
  rot: z.number().default(0),
  flip: z.boolean().default(false),
  variant: z.string().optional(),
});

export const Layout = z.object({ id: z.string(), name: z.string(), note: z.string().optional(), placements: z.array(Placement) });
export const View = z.object({
  id: z.string(), name: z.string(),
  preset: z.string(), // orbit | top | eye | doorway:<room>[/<opening>] | corner:<room> | top:<room> | iso:<room> | elevation:<room>/<edge>
  room: z.string().optional(), target: z.string().optional(), layout: z.string().optional(),
  eye: z.number().positive().optional(), fov: z.number().positive().optional(),
  x: z.number().optional(), y: z.number().optional(), yaw: z.number().optional(), pitch: z.number().optional(),
});
export const Annotation = z.object({
  id: z.string(),
  kind: z.enum(['circle', 'note']),
  x: z.number(), y: z.number(), rx: z.number().default(0), ry: z.number().default(0), // world coords
  targets: z.array(z.string()).default([]),
  text: z.string().default(''),
  status: z.enum(['open', 'done']).default('open'),
  author: z.enum(['user', 'agent']).default('user'),
  reply: z.string().optional(),
});

export const Home = z.object({
  schema: z.literal(1),
  name: z.string(),
  units: z.literal('in'),
  display: z.enum(['imperial', 'metric']).optional(), // how lengths are shown; storage is always inches
  north: z.number().optional(), // world angle (deg CCW from +x) that points to compass north
  entry: z.object({ room: z.string(), opening: z.string() }).optional(),
  wallThickness: claim(z.number().positive()).optional(),
  ceiling: claim(z.number().positive()).optional(),
  rooms: z.array(Room),
  links: z.array(Link).default([]),
  assembly: z.object({
    root: z.string().optional(),
    transforms: z.record(z.string(), TfS).default({}),
    confirmed: z.boolean().default(false),
  }).default({ transforms: {}, confirmed: false }),
  items: z.array(Item).default([]),
  placements: z.array(Placement).default([]),
  annotations: z.array(Annotation).default([]),
  assets: z.array(Asset).default([]), // images stored in the home folder's assets/ (by content hash)
  layouts: z.array(Layout).default([]), // saved furniture arrangements; `placements` is the one being edited
  activeLayout: z.string().optional(), // id of the layout `placements` belongs to
  views: z.array(View).default([]), // named cameras
});

export type Home = z.infer<typeof Home>;
export type Room = z.infer<typeof Room>;
export type Edge = z.infer<typeof Edge>;
export type Opening = z.infer<typeof Opening>;
export type Obstacle = z.infer<typeof Obstacle>;
export type Item = z.infer<typeof Item>;
export type Placement = z.infer<typeof Placement>;
export type Annotation = z.infer<typeof Annotation>;
export type Link = z.infer<typeof Link>;
export type Part = z.infer<typeof Part>;
export type Product = z.infer<typeof Product>;
export type Asset = z.infer<typeof Asset>;
export type Layout = z.infer<typeof Layout>;
export type View = z.infer<typeof View>;

export const parseHome = (j: unknown): Home => Home.parse(j);

export function val<T>(c: Claim<T> | undefined): T | undefined {
  if (c && typeof c === 'object' && 'v' in (c as object)) return (c as { v: T }).v;
  return c as T | undefined;
}
/** Listings round and sometimes err, so their numbers are not treated as certain. */
export const DEFAULT_CONF: Record<SrcT, number> = { 'sketch-label': 1, listing: 0.8, 'listing-image': 0.7, 'listing-api': 0.85, photo: 0.5, user: 1, measured: 1, default: 0.3, derived: 1 };
export function meta(c: Claim<unknown> | undefined): { src: SrcT; conf: number } {
  if (c && typeof c === 'object' && 'v' in (c as object)) {
    const m = c as { src?: SrcT; conf?: number };
    return { src: m.src ?? 'user', conf: m.conf ?? DEFAULT_CONF[m.src ?? 'user'] };
  }
  return { src: 'user', conf: 1 };
}
