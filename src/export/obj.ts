import type { Mesh } from '../core';
const id = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_');
/** Wavefront OBJ + MTL, meters, Y up. For Blender, SketchUp, Rhino, Cinema 4D. */
export function toObj(meshes: Mesh[], mtlName = 'home.mtl'): { obj: string; mtl: string } {
  const obj: string[] = [`# OpenPlan export (meters, Y up)`, `mtllib ${mtlName}`], mtl: string[] = [];
  let base = 1; const S = 0.0254, seen = new Set<string>();
  for (const m of meshes) {
    const mat = `${id(m.color.slice(1))}_${Math.round(m.alpha * 100)}`;
    if (!seen.has(mat)) { seen.add(mat); const n = parseInt(m.color.slice(1), 16); mtl.push(`newmtl ${mat}`, `Kd ${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => (c / 255).toFixed(4)).join(' ')}`, `d ${m.alpha}`, ''); }
    obj.push(`o ${id(m.name)}`, `usemtl ${mat}`);
    for (let i = 0; i < m.positions.length; i += 3) obj.push(`v ${(m.positions[i] * S).toFixed(5)} ${(m.positions[i + 1] * S).toFixed(5)} ${(m.positions[i + 2] * S).toFixed(5)}`);
    for (let i = 0; i < m.indices.length; i += 3) obj.push(`f ${m.indices[i] + base} ${m.indices[i + 1] + base} ${m.indices[i + 2] + base}`);
    base += m.positions.length / 3;
  }
  return { obj: obj.join('\n') + '\n', mtl: mtl.join('\n') };
}
