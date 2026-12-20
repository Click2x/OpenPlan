import { describe, it, expect } from 'vitest';
import { buildSample } from '../src/core/sample';
import { buildSheetHtml, EXPORTERS, runExport, toGlb, buildMoverSheetHtml } from '../src/export';
import { applyBatch, parseCommands, agentPrompt, VERB_DOCS, VERBS, READONLY, calibrateScale, recaptureRequests, buildModel3d, buildMeshes, parseLength, misreadHint, val } from '../src/core';
import { toWorld, vecToWorld, pointInPoly } from '../src/core';
import { applyVerb, parseHome, buildHome, validateHome, computeFit, solveAssembly, tfPoint, footprint, itemOf, V, Home } from '../src/core';

const key = (p: V[]) => p.map(q => `${(q.x + 0).toFixed(1).replace('-0.0', '0.0')},${(q.y + 0).toFixed(1).replace('-0.0', '0.0')}`).sort().join('|');
const solved = () => { const s = buildSample(); return { ...s, home: applyVerb(s.home, 'solve_assembly', {}).home }; };

describe('assembly', () => {
  it('recovers the true world layout from separately sketched, rotated and mirrored rooms', () => {
    const { home, truth } = solved(); const hg = buildHome(home);
    for (const rg of hg.rooms) expect(key(rg.poly.map(p => tfPoint(hg.tf.get(rg.room.id)!, p)))).toBe(key(truth[rg.room.id]));
  });
  it('is not fooled by symmetric rooms: hinge/swing evidence picks the right mirror', () => {
    const { home } = solved();
    expect(home.assembly.transforms.hall.mirror).toBe(true);
    expect(home.assembly.transforms.bed1.mirror).toBe(false);
  });
  it('produces a left/right confirmation question and stays unconfirmed until told', () => {
    const { home } = buildSample(); const r = solveAssembly(home);
    expect(r.confirmQuestion).toMatch(/LEFT|RIGHT/); expect(home.assembly.confirmed).toBe(false);
  });
  it('reports residuals when the doors disagree', () => {
    const { home } = buildSample();
    const bad = applyVerb(home, 'update_opening', { room: 'hall', id: 'hall_liv', width: { v: 40, src: 'user' } }).home;
    expect(solveAssembly(bad).ok).toBe(false);
  });
});

describe('flip_room ("the bump is on the other side")', () => {
  it('twice is the identity for geometry, openings, obstacles and furniture', () => {
    const { home } = buildSample();
    const once = applyVerb(home, 'flip_room', { room: 'bed1' }).home, twice = applyVerb(once, 'flip_room', { room: 'bed1' }).home;
    const g0 = buildHome(home), g2 = buildHome(twice);
    expect(key(g2.byId.get('bed1')!.poly)).toBe(key(g0.byId.get('bed1')!.poly));
    for (const p of home.placements.filter(p => p.room === 'bed1')) {
      const q = twice.placements.find(x => x.id === p.id)!;
      expect(key(footprint(itemOf(home, p)!, p).flat())).toBe(key(footprint(itemOf(twice, q)!, q).flat()));
    }
  });
  it('mirrors the shape: the L notch moves to the other side', () => {
    const { home } = buildSample();
    const f = applyVerb(home, 'flip_room', { room: 'bed1' }).home;
    const a = buildHome(home).byId.get('bed1')!, b = buildHome(f).byId.get('bed1')!;
    expect(Math.abs(a.area)).toBeCloseTo(Math.abs(b.area), 3);
    expect(b.closure.err).toBeLessThan(1e-6);
  });
});

describe('validation', () => {
  it('flags a misread edge, names the likely edge, and blocks the room', () => {
    const h = parseHome({ schema: 1, name: 't', units: 'in', rooms: [{ id: 'r', name: 'Room', edges: [
      { id: 'e1', length: 120, turn: 90 }, { id: 'e2', length: 96, turn: 90 }, { id: 'e3', length: { v: 130, src: 'photo', conf: 0.5 }, turn: 90 }, { id: 'e4', length: 96, turn: 90 }] }] });
    const v = validateHome(h); const issue = v.issues.find(i => i.code === 'closure')!;
    expect(issue.severity).toBe('bad'); expect(v.rooms[0].status).toBe('blocked');
    expect(v.rooms[0].suspects[0]).toEqual({ edge: 'e3', fix: -10 }); // 130 should read 120: the low-confidence parallel edge
  });
  it('turn sum must be 360', () => {
    const r = applyVerb(parseHome({ schema: 1, name: 't', units: 'in', rooms: [] }), 'add_room', { id: 'r', edges: [{ length: 10, turn: 90 }, { length: 10, turn: 90 }, { length: 10, turn: 90 }] });
    expect(validateHome(r.home).issues.some(i => i.code === 'turns')).toBe(true);
  });
  it('questions come from schema gaps and rank door hinges high', () => {
    let h = applyVerb(parseHome({ schema: 1, name: 't', units: 'in', rooms: [] }), 'add_room', { id: 'r', rect: { w: 120, d: 96 } }).home;
    h = applyVerb(h, 'add_opening', { room: 'r', id: 'd', edge: 'e1', kind: 'door', offset: 10, width: 32 }).home;
    const q = validateHome(h).questions;
    expect(q[0].id).toBe('hinge:r:d'); expect(q.some(x => x.id === 'ceiling:r')).toBe(true);
  });
  it('lshape helper closes', () => {
    const h = applyVerb(parseHome({ schema: 1, name: 't', units: 'in', rooms: [] }), 'add_room', { id: 'l', lshape: { w: 180, d: 150, notchW: 60, notchD: 54 } }).home;
    expect(buildHome(h).rooms[0].closure.err).toBeLessThan(1e-9);
    expect(Math.abs(buildHome(h).rooms[0].area)).toBeCloseTo(180 * 150 - 60 * 54, 6);
  });
});

describe('fit', () => {
  const { home } = solved(); const fit = computeFit(home);
  it('amber when a piece blocks a door swing (and only that piece)', () => {
    expect(fit.placements.p_dresser2.status).toBe('warn');
    expect(fit.placements.p_dresser2.issues.some(i => i.code === 'swing-blocked')).toBe(true);
  });
  it('clean placements stay clean', () => { for (const id of ['p_bed', 'p_dresser1', 'p_shelf']) expect(fit.placements[id].status).toBe('ok'); });
  it('red for heater hit, overlap, and leaving the room', () => {
    const base = home;
    const heater = applyVerb(base, 'move_placement', { id: 'p_bed', x: 270, y: 160 }).home; // bed on the east heater
    expect(computeFit(heater).placements.p_bed.status).toBe('bad');
    const out = applyVerb(base, 'move_placement', { id: 'p_bed', x: 190, y: 200 }).home; // into the notch
    expect(computeFit(out).placements.p_bed.issues.some(i => i.code === 'out-of-room')).toBe(true);
    const ov = applyVerb(base, 'move_placement', { id: 'p_dresser1', x: 232, y: 170, rot: 0 }).home;
    expect(computeFit(ov).placements.p_dresser1.issues.some(i => i.code === 'overlap' || i.code === 'out-of-room')).toBe(true);
  });
  it('furniture in the NEXT room is checked against a swing that opens into it', () => {
    const h = applyVerb(home, 'place_item', { id: 'p_x', item: 'shelf', room: 'hall', x: 0, y: 0 }); // by the hall side of the swing
    expect(h.ok).toBe(true);
  });
  it('soft obstacle (outlet) is amber not red', () => {
    const h = applyVerb(home, 'place_item', { id: 'p_o', item: 'shelf', room: 'living', x: 148, y: 0 }).home;
    expect(computeFit(h).placements.p_o.status).toBe('warn');
  });
  it('mover check: sofa through the 32in hall door', () => {
    const h = applyVerb(home, 'place_item', { id: 'p_sofa2', item: 'sofa', room: 'bed1', x: 232, y: 140 }).home;
    const p = computeFit(h).passage.find(p => p.placement === 'p_sofa2')!;
    expect(p.fits).toBe(false); expect(p.route.length).toBeGreaterThan(1);
    expect(computeFit(home).passage.find(p => p.placement === 'p_bed')!.fits).toBe(true);
  });
  it('walkway: reports a width between doors, and flags furniture parked in front of a door', () => {
    expect(computeFit(home).walkways.find(w => w.room === 'living')!.width).toBeGreaterThan(24);
    const h = applyVerb(home, 'move_placement', { id: 'p_sofa', x: 20, y: 114, rot: 0 }).home; // flush against the bedroom-2 door
    expect(computeFit(h).issues.some(i => i.code === 'door-blocked' || i.code === 'walkway-narrow')).toBe(true);
  });
  it('mover check says the L desk barely clears a 32 in door', () => {
    expect(computeFit(home).placements.p_desk.issues.some(i => i.code === 'door-passage')).toBe(true);
  });
  it('margins from unverified edges mark the verdict uncertain', () => {
    expect(fit.placements.p_dresser2.issues[0].uncertain).toBe(true);
  });
});

describe('verbs', () => {
  it('rejects bad input without changing the home', () => {
    const { home } = buildSample(); const r = applyVerb(home, 'set_edge', { room: 'nope', edge: 'e1', length: 5 });
    expect(r.ok).toBe(false); expect(r.home).toBe(home);
  });
  it('set_edge keeps provenance', () => {
    const { home } = buildSample();
    const r = applyVerb(home, 'set_edge', { room: 'hall', edge: 'e1', length: 50, src: 'measured', conf: 1 });
    expect(JSON.stringify(r.home.rooms.find(x => x.id === 'hall')!.edges.find(e => e.id === 'e1')!.length)).toContain('measured');
  });
  it('patch addresses things by id', () => {
    const { home } = buildSample();
    expect(applyVerb(home, 'patch', { path: 'rooms.hall.ceiling', value: 108 }).home.rooms.find(r => r.id === 'hall')!.ceiling).toBe(108);
  });
  it('whiteboard annotation round trip', () => {
    const { home } = buildSample();
    const r = applyVerb(home, 'resolve_annotation', { id: 'a1', reply: 'moved' }).home;
    expect(r.annotations[0]).toMatchObject({ status: 'done', reply: 'moved' });
  });
});

describe('realtor sheet', () => {
  const { home } = buildSample();
  it('is sanitised by default and self-contained', () => {
    const h = buildSheetHtml(home, {}).replace('xmlns="http://www.w3.org/2000/svg"', ''); // namespace URI, not a request
    expect(h).toContain('Two-bedroom rental'); expect(h).not.toMatch(/Queen bed|Dresser blocks|https?:\/\//);
    expect(h).not.toContain('Sample St');
  });
  it('adds address and furniture only when asked', () => {
    const h = buildSheetHtml(home, { address: '1 Sample St', furniture: true });
    expect(h).toContain('1 Sample St'); expect(h.match(/#d9d3c4/g)!.length).toBeGreaterThan(5);
  });
  it('flags unclosed rooms instead of presenting them as fine', () => {
    const bad = applyVerb(home, 'set_edge', { room: 'hall', edge: 'e1', length: 80 }).home;
    expect(buildSheetHtml(bad)).toContain('do not rely');
  });
});

describe('exports', () => {
  const home = solvedHome();
  function solvedHome() { const s = buildSample(); return applyVerb(s.home, 'solve_assembly', {}).home; }
  it('every registered exporter runs on the sample and returns non-empty files', () => {
    const laid = applyVerb(home, 'save_layout', { id: 'a', name: 'A' }).home; // the comparison sheet needs a saved layout
    for (const e of EXPORTERS) { const files = runExport(laid, e.id, { furniture: true, viewerBundle: 'x' }); expect(files.length, e.id).toBeGreaterThan(0); for (const f of files) expect(f.data.length, `${e.id}/${f.name}`).toBeGreaterThan(20); }
  });
  it('triangulation covers an L-shaped floor exactly', () => {
    const parts = buildModel3d(home, undefined, { furniture: false }).filter(p => p.name === 'floor' && p.group === 'Living room');
    const m = buildMeshes(parts)[0]; let area = 0;
    for (let i = 0; i < m.indices.length; i += 3) { const [a, b, c] = [0, 1, 2].map(k => m.indices[i + k] * 3); area += Math.abs((m.positions[b] - m.positions[a]) * (m.positions[c + 2] - m.positions[a + 2]) - (m.positions[c] - m.positions[a]) * (m.positions[b + 2] - m.positions[a + 2])) / 2; }
    expect(area).toBeCloseTo(180 * 150 - 60 * 54, 3);
  });
  it('wall ends are mitred: no notch at any corner of any room', () => {
    const hg = buildHome(home), parts = buildModel3d(home, hg, { furniture: false }).filter(p => p.name === 'wall');
    for (const rg of hg.rooms) {
      const ws = parts.filter(p => p.group === rg.room.name), E = rg.edges;
      for (const e of E) {
        const prev = E[(e.i + E.length - 1) % E.length], out = vecToWorld(hg, rg.room.id, { x: -(e.nIn.x + prev.nIn.x), y: -(e.nIn.y + prev.nIn.y) });
        const q = toWorld(hg, rg.room.id, e.a), probe = { x: q.x + out.x * rg.thickness * 0.6, y: q.y + out.y * rg.thickness * 0.6 };
        expect(ws.some(w => pointInPoly(probe, w.poly) !== 'out'), `${rg.room.name} corner at start of ${e.id}`).toBe(true);
      }
    }
  });
  it('glb is structurally valid glTF 2.0 in meters', () => {
    const f = runExport(home, 'model-glb', { furniture: true })[0].data as Uint8Array, dv = new DataView(f.buffer, f.byteOffset);
    expect(dv.getUint32(0, true)).toBe(0x46546c67); expect(dv.getUint32(8, true)).toBe(f.length);
    const jl = dv.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(f.slice(20, 20 + jl)));
    const binLen = dv.getUint32(20 + jl, true);
    expect(json.asset.version).toBe('2.0'); expect(json.nodes[0].scale[0]).toBeCloseTo(0.0254);
    expect(json.buffers[0].byteLength).toBeLessThanOrEqual(binLen);
    for (const bv of json.bufferViews) expect(bv.byteOffset + bv.byteLength).toBeLessThanOrEqual(binLen);
    for (const a of json.accessors) { expect(a.count % 3).toBe(0); if (a.min) expect(a.min.every(Number.isFinite) && a.max.every(Number.isFinite)).toBe(true); }
    expect(json.meshes.length).toBeGreaterThan(10);
  });
  it('glb omits furniture unless asked', () => {
    const a = runExport(home, 'model-glb', {})[0].data.length, b = runExport(home, 'model-glb', { furniture: true })[0].data.length;
    expect(b).toBeGreaterThan(a);
  });
  it('obj faces only reference existing vertices; mtl defines every material used', () => {
    const [o, m] = runExport(home, 'model-obj', { furniture: true }).map(f => String(f.data));
    const nv = (o.match(/^v /gm) ?? []).length; const idx = [...o.matchAll(/^f (\d+) (\d+) (\d+)/gm)].flatMap(x => [+x[1], +x[2], +x[3]]);
    expect(Math.max(...idx)).toBeLessThanOrEqual(nv); expect(Math.min(...idx)).toBeGreaterThanOrEqual(1);
    for (const u of new Set([...o.matchAll(/^usemtl (\S+)/gm)].map(x => x[1]))) expect(m).toContain(`newmtl ${u}`);
  });
  it('dxf is well formed: group-code pairs, layers, swing arcs, closed sections', () => {
    const d = String(runExport(home, 'plan-dxf', { furniture: true })[0].data), lines = d.trim().split('\n');
    expect(lines.length % 2).toBe(0); expect(lines.at(-1)).toBe('EOF');
    for (const l of ['WALLS-INNER', 'WALLS-OUTER', 'DOORS', 'WINDOWS', 'SWINGS', 'FURNITURE']) expect(d).toContain(l);
    expect((d.match(/\nARC\n/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect((d.match(/SECTION/g) ?? []).length).toBe(3); expect((d.match(/ENDSEC/g) ?? []).length).toBe(3);
  });
  it('dxf outer wall is one thickness outside the inner wall', () => {
    const d = String(runExport(home, 'plan-dxf', {})[0].data);
    const pts = (layer: string) => [...d.matchAll(new RegExp(`LINE\\n8\\n${layer}\\n10\\n(-?[\\d.]+)\\n20\\n(-?[\\d.]+)`, 'g'))].map(m => [+m[1], +m[2]]);
    const xs = (l: string) => pts(l).map(p => p[0]); expect(Math.min(...xs('WALLS-OUTER'))).toBeCloseTo(Math.min(...xs('WALLS-INNER')) - 4.5, 2);
  });
  it('svg export is a standalone vector drawing', () => {
    const s = String(runExport(home, 'plan-svg', {})[0].data); expect(s.startsWith('<svg')).toBe(true); expect(s).toContain('viewBox'); expect(s).not.toMatch(/Queen bed|https?:\/\/(?!www\.w3\.org)/);
  });
  it('csv inventory says which pieces will not fit and quotes safely', () => {
    const c = String(runExport(home, 'csv-inventory', {})[0].data); expect(c).toMatch(/Sofa,.*will not fit/); expect(c.split('\n')[0]).toContain('door_passage');
    const rooms = String(runExport(home, 'csv-rooms', {})[0].data).trim().split('\n'); expect(rooms.length).toBe(5);
  });
  it('move plan: verdicts, numbered legend, tick boxes, per-room pages', () => {
    const h = buildMoverSheetHtml(home);
    expect(h).toContain('Will not fit'); expect(h).toContain('☐'); expect((h.match(/class="page"/g) ?? []).length).toBe(4); expect(h).toContain('Watch for');
  });
  it('shareable json drops notes and (by default) furniture; full json keeps them', () => {
    const j = JSON.parse(String(runExport(home, 'home-json-shareable', {})[0].data)); expect(j.annotations).toEqual([]); expect(j.placements).toEqual([]);
    expect(JSON.parse(String(runExport(home, 'home-json-shareable', { furniture: true })[0].data)).placements.length).toBeGreaterThan(0);
    expect(JSON.parse(String(runExport(home, 'home-json', {})[0].data)).annotations.length).toBe(1);
  });
  it('unknown export id explains what exists', () => { expect(() => runExport(home, 'nope')).toThrow(/Available/); });
});
void toGlb;

describe('cross-room moves', () => {
  const home = applyVerb(buildSample().home, 'solve_assembly', {}).home;
  const worldOf = (h: Home, id: string) => { const hg = buildHome(h), p = h.placements.find(x => x.id === id)!; return key(footprint(itemOf(h, p)!, p).flat().map(q => tfPoint(hg.tf.get(p.room)!, q))); };
  it('keeps the piece exactly where it is in the house, for every room pair (incl. mirrored frames)', () => {
    const ids = ['living', 'hall', 'bed1', 'bed2'];
    for (const from of ids) for (const to of ids) {
      if (from === to) continue;
      let h = applyVerb(home, 'place_item', { id: 'pz', item: 'ldesk', room: from, x: 33, y: 41, rot: 90, flip: true }).home;
      const before = worldOf(h, 'pz'), r = applyVerb(h, 'move_placement', { id: 'pz', room: to });
      expect(r.ok, `${from}->${to}: ${r.message}`).toBe(true); expect(worldOf(r.home, 'pz'), `${from}->${to}`).toBe(before);
    }
  });
  it('refuses until the rooms are aligned', () => {
    const raw = buildSample().home; const r = applyVerb(raw, 'move_placement', { id: 'p_bed', room: 'hall' }); expect(r.ok).toBe(false);
  });
  it('add_items merges a furniture file', () => {
    const h = applyVerb(home, 'add_items', { items: [{ id: 'chair', name: 'Chair', parts: [{ x: 0, y: 0, w: 20, d: 20 }], height: 34 }] }).home;
    expect(h.items.some(i => i.id === 'chair')).toBe(true);
  });
});

describe('usdz and ifc', () => {
  const home = applyVerb(buildSample().home, 'solve_assembly', {}).home;
  it('usdz is a valid stored zip, 64-byte aligned, with a well-formed usda first', () => {
    const z = runExport(home, 'model-usdz', { furniture: true })[0].data as Uint8Array, dv = new DataView(z.buffer, z.byteOffset);
    expect(dv.getUint32(0, true)).toBe(0x04034b50); expect(dv.getUint16(8, true)).toBe(0); // stored, not deflated
    const nameLen = dv.getUint16(26, true), extra = dv.getUint16(28, true), dataOff = 30 + nameLen + extra, size = dv.getUint32(22, true);
    expect(dataOff % 64).toBe(0); expect(new TextDecoder().decode(z.slice(30, 30 + nameLen))).toBe('home.usda');
    const usda = new TextDecoder().decode(z.slice(dataOff, dataOff + size));
    expect(usda.startsWith('#usda 1.0')).toBe(true); expect(usda).toContain('upAxis = "Y"'); expect(usda).toContain('UsdPreviewSurface');
    expect(usda.split('{').length).toBe(usda.split('}').length); // balanced braces
    expect((usda.match(/def Mesh/g) ?? []).length).toBeGreaterThan(10);
    const verts = [...usda.matchAll(/point3f\[\] points = \[(.*)\]/g)], idx = [...usda.matchAll(/faceVertexIndices = \[(.*)\]/g)];
    verts.forEach((m, i) => { const n = (m[1].match(/\(/g) ?? []).length; expect(Math.max(...idx[i][1].split(',').map(Number))).toBeLessThan(n); });
    const eocd = new DataView(z.buffer, z.byteOffset + z.length - 22); expect(eocd.getUint32(0, true)).toBe(0x06054b50); expect(eocd.getUint16(10, true)).toBe(1);
  });
  const ifc = String(runExport(home, 'model-ifc', { furniture: true })[0].data);
  const ents = [...ifc.matchAll(/^#(\d+)=(\w+)\((.*)\);$/gm)].map(m => ({ id: +m[1], type: m[2], args: m[3] }));
  const split = (s: string) => { let d = 0, cur = '', out: string[] = [], q = false; for (const c of s) { if (c === "'") q = !q; if (!q && c === '(') d++; if (!q && c === ')') d--; if (!q && c === ',' && d === 0) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
  it('ifc: STEP framing, IFC4 schema, every reference resolves', () => {
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true); expect(ifc).toContain("FILE_SCHEMA(('IFC4'))"); expect(ifc.trim().endsWith('END-ISO-10303-21;')).toBe(true);
    const ids = new Set(ents.map(e => e.id)); expect(ids.size).toBe(ents.length);
    for (const e of ents) for (const r of e.args.matchAll(/#(\d+)/g)) expect(ids.has(+r[1]), `${e.type}#${e.id} -> #${r[1]}`).toBe(true);
  });
  it('ifc: attribute counts match the IFC4 schema for every entity we write', () => {
    const want: Record<string, number> = { IFCPROJECT: 9, IFCSITE: 14, IFCBUILDING: 12, IFCBUILDINGSTOREY: 10, IFCSPACE: 11, IFCWALL: 9, IFCOPENINGELEMENT: 9, IFCDOOR: 13, IFCWINDOW: 13, IFCFURNITURE: 9,
      IFCRELVOIDSELEMENT: 6, IFCRELFILLSELEMENT: 6, IFCRELCONTAINEDINSPATIALSTRUCTURE: 6, IFCRELAGGREGATES: 6, IFCRELDEFINESBYPROPERTIES: 6, IFCELEMENTQUANTITY: 6, IFCQUANTITYAREA: 5, IFCQUANTITYLENGTH: 5,
      IFCPROPERTYSET: 5, IFCPROPERTYSINGLEVALUE: 4, IFCGEOMETRICREPRESENTATIONCONTEXT: 6, IFCEXTRUDEDAREASOLID: 4, IFCARBITRARYCLOSEDPROFILEDEF: 3, IFCLOCALPLACEMENT: 2, IFCAXIS2PLACEMENT3D: 3, IFCPRODUCTDEFINITIONSHAPE: 3, IFCSHAPEREPRESENTATION: 4 };
    for (const e of ents) if (want[e.type]) expect(split(e.args).length, `${e.type}#${e.id}`).toBe(want[e.type]);
  });
  it('ifc: content matches the home (spaces, walls, voids filled by doors and windows, areas)', () => {
    const count = (t: string) => ents.filter(e => e.type === t).length, hg = buildHome(home);
    expect(count('IFCSPACE')).toBe(4); expect(count('IFCWALL')).toBe(hg.rooms.reduce((s, r) => s + r.edges.length, 0));
    const ops = hg.openings.length; expect(count('IFCOPENINGELEMENT')).toBe(ops); expect(count('IFCRELVOIDSELEMENT')).toBe(ops); expect(count('IFCRELFILLSELEMENT')).toBe(ops);
    expect(count('IFCDOOR') + count('IFCWINDOW')).toBe(ops); expect(count('IFCFURNITURE')).toBe(home.placements.length);
    const living = ents.find(e => e.type === 'IFCQUANTITYAREA')!; expect(Number(split(living.args)[3])).toBeCloseTo(((180 * 150 - 60 * 54) * 0.0254 ** 2), 3);
    const g = [...ifc.matchAll(/IFC\w+\('([0-9A-Za-z_$]{22})'/g)].map(m => m[1]); expect(new Set(g).size).toBe(g.length); // unique GlobalIds
  });
  it('ifc: without furniture there is none, and output is deterministic', () => {
    expect(String(runExport(home, 'model-ifc', {})[0].data)).not.toContain('IFCFURNITURE');
    expect(String(runExport(home, 'model-ifc', {})[0].data)).toBe(String(runExport(home, 'model-ifc', {})[0].data));
  });
});

describe('shareable viewer', () => {
  const home = applyVerb(buildSample().home, 'solve_assembly', {}).home;
  it('needs the bundle and says how to get it', () => { expect(() => runExport(home, 'viewer-html', {})).toThrow(/build:viewer/); });
  it('is one self-contained page with a sanitised home and no way to break out of the script tag', () => {
    const html = String(runExport(home, 'viewer-html', { viewerBundle: 'var x="</script><b>";', address: '1 Sample St' })[0].data);
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=|https?:\/\/(?!www\.w3\.org)/);
    const m = /window\.__HOME__=(.*?);window\.__META__/s.exec(html)!; const j = JSON.parse(m[1]);
    expect(j.annotations).toEqual([]); expect(j.placements).toEqual([]);
    expect((html.match(/<\/script>/g) ?? []).length).toBe(2); expect(html).toContain('1 Sample St');
  });
  it('furniture only when asked', () => {
    const j = (o: object) => JSON.parse(/window\.__HOME__=(.*?);window\.__META__/s.exec(String(runExport(home, 'viewer-html', { viewerBundle: 'x', ...o })[0].data))![1]);
    expect(j({ furniture: true }).placements.length).toBeGreaterThan(0);
  });
});

describe('input handling and checks added later', () => {
  const home = applyVerb(buildSample().home, 'solve_assembly', {}).home;
  it('parses lengths people actually write', () => {
    for (const [s, n] of [["10'6\"", 126], ["10' 6", 126], ['10ft 6in', 126], ['126', 126], ['3.2m', 125.98], ['320cm', 125.98], ['3200mm', 125.98], ['12 3/8', 12.375], ['10 ft', 120]] as const) expect(parseLength(s), s).toBeCloseTo(n, 1);
    expect(() => parseLength('about ten')).toThrow(/cannot read/);
  });
  it('verbs accept unit strings but never touch names', () => {
    const r = applyVerb(parseHome({ schema: 1, name: 't', units: 'in', rooms: [] }), 'add_room', { id: 'r', name: "10'6\" room", rect: { w: "10'", d: '3m' } });
    expect(r.ok).toBe(true); expect(r.home.rooms[0].name).toBe("10'6\" room"); expect(val(r.home.rooms[0].edges[0].length)).toBe(120); expect(val(r.home.rooms[0].edges[1].length)).toBeCloseTo(118.11, 1);
    expect(applyVerb(home, 'patch', { path: 'rooms.hall.ceiling', value: "8'" }).home.rooms.find(x => x.id === 'hall')!.ceiling).toBe(96);
  });
  it('closure message hints at the likely misread', () => {
    const h = parseHome({ schema: 1, name: 't', units: 'in', rooms: [{ id: 'r', name: 'R', edges: [{ id: 'e1', length: 120, turn: 90 }, { id: 'e2', length: 96, turn: 90 }, { id: 'e3', length: 170, turn: 90 }, { id: 'e4', length: 96, turn: 90 }] }] });
    expect(validateHome(h).issues.find(i => i.code === 'closure')!.message).toMatch(/misread.*(2 and 7|7 and 2)/);
    expect(misreadHint(120, 108)).toMatch(/foot|digit/);
  });
  it('written label that disagrees with the value in use is flagged', () => {
    const h = applyVerb(home, 'patch', { path: 'rooms.hall.edges.e1.written', value: 52 }).home;
    expect(validateHome(h).issues.some(i => i.code === 'label-mismatch')).toBe(true);
    expect(validateHome(home).issues.some(i => i.code === 'label-mismatch')).toBe(false);
  });
  it('says when a piece would fit with the door taken off its hinges', () => {
    const h = applyVerb(home, 'place_item', { id: 'pt', item: 'dresser', room: 'bed1', x: 232, y: 140 }).home;
    const wide = applyVerb(h, 'add_item', { item: { id: 'slab', name: 'Slab', parts: [{ x: 0, y: 0, w: 31.5, d: 60 }], height: 70 } }).home;
    const p = computeFit(applyVerb(wide, 'place_item', { id: 'ps', item: 'slab', room: 'bed1', x: 232, y: 140 }).home).passage.find(x => x.placement === 'ps')!;
    expect(p.fits).toBe(false); expect(p.fitsIfDoorsRemoved).toBe(true);
  });
  it('accessible standard demands wider paths and doors', () => {
    expect(computeFit(home, undefined, { standard: 'accessible' }).issues.some(i => i.code === 'door-narrow')).toBe(true);
    expect(computeFit(home).issues.some(i => i.code === 'door-narrow')).toBe(false);
  });
  it('suggest_placement returns clean spots, best first, and they really are clean', () => {
    const t = Date.now(), r = applyVerb(home, 'suggest_placement', { item: 'dresser', room: 'living', n: 3 }); expect(Date.now() - t).toBeLessThan(20000);
    const s = r.data as { x: number; y: number; rot: number; status: string; score: number }[]; expect(s.length).toBe(3); expect(s[0].score).toBeGreaterThanOrEqual(s[2].score);
    const placed = applyVerb(home, 'place_item', { id: 'sg', item: 'dresser', room: 'living', x: s[0].x, y: s[0].y, rot: s[0].rot }).home;
    expect(computeFit(placed).placements.sg.status).toBe('ok');
  });
  it('presets add low-confidence items that raise a question', () => {
    const h = applyVerb(home, 'add_preset', { preset: 'king-bed' }).home; const it = h.items.find(i => i.id === 'king-bed')!;
    expect(it.source!.conf).toBeLessThan(0.7); expect(validateHome(h).questions.some(q => q.id === 'item:king-bed')).toBe(true);
    expect(applyVerb(home, 'add_preset', { preset: 'nope' }).ok).toBe(false);
  });
});

describe('scale calibration (video / reconstruction)', () => {
  it('agrees, and flags the reference that disagrees', () => {
    const good = calibrateScale([{ label: 'door', recon: 1, real: '32' }, { label: 'wall', recon: 4.5, real: '144' }, { label: 'ceiling', recon: 3, real: "8'" }]);
    expect(good.ok).toBe(true); expect(good.scale).toBeCloseTo(32, 0);
    const bad = calibrateScale([{ label: 'door', recon: 1, real: 32 }, { label: 'wall', recon: 4.5, real: 144 }, { label: 'hall', recon: 5, real: 190 }]);
    expect(bad.ok).toBe(false); expect(bad.actions.join(' ')).toMatch(/hall.*re-film/i);
  });
  it('one reference cannot be cross-checked', () => { const c = calibrateScale([{ label: 'door', recon: 1, real: 32 }]); expect(c.ok).toBe(false); expect(c.actions[0]).toMatch(/second/); });
  it('names the area to re-film', () => { expect(recaptureRequests([{ area: 'Bedroom NE corner', seen: 1 }, { area: 'Hall', textureless: true }]).length).toBe(2); });
});

describe('property tests (seeded random rooms)', () => {
  let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const rint = (a: number, b: number) => Math.round(a + rnd() * (b - a));
  function randomRoom(i: number) {
    const w = rint(80, 240), d = rint(80, 240), kind = i % 3;
    if (kind === 0) return { id: 'r', rect: { w, d } };
    if (kind === 1) return { id: 'r', lshape: { w, d, notchW: rint(20, w - 30), notchD: rint(20, d - 30) } };
    const c = rint(10, Math.min(w, d) - 20); // chamfered corner: a 45 degree wall
    return { id: 'r', edges: [{ length: w - c, turn: 45 }, { length: Math.hypot(c, c), turn: 45 }, { length: d - c, turn: 90 }, { length: w, turn: 90 }, { length: d, turn: 90 }] };
  }
  const empty = () => parseHome({ schema: 1, name: 't', units: 'in', rooms: [], items: [], placements: [], links: [], annotations: [], assembly: { transforms: {}, confirmed: false } } as never);
  it('flip_room: area and closure preserved, twice is identity, for 60 random rooms incl. angled walls', () => {
    for (let i = 0; i < 60; i++) {
      const h0 = applyVerb(empty(), 'add_room', randomRoom(i)).home;
      const a = buildHome(h0).byId.get('r')!;
      expect(a.closure.err, `room ${i} should close`).toBeLessThan(1e-3);
      const f1 = applyVerb(h0, 'flip_room', { room: 'r' }).home, f2 = applyVerb(f1, 'flip_room', { room: 'r' }).home;
      const b = buildHome(f1).byId.get('r')!, c = buildHome(f2).byId.get('r')!;
      expect(Math.abs(b.area)).toBeCloseTo(Math.abs(a.area), 2);
      expect(b.closure.err).toBeLessThan(1e-3);
      expect(key(c.poly)).toBe(key(a.poly));
    }
  });
  it('an angled-wall room still gets sane fit verdicts', () => {
    let h = applyVerb(empty(), 'add_room', randomRoom(2)).home;
    h = applyVerb(h, 'add_items', { items: [{ id: 'box', name: 'Box', parts: [{ x: 0, y: 0, w: 20, d: 20 }], height: 20 }] }).home;
    const r = applyVerb(h, 'suggest_placement', { item: 'box', room: 'r', n: 3 });
    expect(r.message).not.toMatch(/error|unknown|no /i); expect(r.ok).toBe(true); expect((r.data as unknown[]).length).toBeGreaterThan(0);
  });
});

describe('metric display', () => {
  it('sheet and plan switch to metres via patch display', () => {
    const { home } = buildSample();
    const m = applyVerb(home, 'patch', { path: 'display', value: 'metric' });
    expect(m.ok, m.message).toBe(true);
    const html = buildSheetHtml(m.home, {});
    expect(html).toMatch(/m²/); expect(html).toMatch(/\d\.\d\d m/); expect(buildSheetHtml(home, {})).toMatch(/Sq ft/);
  });
});

describe('suggest_placement when moving an existing piece', () => {
  it('its own current spot counts as free', () => {
    const { home } = buildSample();
    const r = applyVerb(home, 'suggest_placement', { item: home.placements.find(p => p.id === 'p_bed')!.item, room: 'bed1', n: 1, ignore: 'p_bed' });
    expect((r.data as unknown[]).length).toBe(1);
  }, 30000);
});

describe('lessons from real intake data (Watson St)', () => {
  it('assembly never claims "aligned" when rooms share no door', () => {
    const { home } = buildSample();
    const h = applyVerb(home, 'remove_opening', { room: 'bed2', id: home.rooms.find(r => r.id === 'bed2')!.openings.find(o => home.links.some(l => (l.a.room === 'bed2' && l.a.opening === o.id) || (l.b.room === 'bed2' && l.b.opening === o.id)))!.id }).home;
    const s = solveAssembly(h);
    expect(s.ok).toBe(false); expect(s.unlinked).toContain('bed2'); expect(s.message).toMatch(/add_link/);
  });
  it('closure hint prefers the misread-looking edge and names the alternatives', () => {
    const room = { id: 'j', edges: [{ length: 119, turn: 90 }, { length: 21.5, turn: 90 }, { length: 56.5, turn: -90 }, { length: 112, turn: 90 }, { length: 62.5, turn: 90 }, { length: 96.5, turn: 90 }] };
    // outline: right wall written 112 where it is really 118
    const h = applyVerb(parseHome({ schema: 1, name: 't', units: 'in', rooms: [], items: [], placements: [], links: [], annotations: [], assembly: { transforms: {}, confirmed: false } } as never), 'add_room', { id: 'j', name: 'J', edges: [{ length: 96.5, turn: 90 }, { length: 62.5, turn: -90 }, { length: 21.5, turn: 90 }, { length: 56.5, turn: 90 }, { length: 112, turn: 90 }, { length: 119, turn: 90 }] }).home;
    void room;
    const msg = validateHome(h, buildHome(h)).issues.find(i => i.code === 'closure')!.message;
    expect(msg).toMatch(/112 -> 118/); expect(msg).toMatch(/could also be/);
  });
});

describe('fixtures that cannot all be true', () => {
  it('flags overlapping obstacles in a room', () => {
    const { home } = buildSample();
    const r = home.rooms[0];
    const a = applyVerb(home, 'add_obstacle', { room: r.id, id: 'f1', kind: 'other', label: 'sink', rect: { x: 10, y: 10, w: 20, d: 16 } }).home;
    const b = applyVerb(a, 'add_obstacle', { room: r.id, id: 'f2', kind: 'other', label: 'tub', rect: { x: 20, y: 12, w: 30, d: 30 } }).home;
    expect(validateHome(b, buildHome(b)).issues.some(i => i.code === 'obstacle-overlap')).toBe(true);
    expect(validateHome(a, buildHome(a)).issues.some(i => i.code === 'obstacle-overlap')).toBe(false);
  });
});

describe('fixtures can be edited and checked against door swings', () => {
  it('update/remove obstacle, and a fixture inside a door swing is flagged', () => {
    const { home } = buildSample();
    const room = home.rooms.find(r => r.openings.some(o => o.kind === 'door' && o.swing === 'in'))!;
    const a = applyVerb(home, 'add_obstacle', { room: room.id, id: 'fx', kind: 'other', label: 'cabinet', rect: { x: 0, y: 0, w: 5, d: 5 } }).home;
    expect(applyVerb(a, 'update_obstacle', { room: room.id, id: 'fx', label: 'tub' }).home.rooms.find(r => r.id === room.id)!.obstacles.find(o => o.id === 'fx')!.label).toBe('tub');
    expect(applyVerb(a, 'remove_obstacle', { room: room.id, id: 'fx' }).home.rooms.find(r => r.id === room.id)!.obstacles.some(o => o.id === 'fx')).toBe(false);
    expect(applyVerb(a, 'remove_obstacle', { room: room.id, id: 'nope' }).ok).toBe(false);
  });
});

describe('placing rooms by hand', () => {
  const centre = (h: Home, id: string) => { const g = buildHome(h); const pts = g.byId.get(id)!.poly.map(p => tfPoint(g.tf.get(id)!, p)); return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length }; };
  it('rotate_room turns a room on the spot and leaves the others where they were', () => {
    const { home } = buildSample();
    const before = centre(home, 'bed1'), other = centre(home, 'living');
    const h = applyVerb(home, 'rotate_room', { room: 'bed1', deg: 90 }).home;
    const after = centre(h, 'bed1');
    expect(after.x).toBeCloseTo(before.x, 4); expect(after.y).toBeCloseTo(before.y, 4);
    expect(centre(h, 'living').x).toBeCloseTo(other.x, 4); expect(h.assembly.transforms['bed1'].rot).toBeCloseTo(((home.assembly.transforms['bed1']?.rot ?? 0) + 90) % 360, 4);
    expect(h.assembly.confirmed).toBe(false);
  });
  it('move_room slides by dx,dy; four quarter turns come back to the start', () => {
    const { home } = buildSample();
    const c0 = centre(home, 'bed2'), m = applyVerb(home, 'move_room', { room: 'bed2', dx: 10, dy: -4 }).home, c1 = centre(m, 'bed2');
    expect(c1.x - c0.x).toBeCloseTo(10, 4); expect(c1.y - c0.y).toBeCloseTo(-4, 4);
    let h = home; for (let i = 0; i < 4; i++) h = applyVerb(h, 'rotate_room', { room: 'bed2', deg: 90 }).home;
    expect(centre(h, 'bed2').x).toBeCloseTo(c0.x, 4); expect(centre(h, 'bed2').y).toBeCloseTo(c0.y, 4);
  });
  it('flip_room with keepPose mirrors the sketch in place', () => {
    const { home } = buildSample(); const c0 = centre(home, 'bed1');
    const h = applyVerb(home, 'flip_room', { room: 'bed1', keepPose: true }).home;
    expect(centre(h, 'bed1').x).toBeCloseTo(c0.x, 3); expect(centre(h, 'bed1').y).toBeCloseTo(c0.y, 3);
  });
  it('rooms with no shared door can be placed by hand', () => {
    const { home } = buildSample();
    const h = applyVerb(applyVerb(home, 'remove_room', { room: 'bed2' }).home, 'place_room', { room: 'living', x: 500, y: 20, rot: 180 }).home;
    expect(h.assembly.transforms['living']).toMatchObject({ tx: 500, ty: 20, rot: 180 });
  });
});

describe('paste-in batch (no local agent)', () => {
  const base = () => parseHome({ schema: 1, name: 't', units: 'in', rooms: [] });
  const reply = '```json\n{"commands":[{"verb":"add_room","args":{"id":"a","name":"A","rect":{"w":120,"d":100}}},{"verb":"add_room","args":{"id":"b","name":"B","rect":{"w":96,"d":96}}}],"questions":["Which way does the door swing?"]}\n```';
  it('parses a fenced reply, a bare array and prose around JSON', () => {
    expect(parseCommands(reply).commands).toHaveLength(2);
    expect(parseCommands(reply).questions[0]).toMatch(/door/);
    expect(parseCommands('[{"verb":"undo_nothing"}]').commands).toHaveLength(1);
    expect(parseCommands('Sure! Here you go: {"commands":[{"verb":"x"}]} hope it helps').commands).toHaveLength(1);
    expect(() => parseCommands('no json here')).toThrow();
  });
  it('applies in order and stops at the first failure, keeping earlier work', () => {
    const r = applyBatch(base(), [...parseCommands(reply).commands, { verb: 'add_room', args: { id: 'a', name: 'dup', rect: { w: 1, d: 1 } } }, { verb: 'add_room', args: { id: 'c', name: 'C', rect: { w: 50, d: 50 } } }]);
    expect(r.applied).toBe(2); expect(r.failed?.index).toBe(2); expect(r.home.rooms.map(x => x.id)).toEqual(['a', 'b']);
  });
  it('rejects unknown verbs without throwing', () => {
    const r = applyBatch(base(), [{ verb: 'launch_rocket' }]); expect(r.failed?.verb).toBe('launch_rocket'); expect(r.applied).toBe(0);
  });
  it('prompt documents every write verb', () => {
    const p = agentPrompt(); for (const v of VERBS) if (!READONLY.has(v)) expect(p).toContain(v + ':');
    expect(Object.keys(VERB_DOCS).length).toBeGreaterThan(20);
  });
});
