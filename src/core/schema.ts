import { z } from 'zod';

// A claim is a value plus where it came from. Plain values count as "user, certain".
export const Src = z.enum(['sketch-label', 'listing', 'photo', 'user', 'measured', 'default', 'derived']);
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

export const Part = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), d: z.number().positive() });
export const Item = z.object({
  id: z.string(),
  name: z.string(),
  parts: z.array(Part).min(1), // footprint rectangles in item-local inches (composite pieces = several parts)
  height: z.number().positive(),
  variants: z.record(z.string(), z.array(Part)).optional(), // e.g. "slide out"
  source: z.object({ src: Src, conf: z.number().optional(), note: z.string().optional() }).optional(),
  color: z.string().optional(),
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

export const parseHome = (j: unknown): Home => Home.parse(j);

export function val<T>(c: Claim<T> | undefined): T | undefined {
  if (c && typeof c === 'object' && 'v' in (c as object)) return (c as { v: T }).v;
  return c as T | undefined;
}
export function meta(c: Claim<unknown> | undefined): { src: SrcT; conf: number } {
  if (c && typeof c === 'object' && 'v' in (c as object)) {
    const m = c as { src?: SrcT; conf?: number };
    return { src: m.src ?? 'user', conf: m.conf ?? (m.src === 'photo' ? 0.5 : m.src === 'default' ? 0.3 : 1) };
  }
  return { src: 'user', conf: 1 };
}
