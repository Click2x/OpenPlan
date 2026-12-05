// Lengths: stored in inches. Parsing is forgiving (agents and people write 10'6", 3.2m, 320 cm); display can be imperial or metric.
export type UnitSystem = 'imperial' | 'metric';

/** "126", "10'6\"", "10' 6", "10ft 6in", "3.2m", "320cm", "3200mm", "10.5 ft" -> inches. Bare numbers are inches. */
export function parseLength(x: unknown): number {
  if (typeof x === 'number') return x;
  const s = String(x).trim().toLowerCase().replace(/[”″]/g, '"').replace(/[’′]/g, "'");
  let m: RegExpExecArray | null;
  if ((m = /^(-?[\d.]+)\s*(?:'|ft|feet|foot)\s*(?:([\d.]+)\s*(?:"|in|inch|inches)?)?$/.exec(s))) return Number(m[1]) * 12 + (m[2] ? Number(m[2]) * Math.sign(Number(m[1]) || 1) : 0);
  if ((m = /^(-?[\d.]+)\s*(mm|cm|m)$/.exec(s))) return (Number(m[1]) * { mm: 0.1, cm: 1, m: 100 }[m[2] as 'mm']) / 2.54;
  if ((m = /^(-?[\d.]+)\s*(?:"|in|inch|inches)?$/.exec(s))) return Number(m[1]);
  if ((m = /^(-?\d+)\s+(\d+)\/(\d+)\s*(?:"|in)?$/.exec(s))) return Number(m[1]) + Number(m[2]) / Number(m[3]); // 12 3/8
  throw new Error(`cannot read "${x}" as a length (try 126, 10'6", 3.2m, 320cm)`);
}
const NUMERIC_KEYS = new Set(['length', 'width', 'offset', 'sill', 'height', 'radius', 'w', 'd', 'x', 'y', 'notchW', 'notchD']);
/** Walk verb args and turn string lengths into inches. Never touches ids or names. */
export function normalizeLengths<T>(args: T): T {
  const walk = (o: any, key = ''): any => {
    if (Array.isArray(o)) return o.map(v => walk(v, key));
    if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v, k)]));
    return typeof o === 'string' && NUMERIC_KEYS.has(key) && /\d/.test(o) ? parseLength(o) : o;
  };
  return walk(args);
}

export const inchesToMm = (i: number) => i * 25.4;
export function fmtLen(inches: number, sys: UnitSystem = 'imperial'): string {
  if (sys === 'metric') { const mm = Math.round(inches * 25.4); return mm >= 1000 ? `${(mm / 1000).toFixed(2)} m` : `${Math.round(mm / 10)} cm`; }
  const t = Math.round(inches), f = Math.floor(t / 12), i = t - f * 12;
  return f === 0 ? `${i}″` : i ? `${f}′ ${i}″` : `${f}′`;
}
export const fmtArea = (sqIn: number, sys: UnitSystem = 'imperial') => sys === 'metric' ? `${(sqIn * 0.00064516).toFixed(1)} m²` : `${Math.round(sqIn / 144)} sq ft`;

/** When a closed-outline fix suggests L -> L2, was it likely a misread? Returns a human hint or undefined. */
export function misreadHint(was: number, shouldBe: number): string | undefined {
  const a = String(+was.toFixed(2)), b = String(+shouldBe.toFixed(2));
  const pairs: [string, string][] = [['1', '7'], ['3', '8'], ['5', '6'], ['0', '6'], ['0', '9'], ['4', '9'], ['2', '7'], ['1', '4'], ['5', '3']];
  if (a.length === b.length) {
    const diff = [...a].map((c, i) => [c, b[i]]).filter(([x, y]) => x !== y);
    if (diff.length === 1 && pairs.some(([x, y]) => (diff[0][0] === x && diff[0][1] === y) || (diff[0][0] === y && diff[0][1] === x)))
      return `${diff[0][0]} and ${diff[0][1]} are easy to mix up in handwriting`;
    if (diff.length === 1) return 'a single digit differs';
  }
  if (Math.abs(was - shouldBe) % 12 < 0.05 || Math.abs(Math.abs(was - shouldBe) - 12) < 0.05) return 'off by exactly one foot: feet and inches may be mixed up';
  if (Math.abs(was * 12 - shouldBe) < 1 || Math.abs(was / 12 - shouldBe) < 0.5) return 'looks like feet were read as inches (or the reverse)';
  if (Math.abs(was - shouldBe - 0.5) < 0.01 || Math.abs(shouldBe - was - 0.5) < 0.01) return 'a missed half inch';
  return undefined;
}
