// IFC4 (STEP) export: project > site > building > storey, one IfcSpace per room (with area), one IfcWall per wall face
// with real voids filled by IfcDoor/IfcWindow, and furniture as IfcFurniture. Geometry is in world coordinates, SI metres.
import type { Home } from '../core';
import { buildHome, validateHome, polyToWorld, toWorld, vecToWorld, footprint, itemOf, partsOf, partZ, polyArea, add, mul, v, type V, DEFAULT_DOOR_H } from '../core';

const M = 0.0254;
const num = (n: number) => { const s = (n * M).toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0'); return s.includes('.') ? s : s + '.0'; };
const raw = (n: number) => { const s = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0'); return s.includes('.') ? s : s + '.0'; };
const str = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, c => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\`)}'`;
const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function guid(seed: string): string { // deterministic 128-bit hash -> 22-char IFC GlobalId
  let h = [0x811c9dc5, 0x1b873593, 0xcc9e2d51, 0x85ebca6b];
  for (let i = 0; i < seed.length; i++) for (let k = 0; k < 4; k++) { h[k] = Math.imul(h[k] ^ (seed.charCodeAt(i) + k * 31), 0x01000193 + k * 2); h[k] = (h[k] << 13 | h[k] >>> 19) >>> 0; }
  const bytes = h.flatMap(x => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
  let out = '', bits = '';
  bytes.forEach(b => bits += b.toString(2).padStart(8, '0'));
  out += B64[parseInt(bits.slice(0, 2), 2)]; for (let i = 2; i < 128; i += 6) out += B64[parseInt(bits.slice(i, i + 6), 2)];
  return out;
}

export function toIfc(home: Home, o: { furniture?: boolean } = {}): string {
  const hg = buildHome(home), val = validateHome(home, hg), L: string[] = []; let n = 0;
  const e = (body: string) => { L.push(`#${++n}=${body};`); return n; };
  const ref = (i: number) => `#${i}`;
  const pt3 = (x: number, y: number, z: number) => e(`IFCCARTESIANPOINT((${num(x)},${num(y)},${num(z)}))`);
  const pt2 = (x: number, y: number) => e(`IFCCARTESIANPOINT((${num(x)},${num(y)}))`);
  const origin = pt3(0, 0, 0), dirZ = e('IFCDIRECTION((0.,0.,1.))'), dirX = e('IFCDIRECTION((1.,0.,0.))');
  const axis = e(`IFCAXIS2PLACEMENT3D(${ref(origin)},${ref(dirZ)},${ref(dirX)})`);
  const owner: string = '$';
  const person = (name: string) => name;
  void person;
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${ref(axis)},$)`);
  const body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ref(ctx)},$,.MODEL_VIEW.,$)`);
  const units = e(`IFCUNITASSIGNMENT((${[e('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'), e('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'), e('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'), e('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')].map(ref).join(',')}))`);
  const project = e(`IFCPROJECT('${guid('project')}',${owner},${str(home.name)},$,$,$,$,(${ref(ctx)}),${ref(units)})`);
  const place = (rel?: number) => e(`IFCLOCALPLACEMENT(${rel ? ref(rel) : '$'},${ref(axis)})`);
  const sitePl = place(), site = e(`IFCSITE('${guid('site')}',${owner},'Site',$,$,${ref(sitePl)},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bldPl = place(sitePl), building = e(`IFCBUILDING('${guid('building')}',${owner},${str(home.name)},$,$,${ref(bldPl)},$,$,.ELEMENT.,$,$,$)`);
  const stPl = place(bldPl), storey = e(`IFCBUILDINGSTOREY('${guid('storey')}',${owner},'Level 1',$,$,${ref(stPl)},$,$,.ELEMENT.,0.)`);
  const agg = (parent: number, kids: number[], seed: string) => e(`IFCRELAGGREGATES('${guid('agg' + seed)}',${owner},$,$,${ref(parent)},(${kids.map(ref).join(',')}))`);
  agg(project, [site], 'a'); agg(site, [building], 'b'); agg(building, [storey], 'c');

  // extrusion of a plan polygon (world inches) from z0 to z1 inches
  const solid = (poly: V[], z0: number, z1: number) => {
    const pts = polyArea(poly) >= 0 ? poly : [...poly].reverse();
    const pl = e(`IFCPOLYLINE((${[...pts, pts[0]].map(p => ref(pt2(p.x, p.y))).join(',')}))`);
    const prof = e(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${ref(pl)})`);
    const ax = e(`IFCAXIS2PLACEMENT3D(${ref(pt3(0, 0, z0))},${ref(dirZ)},${ref(dirX)})`);
    const ex = e(`IFCEXTRUDEDAREASOLID(${ref(prof)},${ref(ax)},${ref(dirZ)},${num(z1 - z0)})`);
    const rep = e(`IFCSHAPEREPRESENTATION(${ref(body)},'Body','SweptSolid',(${ref(ex)}))`);
    return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${ref(rep)}))`);
  };
  const contained: number[] = [], spaces: number[] = [];
  const rect = (a: V, d: V, nrm: V, s0: number, s1: number, t0: number, t1: number): V[] => { const p = (s: number, t: number) => add(add(a, mul(d, s)), mul(nrm, t)); return [p(s0, t0), p(s1, t0), p(s1, t1), p(s0, t1)]; };

  for (const rg of hg.rooms) {
    const id = rg.room.id, w = polyToWorld(hg, id, rg.poly), area = Math.abs(polyArea(w)) * M * M;
    const sp = e(`IFCSPACE('${guid('space' + id)}',${owner},${str(rg.room.name)},$,$,${ref(place(stPl))},${ref(solid(w, 0, rg.ceiling))},$,.ELEMENT.,.INTERNAL.,$)`);
    spaces.push(sp);
    const q = e(`IFCQUANTITYAREA('NetFloorArea',$,$,${area.toFixed(4)},$)`), q2 = e(`IFCQUANTITYLENGTH('Height',$,$,${num(rg.ceiling)},$)`);
    const set = e(`IFCELEMENTQUANTITY('${guid('qto' + id)}',${owner},'Qto_SpaceBaseQuantities',$,$,(${ref(q)},${ref(q2)}))`);
    e(`IFCRELDEFINESBYPROPERTIES('${guid('rdp' + id)}',${owner},$,$,(${ref(sp)}),${ref(set)})`);
    const st = val.rooms.find(r => r.id === id)!;
    const pv = e(`IFCPROPERTYSINGLEVALUE('VerificationStatus',$,IFCLABEL(${str(st.status)}),$)`);
    const ps = e(`IFCPROPERTYSET('${guid('pset' + id)}',${owner},'OpenPlan',$,(${ref(pv)}))`);
    e(`IFCRELDEFINESBYPROPERTIES('${guid('rdp2' + id)}',${owner},$,$,(${ref(sp)}),${ref(ps)})`);

    rg.edges.forEach((ed, ei) => {
      const a = toWorld(hg, id, ed.a), d = vecToWorld(hg, id, ed.dir), nrm = mul(vecToWorld(hg, id, ed.nIn), -1), t = rg.thickness;
      const wall = e(`IFCWALL('${guid('wall' + id + ed.id)}',${owner},${str(`${rg.room.name} wall ${ei + 1}`)},$,$,${ref(place(stPl))},${ref(solid(rect(a, d, nrm, 0, ed.len, 0, t), 0, rg.ceiling))},$,.STANDARD.)`);
      contained.push(wall);
      for (const o of hg.openings.filter(x => x.room === id && x.edge.id === ed.id)) {
        const z0 = o.op.kind === 'window' ? o.sill : 0, z1 = z0 + (o.op.kind === 'window' ? o.height : Math.min(o.height || DEFAULT_DOOR_H, rg.ceiling));
        const vp = rect(a, d, nrm, o.offset, o.offset + o.width, -0.5, t + 0.5);
        const open = e(`IFCOPENINGELEMENT('${guid('open' + id + o.op.id)}',${owner},${str((o.op.label ?? o.op.id) + ' opening')},$,$,${ref(place(stPl))},${ref(solid(vp, z0, z1))},$,.OPENING.)`);
        e(`IFCRELVOIDSELEMENT('${guid('void' + id + o.op.id)}',${owner},$,$,${ref(wall)},${ref(open)})`);
        const fp = rect(a, d, nrm, o.offset, o.offset + o.width, t / 2 - 1, t / 2 + 1);
        const nm = str(o.op.label ?? o.op.id), g = `'${guid('fill' + id + o.op.id)}'`;
        const fill = o.op.kind === 'window'
          ? e(`IFCWINDOW(${g},${owner},${nm},$,$,${ref(place(stPl))},${ref(solid(fp, z0, z1))},$,${num(z1 - z0)},${num(o.width)},.WINDOW.,.NOTDEFINED.,$)`)
          : e(`IFCDOOR(${g},${owner},${nm},$,$,${ref(place(stPl))},${ref(solid(fp, z0, z1))},$,${num(z1 - z0)},${num(o.width)},.DOOR.,.NOTDEFINED.,$)`);
        e(`IFCRELFILLSELEMENT('${guid('rfe' + id + o.op.id)}',${owner},$,$,${ref(open)},${ref(fill)})`);
        contained.push(fill);
      }
    });
  }
  if (o.furniture) for (const pl of home.placements) {
    const it = itemOf(home, pl); if (!it || !hg.byId.has(pl.room)) continue;
    const parts = footprint(it, pl).map(q => polyToWorld(hg, pl.room, q));
    const tops = partsOf(it, pl.variant).map(q => partZ(it, q).z1); // parts are extruded from the floor to their own top
    const reps = parts.map((p, pi) => { const pts = polyArea(p) >= 0 ? p : [...p].reverse(); const pline = e(`IFCPOLYLINE((${[...pts, pts[0]].map(q => ref(pt2(q.x, q.y))).join(',')}))`); const prof = e(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${ref(pline)})`); const ex = e(`IFCEXTRUDEDAREASOLID(${ref(prof)},${ref(axis)},${ref(dirZ)},${num(tops[pi])})`); return e(`IFCSHAPEREPRESENTATION(${ref(body)},'Body','SweptSolid',(${ref(ex)}))`); });
    const shape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${reps.map(ref).join(',')}))`);
    contained.push(e(`IFCFURNITURE('${guid('furn' + pl.id)}',${owner},${str(it.name)},$,$,${ref(place(stPl))},${ref(shape)},$,$)`));
  }
  e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid('contain')}',${owner},$,$,(${contained.map(ref).join(',')}),${ref(storey)})`);
  agg(storey, spaces, 'spaces');
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');\nFILE_NAME(${str(home.name + '.ifc')},'${new Date(0).toISOString().slice(0, 19)}',(''),(''),'OpenPlan','OpenPlan','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}
void raw; void v;
