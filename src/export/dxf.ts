import type { Home } from '../core';
import { buildHome, polyToWorld, toWorld, vecToWorld, footprint, itemOf, obstaclePoly, centroid, add, mul, dot, dirDeg, v, type V } from '../core';
import { ftin } from './planSvg';

/** 2D plan as ASCII DXF (R12 entities: LINE/ARC/TEXT; inches). Opens in AutoCAD, LibreCAD, Rhino, SketchUp, Fusion, Revit link. */
export function toDxf(home: Home, o: { furniture?: boolean; dims?: boolean } = {}): string {
  const hg = buildHome(home), e: string[] = [];
  const line = (layer: string, a: V, b: V) => e.push('0', 'LINE', '8', layer, '10', f(a.x), '20', f(a.y), '30', '0', '11', f(b.x), '21', f(b.y), '31', '0');
  const text = (layer: string, p: V, h: number, s: string) => e.push('0', 'TEXT', '8', layer, '10', f(p.x), '20', f(p.y), '30', '0', '40', f(h), '1', s.replace(/[\r\n]/g, ' '), '72', '1', '11', f(p.x), '21', f(p.y), '31', '0');
  const f = (n: number) => n.toFixed(3);
  const loop = (layer: string, pts: V[]) => pts.forEach((p, i) => line(layer, p, pts[(i + 1) % pts.length]));
  for (const rg of hg.rooms) {
    const id = rg.room.id, w = polyToWorld(hg, id, rg.poly);
    loop('WALLS-INNER', w);
    // outer face: miter-offset each vertex outward by the wall thickness
    const T = rg.thickness, n = rg.edges.length, outer: V[] = [];
    for (let i = 0; i < n; i++) {
      const e0 = rg.edges[(i + n - 1) % n], e1 = rg.edges[i];
      const n0 = vecToWorld(hg, id, mul(e0.nIn, -1)), n1 = vecToWorld(hg, id, mul(e1.nIn, -1)), k = T / (1 + dot(n0, n1));
      outer.push(add(w[i], mul(add(n0, n1), k)));
    }
    loop('WALLS-OUTER', outer);
    text('ROOM-NAMES', centroid(w), 6, rg.room.name);
    if (o.dims !== false) for (const ed of rg.edges) { const a = toWorld(hg, id, ed.a), b = toWorld(hg, id, ed.b), nn = vecToWorld(hg, id, ed.nIn); if (ed.len > 30) text('DIMS', v((a.x + b.x) / 2 - nn.x * (T + 5), (a.y + b.y) / 2 - nn.y * (T + 5)), 3.5, ftin(ed.len)); }
    if (o.furniture) for (const ob of rg.room.obstacles) loop('OBSTACLES', polyToWorld(hg, id, obstaclePoly(ob)));
  }
  for (const op of hg.openings) {
    const a = toWorld(hg, op.room, op.a), b = toWorld(hg, op.room, op.b);
    line(op.op.kind === 'window' ? 'WINDOWS' : 'DOORS', a, b);
    if (op.hinge && op.swingPoly) {
      const h = toWorld(hg, op.room, op.hinge), closed = vecToWorld(hg, op.room, op.op.hinge === 'start' ? op.edge.dir : mul(op.edge.dir, -1)), open = vecToWorld(hg, op.room, op.swingsIn ? op.edge.nIn : op.nOut);
      let s = dirDeg(closed), t = dirDeg(open); const sweep = ((t - s + 540) % 360) - 180;
      if (sweep < 0) [s, t] = [t, s];
      e.push('0', 'ARC', '8', 'SWINGS', '10', f(h.x), '20', f(h.y), '30', '0', '40', f(op.op.radius ?? op.width), '50', f((s + 360) % 360), '51', f((t + 360) % 360));
      line('SWINGS', h, add(h, mul(open, op.op.radius ?? op.width)));
    }
  }
  if (o.furniture) for (const pl of home.placements) {
    const it = itemOf(home, pl); if (!it || !hg.byId.has(pl.room)) continue;
    const parts = footprint(it, pl).map(q => polyToWorld(hg, pl.room, q)); parts.forEach(q => loop('FURNITURE', q));
    text('FURNITURE-NAMES', centroid(parts.flat()), 3.5, it.name);
  }
  const layers: [string, number][] = [['WALLS-INNER', 7], ['WALLS-OUTER', 7], ['DOORS', 5], ['WINDOWS', 4], ['SWINGS', 3], ['OBSTACLES', 1], ['FURNITURE', 2], ['FURNITURE-NAMES', 8], ['ROOM-NAMES', 8], ['DIMS', 8]];
  const table = ['0', 'TABLE', '2', 'LTYPE', '70', '1', '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0', '0', 'ENDTAB',
    '0', 'TABLE', '2', 'LAYER', '70', String(layers.length), ...layers.flatMap(([n, c]) => ['0', 'LAYER', '2', n, '70', '0', '62', String(c), '6', 'CONTINUOUS']), '0', 'ENDTAB'];
  return ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '1', '0', 'ENDSEC', '0', 'SECTION', '2', 'TABLES', ...table, '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...e, '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
}
