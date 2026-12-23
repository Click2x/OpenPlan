// Typed argument schemas for verbs. Used to check args in applyVerb, as the MCP inputSchema, and emitted by `hs schema`.
// Verbs without an entry still take free-form args (older verbs); every new verb must add one here.
import { z } from 'zod';
import { ADD_PRODUCT, SET_PRODUCT_IMAGE, REGISTER_ASSET } from './product';
import { SAVE_LAYOUT, USE_LAYOUT, REMOVE_LAYOUT, COMPARE_LAYOUTS, TRY_ITEMS, ADD_VIEW } from './layouts';

const Src = z.string().describe('where the number came from: measured, sketch-label, photo, listing, derived, …');
// Callers may send lengths as text (5'2"); applyVerb converts them to inches before checking, so the check wants
// numbers while the published input schema (MCP, `hs schema`) allows both.
const lenOf = (input: boolean) => (input ? z.union([z.number(), z.string()]) : z.number()).describe('inches, or text like 5\'2" (converted to inches)');

const build = (input: boolean): Record<string, z.ZodObject<z.ZodRawShape>> => { const Len = lenOf(input); return {
  set_edge: z.looseObject({
    room: z.string(), edge: z.string().describe('edge id, e.g. e3'), length: Len, src: Src.optional(), conf: z.number().min(0).max(1).optional(),
    turn: z.number().optional().describe('turn at the end of this edge in degrees, left positive'),
  }),
  move_placement: z.looseObject({
    id: z.string(), x: z.number().optional(), y: z.number().optional(), rot: z.number().optional(), flip: z.boolean().optional(),
    room: z.string().optional(), keepWorld: z.boolean().optional(), variant: z.string().optional(),
  }),
  place_item: z.looseObject({
    id: z.string().optional(), item: z.string(), room: z.string(),
    wall: z.string().optional().describe('put the back against this wall: an edge id (e5) or N, E, S, W. Computes x, y and rot for you'),
    at: z.union([z.number(), z.enum(['free', 'center'])]).optional().describe('with wall: "free" (default) centres it in the widest clear stretch; "center" on the whole wall; a number = inches from the edge start to the item'),
    gap: z.number().min(0).optional().describe('with wall: inches between the wall and the back (e.g. for a heater or baseboard)'),
    x: z.number().optional().describe('room-local inches; only without wall'), y: z.number().optional(), rot: z.number().optional().describe('degrees; 0 means the back (item depth side) faces room +y'),
    flip: z.boolean().optional(), variant: z.string().optional(),
  }),
  remove_placement: z.object({ id: z.string() }),
  fit_report: z.looseObject({ room: z.string().optional(), standard: z.enum(['standard', 'accessible']).optional() }),
  suggest_placement: z.looseObject({ item: z.string(), room: z.string(), n: z.number().int().optional(), standard: z.enum(['standard', 'accessible']).optional(), ignore: z.string().optional().describe('placement id to leave out (the piece being moved)') }),
  add_product: ADD_PRODUCT, set_product_image: SET_PRODUCT_IMAGE, register_asset: REGISTER_ASSET,
  save_layout: SAVE_LAYOUT, use_layout: USE_LAYOUT, remove_layout: REMOVE_LAYOUT, compare_layouts: COMPARE_LAYOUTS, try_items: TRY_ITEMS, add_view: ADD_VIEW,
  remove_view: z.object({ id: z.string() }),
  resolve_view: z.object({ view: z.string().optional().describe('a saved view id'), preset: z.string().optional(), room: z.string().optional(), target: z.string().optional().describe('placement id to look at'), layout: z.string().optional(), eye: z.number().optional(), fov: z.number().optional(), x: z.number().optional(), y: z.number().optional(), yaw: z.number().optional(), pitch: z.number().optional() }),
}; };
/** Args as the verb sees them (lengths already in inches). */
export const VERB_ARGS = build(false);
/** Args as a caller may send them (MCP inputSchema, `hs schema`). */
export const VERB_INPUT_ARGS = build(true);

/** Check args against the verb's schema, if it has one. Throws a short readable error. */
export function checkVerbArgs(verb: string, a: Record<string, unknown>): Record<string, unknown> {
  const s = VERB_ARGS[verb]; if (!s) return a;
  const r = s.safeParse(a);
  if (!r.success) throw new Error(`bad arguments for ${verb}: ${r.error.issues.map(i => `${i.path.join('.') || '(args)'}: ${i.message}`).join('; ')}`);
  return r.data as Record<string, unknown>;
}
