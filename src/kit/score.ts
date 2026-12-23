// The photo test: guesses written down before the tape comes out, then compared.
import { z } from 'zod';
import { parseLength } from '../core';
import { doubt } from './model';
export const Scores = z.array(z.strictObject({ what: z.string(), guess: z.union([z.string(), z.number()]), tape: z.union([z.string(), z.number()]) })).min(1);
export function score(rows: z.infer<typeof Scores>) {
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const out = rows.map(r => { const g = parseLength(r.guess), t = parseLength(r.tape), off = g - t; return { what: r.what, guess: r1(g), tape: r1(t), offInches: r1(off), offPercent: r1((off / t) * 100), withinAllowance: Math.abs(off) <= doubt({ v: g, how: 'photo' }) }; });
  const abs = out.map(o => Math.abs(o.offPercent)).sort((a, b) => a - b), mid = abs.length >> 1;
  return { rows: out, typicalOffPercent: r1(abs.length % 2 ? abs[mid] : (abs[mid - 1] + abs[mid]) / 2), worstOffPercent: abs[abs.length - 1], outsideAllowance: out.filter(o => !o.withinAllowance).length, allowance: '10% or 3 in, whichever is larger' };
}
