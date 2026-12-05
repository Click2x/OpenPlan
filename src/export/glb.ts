import type { Mesh } from '../core';

const lin = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => +Math.pow(c / 255, 2.2).toFixed(4)); };
/** Binary glTF 2.0. Meters, Y up. Opens in Blender, Quick Look/Scene Viewer AR, three.js, Unity, Unreal. */
export function toGlb(meshes: Mesh[], title = 'home'): Uint8Array {
  const bufs: Uint8Array[] = [], views: object[] = [], accessors: object[] = [], materials: object[] = [], gm: object[] = [], nodes: object[] = [];
  let offset = 0;
  const add = (data: Float32Array) => { const b = new Uint8Array(data.buffer); views.push({ buffer: 0, byteOffset: offset, byteLength: b.length, target: 34962 }); bufs.push(b); offset += b.length; return views.length - 1; };
  for (const m of meshes) {
    const tris = m.indices.length / 3; if (!tris) continue;
    const pos = new Float32Array(tris * 9), nor = new Float32Array(tris * 9);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let t = 0; t < tris; t++) {
      const P = [0, 1, 2].map(k => m.indices[t * 3 + k] * 3).map(i => [m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
      const u = P[1].map((c, i) => c - P[0][i]), w = P[2].map((c, i) => c - P[0][i]);
      let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...n) || 1; n = n.map(c => c / l);
      P.forEach((p, k) => { pos.set(p, t * 9 + k * 3); nor.set(n, t * 9 + k * 3); p.forEach((c, i) => { min[i] = Math.min(min[i], c); max[i] = Math.max(max[i], c); }); });
    }
    const pv = add(pos), nv = add(nor);
    accessors.push({ bufferView: pv, componentType: 5126, count: tris * 3, type: 'VEC3', min, max }, { bufferView: nv, componentType: 5126, count: tris * 3, type: 'VEC3' });
    const a = accessors.length - 2;
    materials.push({ name: m.name, pbrMetallicRoughness: { baseColorFactor: [...lin(m.color), m.alpha], metallicFactor: 0, roughnessFactor: 0.9 }, doubleSided: true, ...(m.alpha < 1 && { alphaMode: 'BLEND' }) });
    gm.push({ name: m.name, primitives: [{ attributes: { POSITION: a, NORMAL: a + 1 }, material: materials.length - 1 }] });
    nodes.push({ name: m.name, mesh: gm.length - 1 });
  }
  const root = { name: title, scale: [0.0254, 0.0254, 0.0254], children: nodes.map((_, i) => i + 1) };
  const json = JSON.stringify({ asset: { version: '2.0', generator: 'OpenPlan' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [root, ...nodes], meshes: gm, materials, accessors, bufferViews: views, buffers: [{ byteLength: offset }] });
  const jb = new TextEncoder().encode(json + ' '.repeat((4 - (json.length % 4)) % 4)); // note: ascii-safe titles only
  const jpad = new Uint8Array(Math.ceil(jb.length / 4) * 4).fill(0x20); jpad.set(jb);
  const bin = new Uint8Array(Math.ceil(offset / 4) * 4); let o = 0; for (const b of bufs) { bin.set(b, o); o += b.length; }
  const total = 12 + 8 + jpad.length + 8 + bin.length, out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jpad.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jpad, 20);
  const p = 20 + jpad.length; dv.setUint32(p, bin.length, true); dv.setUint32(p + 4, 0x004e4942, true); out.set(bin, p + 8);
  return out;
}
