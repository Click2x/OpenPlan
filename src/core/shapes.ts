// Shape templates: a listing usually gives overall W x D x H and one or two more numbers (side height, seat height).
// A template turns those into the boxes the fit check needs. Item-local axes: x along the width, y along the depth,
// the back (headboard, sofa back) at high y, which is the side place_item puts against a wall.
// Every part size a template had to assume is src "default" with a note saying what was assumed, so it is flagged
// as unverified everywhere sizes are shown; a size worked out from a listed one is "derived" with the arithmetic.
import { z } from 'zod';
import type { ProductDim } from './schema';

export const SHAPE_KINDS = ['bed', 'daybed', 'sofa', 'table', 'desk', 'bookcase', 'dresser', 'box'] as const;
export const SHAPE = z.object({
  kind: z.enum(SHAPE_KINDS).describe('bed: headboard at the head end; daybed: back along the long side with arms; sofa: back, arms, seat; table/desk/bookcase/dresser/box: one box'),
});
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** Typical sizes used when the listing does not say. Inches. */
export const TYPICAL = { headboardThick: 3, mattressTop: 22, daybedBack: 3, daybedArm: 3, daybedSeat: 20, sofaBack: 9, sofaArm: 7, sofaArmH: 25, sofaSeat: 18 } as const;

type Dim = z.infer<typeof ProductDim>;
type PartOut = { name: string; x: number; y: number; w: number; d: number; h: number; z0?: number; src?: 'default' | 'derived'; note?: string };
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A listed size by label: the one called overall first, then a bare "width", then the first match. */
const labelled = (dims: Dim[], re: RegExp) => { const c = dims.filter(d => re.test(d.label)); return (c.find(d => /overall|total/i.test(d.label)) ?? c.find(d => /^(length|width|depth|height)$/i.test(d.label.trim())) ?? c[0])?.v; };

/** Overall long side, short side and height from the listed dimensions, or an error naming what is missing. */
export function overallDims(dims: Dim[]): { long: number; short: number; height: number } {
  const pick = (re: RegExp) => labelled(dims, re);
  const L = pick(/length|\blong\b/i), W = pick(/width|\bwide\b/i), D = pick(/depth|\bdeep\b/i), H = pick(/height|\btall\b/i);
  const plan = [L, W, D].filter((n): n is number => n !== undefined);
  const missing = [plan.length < 2 && 'two of length / width / depth', H === undefined && 'overall height'].filter(Boolean);
  if (missing.length) throw new Error(`shape needs ${missing.join(' and ')} in dims (labels like "overall width", "overall height")`);
  return { long: Math.max(...plan), short: Math.min(...plan), height: H! };
}

function sofaParts(long: number, short: number, H: number, listed: (re: RegExp) => number | undefined): PartOut[] {
  const T = TYPICAL;
  const bd = T.sofaBack, aw = T.sofaArm, armH = listed(/arm.*height|height.*arm/i), seat = listed(/seat.*height|height.*seat/i);
  const ah = Math.min(H, armH ?? T.sofaArmH), sd = r1(short - bd);
  return [
    { name: 'back', x: 0, y: sd, w: long, d: bd, h: H, src: 'default', note: `typical ${bd} in deep back` },
    ...(['left', 'right'] as const).map(s => ({ name: `${s} arm`, x: s === 'left' ? 0 : r1(long - aw), y: 0, w: aw, d: sd, h: ah, src: 'default' as const, note: `typical ${aw} in wide arm${armH === undefined ? ` at ${ah} in` : ''}` })),
    { name: 'seat', x: aw, y: 0, w: r1(long - 2 * aw), d: sd, h: Math.min(H, seat ?? T.sofaSeat), src: 'default', note: `${long} - 2 x ${aw} arms, ${short} - ${bd} back${seat === undefined ? `; typical seat ${T.sofaSeat} in` : ''}` },
  ];
}

/** Boxes for one piece from its listed dimensions. */
export function shapeParts(kind: ShapeKind, dims: Dim[]): PartOut[] {
  const { long, short, height: H } = overallDims(dims);
  // a listed number for one feature, by label; the overall ones do not count
  const listed = (re: RegExp) => dims.find(d => re.test(d.label) && !/overall|total/i.test(d.label))?.v;
  const T = TYPICAL;
  if (kind === 'bed') {
    // a bed is entered at the foot: width across, length back to the headboard
    const thick = listed(/headboard.*(thick|depth|deep)/i), hbH = listed(/headboard.*height|height.*headboard/i) ?? H;
    const ft = listed(/footboard.*height|height.*footboard/i), side = listed(/(side|rail|mattress|platform|frame|bed).*(height|top)/i);
    const hb = thick ?? T.headboardThick, foot = ft !== undefined ? hb : 0, fd = r1(long - hb - foot);
    const parts: PartOut[] = [{ name: 'headboard', x: 0, y: r1(long - hb), w: short, d: hb, h: hbH, ...(thick === undefined && { src: 'default' as const, note: `typical ${T.headboardThick} in thick; not on the listing` }) }];
    if (ft !== undefined) parts.push({ name: 'footboard', x: 0, y: 0, w: short, d: hb, h: ft, src: 'default', note: `assumed as thick as the headboard (${hb} in)` });
    parts.push({ name: 'mattress and frame', x: 0, y: foot, w: short, d: fd, h: side ?? T.mattressTop,
      ...(side === undefined ? { src: 'default' as const, note: `typical mattress top ${T.mattressTop} in; ${long} overall - ${hb} headboard${foot ? ` - ${hb} footboard` : ''}` } : { src: thick === undefined ? 'default' as const : 'derived' as const, note: `${long} overall - ${hb} headboard${foot ? ` - ${hb} footboard` : ''}` }) });
    return parts;
  }
  if (kind === 'daybed') {
    // the back runs along the long side (against the wall), arms at both ends
    const bt = T.daybedBack, at = T.daybedArm, armH = listed(/(arm|side).*height|height.*(arm|side)/i), seat = listed(/(seat|mattress|platform|bed).*(height|top)/i);
    const sd = r1(short - bt);
    const parts: PartOut[] = [{ name: 'back', x: 0, y: r1(short - bt), w: long, d: bt, h: H, src: 'default', note: `typical ${bt} in thick back` }];
    for (const side of ['left', 'right']) parts.push({ name: `${side} arm`, x: side === 'left' ? 0 : r1(long - at), y: 0, w: at, d: sd, h: armH ?? H,
      src: 'default', note: `typical ${at} in thick arm${armH === undefined ? ', as tall as the back' : ''}` });
    parts.push({ name: 'mattress', x: at, y: 0, w: r1(long - 2 * at), d: sd, h: seat ?? T.daybedSeat, src: 'default', note: `${long} - 2 x ${at} arms, ${short} - ${bt} back${seat === undefined ? `; typical mattress top ${T.daybedSeat} in` : ''}` });
    return parts;
  }
  if (kind === 'sofa') {
    // an armchair can be deeper than it is wide, so a listed width and depth win over long and short
    const w0 = labelled(dims, /width|\bwide\b/i), d0 = labelled(dims, /depth|\bdeep\b/i), own = w0 !== undefined && d0 !== undefined;
    return sofaParts(own ? w0 : long, own ? d0 : short, H, listed);
  }
  // one box: tables, desks, bookcases, dressers. Overall sizes are on the listing, so nothing is assumed.
  // Its width is what the listing calls width: a narrow dresser can be deeper than it is wide.
  const W = labelled(dims, /width|\bwide\b/i), D = labelled(dims, /depth|\bdeep\b/i), named = W !== undefined && D !== undefined;
  return [{ name: kind === 'box' ? 'body' : kind, x: 0, y: 0, w: named ? W : long, d: named ? D : short, h: H }];
}
