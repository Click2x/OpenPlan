// "Before the Box" kit: the small, readable input a chat assistant writes, and how much each number can be trusted.
// Every size is one string, a length then where it came from: "93 measured", "7'9\" photo", "226 cm listing".
import { z } from 'zod';
import { parseLength } from '../core';

export const HOW = ['measured', 'listing', 'told', 'photo', 'guess'] as const;
export type How = (typeof HOW)[number];
export interface Size { v: number; how: How }

/** How far off a number may be, in inches. The photo figure is an assumption until real rooms have been scored (see score.ts). */
export function doubt(s: Size): number {
  if (s.how === 'measured' || s.how === 'listing') return 0.5;
  return s.how === 'guess' ? Math.max(6, s.v * 0.15) : Math.max(3, s.v * 0.1);
}

export function parseSize(x: string): Size {
  const m = /^(.*\S)\s+([a-z]+)$/i.exec(x.trim()), how = m?.[2].toLowerCase() as How;
  if (!m || !HOW.includes(how)) throw new Error(`"${x}" needs a length and then where it came from (${HOW.join(', ')}), like "93 measured"`);
  const v = parseLength(m[1]);
  if (!Number.isFinite(v)) throw new Error(`cannot read "${m[1]}" as a length`);
  return { v: Math.round(v * 100) / 100, how };
}
const size = (min: number, max: number) => z.string().transform((x, ctx): Size => {
  try {
    const s = parseSize(x);
    if (s.v < min || s.v > max) ctx.addIssue({ code: 'custom', message: `${s.v} in is outside ${min} to ${max} in: check feet against inches` });
    return s;
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER; }
});

export const WALLS = ['back', 'left', 'right', 'front'] as const;
const Wall = z.enum(WALLS);
const KINDS = ['bed', 'daybed', 'sofa', 'armchair', 'table', 'desk', 'bookcase', 'dresser', 'wardrobe', 'cabinet', 'other'] as const;

/** Where something sits along its wall: from one end, whichever was easier to measure. */
const at = { fromLeft: size(0, 600).optional(), fromRight: size(0, 600).optional() };
const oneEnd = [(o: { fromLeft?: Size; fromRight?: Size }) => !o.fromLeft !== !o.fromRight, 'give fromLeft or fromRight (one of them), measured from that end as you face the wall'] as const;

export const RoomFile = z.strictObject({
  name: z.string().min(1),
  /** The wall the new piece goes against, and the one beside it. */
  backWall: size(24, 600), backWallName: z.string().min(1).optional(), sideWall: size(24, 600), ceiling: size(72, 240).optional(),
  /** Doors a delivery passes through, front door first. clear = the open gap a box can pass, not the door itself. */
  doorsOnTheWay: z.array(z.strictObject({ name: z.string().min(1), clear: size(12, 120), height: size(60, 120).optional() })).default([]),
  openings: z.array(z.strictObject({ kind: z.enum(['door', 'window', 'opening']), name: z.string().optional(), wall: Wall, ...at, width: size(6, 240),
    sill: size(0, 96).optional(), swing: z.enum(['in', 'out']).optional(), hinge: z.enum(['left', 'right']).optional() }).refine(...oneEnd)).default([]),
  /** Radiators, vents, columns: things a piece must not sit on. */
  fixtures: z.array(z.strictObject({ name: z.string().min(1), wall: Wall, ...at, width: size(1, 240), depth: size(0.5, 60) }).refine(...oneEnd)).default([]),
  /** Furniture that stays. Leave out the piece being replaced, and rugs. */
  staying: z.array(z.strictObject({ name: z.string().min(1), wall: Wall, ...at, offWall: size(0, 400).optional(), width: size(1, 240), depth: size(1, 240), height: size(1, 120) }).refine(...oneEnd)).default([]),
});
export const Piece = z.strictObject({
  name: z.string().min(1), kind: z.enum(KINDS), width: size(4, 240), depth: size(4, 240), height: size(2, 120),
  /** Sofas: the listing's "diagonal depth", which decides whether it can be angled through a door. */
  diagonalDepth: size(4, 120).optional(),
  /** Any other height the listing gives: {"side height": "20.5 listing"} */
  details: z.record(z.string(), size(0.5, 240)).default({}),
  arrives: z.enum(['built', 'flat-packed', 'unknown']).default('unknown'),
  wall: Wall.default('back'), price: z.string().optional(),
});
export const Pieces = z.array(Piece).min(1).max(6);
export type RoomFile = z.infer<typeof RoomFile>;
export type Piece = z.infer<typeof Piece>;

/** Parse with errors a chat assistant can act on. */
export function read<T extends z.ZodType>(schema: T, data: unknown, what: string): z.infer<T> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  throw new Error(`${what} has a problem:\n` + r.error.issues.map(i => `- ${i.path.join('.') || '(top)'}: ${i.message}`).join('\n'));
}
