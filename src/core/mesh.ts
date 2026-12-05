// Triangle meshes from Part3, in a Y-up frame (x, height, -y) that glTF/OBJ/Three all use.
import type { Part3 } from './model3d';
import { V, polyArea, cross, sub } from './geom';

export interface Mesh { name: string; color: string; alpha: number; positions: number[]; indices: number[] }

function earClip(p: V[]): number[] { // simple polygon, CCW, returns triangle index triples
  const idx = p.map((_, i) => i), out: number[] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = p[i0], b = p[i1], c = p[i2];
      if (cross(sub(b, a), sub(c, b)) <= 1e-9) continue; // reflex or degenerate
      const inside = idx.some(j => { if (j === i0 || j === i1 || j === i2) return false; const q = p[j];
        const d1 = cross(sub(b, a), sub(q, a)), d2 = cross(sub(c, b), sub(q, b)), d3 = cross(sub(a, c), sub(q, c));
        return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9; });
      if (inside) continue;
      out.push(i0, i1, i2); idx.splice(k, 1); clipped = true; break;
    }
    if (!clipped) { out.push(idx[0], idx[1], idx[2]); idx.splice(1, 1); } // degenerate input: do not hang
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** One mesh per (group, name, colour). Wound counter-clockwise seen from outside. */
export function buildMeshes(parts: Part3[]): Mesh[] {
  const meshes = new Map<string, Mesh>();
  for (const part of parts) {
    const key = `${part.group}|${part.name}|${part.color}|${part.alpha ?? 1}`;
    let m = meshes.get(key);
    if (!m) meshes.set(key, m = { name: `${part.group} / ${part.name}`, color: part.color, alpha: part.alpha ?? 1, positions: [], indices: [] });
    const poly = polyArea(part.poly) >= 0 ? part.poly : [...part.poly].reverse(); // CCW in plan
    const base = () => m!.positions.length / 3;
    const vert = (p: V, h: number) => m!.positions.push(p.x, h, -p.y);
    const face = (h: number, up: boolean) => {
      const b = base(); poly.forEach(p => vert(p, h));
      for (let i = 0; i < 3; i++) void i;
      const tri = earClip(poly);
      for (let i = 0; i < tri.length; i += 3) up ? m!.indices.push(b + tri[i], b + tri[i + 1], b + tri[i + 2]) : m!.indices.push(b + tri[i], b + tri[i + 2], b + tri[i + 1]);
    };
    if (part.y1 > part.y0 + 1e-6) {
      face(part.y1, true); face(part.y0, false);
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], c = poly[(i + 1) % poly.length], b = base();
        vert(a, part.y0); vert(c, part.y0); vert(c, part.y1); vert(a, part.y1);
        m.indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
    } else if (part.face === 'down') face(part.y0, false); else face(part.y0, true);
  }
  return [...meshes.values()];
}
