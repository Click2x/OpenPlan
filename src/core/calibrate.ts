// Scale calibration for reconstructions with no real-world units (video / photogrammetry).
// Input: distances measured in the reconstruction plus the real lengths of a few reference features.
// Output: one scale, how well the references agree, and which ones to distrust or re-measure.
import { parseLength } from './units';

export interface ScaleRef { label: string; recon: number; real: number | string }
export interface Calibration {
  ok: boolean; scale: number; spreadPct: number; perRef: { label: string; real: number; implied: number; offPct: number }[];
  /** what the user should be asked next */
  actions: string[]; message: string;
}

export function calibrateScale(refs: ScaleRef[], opts: { tolerancePct?: number } = {}): Calibration {
  const tol = opts.tolerancePct ?? 2.5;
  const rows = refs.filter(r => r.recon > 0).map(r => ({ label: r.label, real: parseLength(r.real), implied: parseLength(r.real) / r.recon }));
  if (rows.length === 0) return { ok: false, scale: NaN, spreadPct: NaN, perRef: [], actions: ['Give at least 2 reference lengths (a door width, a long wall, floor to ceiling).'], message: 'No usable references.' };
  const sorted = rows.map(r => r.implied).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const perRef = rows.map(r => ({ label: r.label, real: r.real, implied: r.implied, offPct: (r.implied / median - 1) * 100 }));
  const spreadPct = Math.max(...perRef.map(r => Math.abs(r.offPct)));
  const actions: string[] = [];
  if (rows.length < 2) actions.push('Only one reference: there is nothing to cross-check it against. Measure a second feature, ideally in another direction and far from the first.');
  const bad = perRef.filter(r => Math.abs(r.offPct) > tol);
  for (const b of bad) actions.push(`"${b.label}" implies a scale ${Math.abs(b.offPct).toFixed(1)}% ${b.offPct > 0 ? 'larger' : 'smaller'} than the others. Re-measure it. If it holds, re-film that area: the reconstruction is stretched there.`);
  if (rows.length >= 2 && !bad.length && rows.length < 3) actions.push('Two references agree. Add a third measurement you do not use for scaling, to verify the result.');
  // least-squares scale in log space would weight long references more; the median is robust to one bad reference
  const kept = perRef.filter(r => Math.abs(r.offPct) <= tol);
  const scale = kept.length ? kept.reduce((a, r) => a + r.implied, 0) / kept.length : median;
  const ok = rows.length >= 2 && bad.length === 0;
  return { ok, scale, spreadPct, perRef, actions, message: ok ? `Scale ${scale.toFixed(4)} from ${rows.length} references, agreeing within ${spreadPct.toFixed(1)}%.` : `References do not agree well enough (worst ${spreadPct.toFixed(1)}%).` };
}

/** Recapture requests from reconstruction diagnostics: the app names the area, the user re-films it. */
export interface CaptureDiag { area: string; coverage?: number; blur?: number; parallax?: number; textureless?: boolean; reprojErrPx?: number; seen?: number }
export function recaptureRequests(d: CaptureDiag[]): string[] {
  const out: string[] = [];
  for (const a of d) {
    if (a.seen !== undefined && a.seen < 3) out.push(`${a.area}: barely seen (${a.seen} frames). Pan slowly across it, including the corners.`);
    if (a.coverage !== undefined && a.coverage < 0.7) out.push(`${a.area}: only ${(a.coverage * 100).toFixed(0)}% covered. Film the missing wall and the floor line.`);
    if (a.blur !== undefined && a.blur > 0.5) out.push(`${a.area}: motion blur. Move slower or hold steadier.`);
    if (a.parallax !== undefined && a.parallax < 0.1) out.push(`${a.area}: filmed from one spot. Walk sideways along it instead of turning in place.`);
    if (a.textureless) out.push(`${a.area}: blank walls reconstruct badly. Include baseboards, door frames and the floor edge in frame.`);
    if (a.reprojErrPx !== undefined && a.reprojErrPx > 2) out.push(`${a.area}: the reconstruction disagrees with itself here (${a.reprojErrPx.toFixed(1)} px). Re-film this area slowly.`);
  }
  return out;
}
