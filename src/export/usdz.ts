import type { Mesh } from '../core';
import { zipStored } from './zip';

const id = (s: string, i: number) => 'm' + i + '_' + s.replace(/[^A-Za-z0-9_]+/g, '_');
const col = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => +(c / 255).toFixed(4)); };
/** USDZ for Apple Quick Look / AR: a USDA scene (UsdPreviewSurface materials, meters, Y up) in an aligned, uncompressed package. */
export function toUsdz(meshes: Mesh[], title = 'home'): Uint8Array {
  const S = 0.0254, L: string[] = [`#usda 1.0`, `(`, `    defaultPrim = "Home"`, `    metersPerUnit = 1`, `    upAxis = "Y"`, `    doc = "OpenPlan export"`, `)`, ``, `def Xform "Home" (kind = "assembly")`, `{`];
  const mats: string[] = [];
  meshes.forEach((m, i) => {
    if (!m.indices.length) return;
    const name = id(m.name, i), c = col(m.color), n = m.indices.length / 3;
    const pts: string[] = []; for (let k = 0; k < m.positions.length; k += 3) pts.push(`(${(m.positions[k] * S).toFixed(5)}, ${(m.positions[k + 1] * S).toFixed(5)}, ${(m.positions[k + 2] * S).toFixed(5)})`);
    L.push(`    def Mesh "${name}" (`, `        prepend apiSchemas = ["MaterialBindingAPI"]`, `    )`, `    {`,
      `        int[] faceVertexCounts = [${Array(n).fill(3).join(', ')}]`, `        int[] faceVertexIndices = [${m.indices.join(', ')}]`, `        point3f[] points = [${pts.join(', ')}]`,
      `        uniform token subdivisionScheme = "none"`, `        bool doubleSided = true`, `        color3f[] primvars:displayColor = [(${c.join(', ')})]`,
      `        rel material:binding = </Home/Looks/${name}_mat>`, `    }`);
    mats.push(`        def Material "${name}_mat"`, `        {`, `            token outputs:surface.connect = </Home/Looks/${name}_mat/Surface.outputs:surface>`,
      `            def Shader "Surface"`, `            {`, `                uniform token info:id = "UsdPreviewSurface"`, `                color3f inputs:diffuseColor = (${c.join(', ')})`,
      `                float inputs:opacity = ${m.alpha}`, `                float inputs:roughness = 0.9`, `                float inputs:metallic = 0`, `                token outputs:surface`, `            }`, `        }`);
  });
  L.push(`    def Scope "Looks"`, `    {`, ...mats, `    }`, `}`, ``);
  return zipStored([{ name: 'home.usda', data: new TextEncoder().encode(L.join('\n')) }], 64);
}
void 0;
