// Export registry. Adding a format = adding one entry here; CLI, MCP and the web dialog all pick it up.
import type { Home } from '../core';
import { buildHome, buildModel3d, buildMeshes, computeFit } from '../core';
import { buildComparisonHtml } from './comparison';
import { buildSheetHtml } from './sheet';
import { buildMoverSheetHtml } from './movers';
import { planSvg, planCards } from './planSvg';
import { toGlb } from './glb';
import { toObj } from './obj';
import { toDxf } from './dxf';
import { toUsdz } from './usdz';
import { toIfc } from './ifc';
import { buildViewerHtml } from './viewer';
import { boxLabelsHtml } from './labels';
import { csvRooms, csvOpenings, csvInventory, csvQuestions } from './csv';

export interface ExportOptions { viewerBundle?: string; furniture?: boolean; address?: string; title?: string; preparedBy?: string; dims?: boolean; scale?: number ; layouts?: string[]; room?: string; assets?: Record<string, string>; renders?: Record<string, { label: string; src: string }[]>; date?: string; /** plan-svg: product cards in the margin */ cards?: boolean }
export interface ExportFile { name: string; mime: string; data: string | Uint8Array }
/** post: this file is a page/drawing that an environment can turn into a PDF or PNG (browser print / headless Chromium). */
export interface Exporter { id: string; label: string; description: string; uses: string[]; ext: string; post?: 'pdf' | 'png'; furnitureOption?: boolean; run(home: Home, o: ExportOptions): ExportFile[] }

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'home';
const sanitizedJson = (home: Home, o: ExportOptions) => {
  const h = structuredClone(home); h.annotations = [];
  if (!o.furniture) { h.items = []; h.placements = []; }
  return h;
};
const modelStatus = (home: Home) => Object.fromEntries(Object.entries(computeFit(home, buildHome(home), { quick: true }).placements).map(([k, v]) => [k, v.status]));
const model = (home: Home, o: ExportOptions) => { const hg = buildHome(home); return buildMeshes(buildModel3d(home, hg, { cutaway: 0, furniture: !!o.furniture, ceilings: false }, o.furniture ? modelStatus(home) : {})); };
const text = (name: string, mime: string, data: string): ExportFile[] => [{ name, mime, data }];

export const EXPORTERS: Exporter[] = [
  { id: 'sheet', label: 'Listing sheet (page)', ext: 'html', post: 'pdf', furnitureOption: true, uses: ['realtors', 'landlords', 'sellers'],
    description: 'One page: plan, room sizes, square feet, honest verification status. Print or save as PDF.',
    run: (h, o) => text(`${slug(h.name)}-sheet.html`, 'text/html', buildSheetHtml(h, o)) },
  { id: 'mover-sheet', label: 'Move plan (page)', ext: 'html', post: 'pdf', uses: ['movers', 'renters', 'buyers'],
    description: 'Will it fit through the doors, plus a numbered placement plan and tick-box list per room.',
    run: (h, o) => text(`${slug(h.name)}-move-plan.html`, 'text/html', buildMoverSheetHtml(h, o)) },
  { id: 'box-labels', label: 'Box labels (page)', ext: 'html', post: 'pdf', uses: ['movers', 'renters', 'storage'],
    description: 'Large printable room labels with a mini plan marking where each room is, to tape on doors and boxes.',
    run: (h, o) => text(`${slug(h.name)}-box-labels.html`, 'text/html', boxLabelsHtml(h, o)) },
  { id: 'comparison-sheet', label: 'Layout comparison (page)', ext: 'html', post: 'pdf', uses: ['buying decisions', 'renters', 'families', 'movers'],
    description: 'Saved layouts side by side: product cards with listed dimensions and their sources, room plan, renders, fit verdicts, tightest clearance and what is still unverified. Includes product photos: personal use.',
    run: (h, o) => text(`${slug(h.name)}-comparison.html`, 'text/html', buildComparisonHtml(h, { layouts: o.layouts, room: o.room, title: o.title, preparedBy: o.preparedBy, assets: o.assets, renders: o.renders, date: o.date })) },
  { id: 'plan-svg', label: 'Plan drawing (SVG)', ext: 'svg', post: 'png', furnitureOption: true, uses: ['marketing', 'web', 'designers', 'presentations'],
    description: 'Vector floor plan. Edit in Figma/Illustrator/Inkscape or drop into a website.',
    run: (h, o) => text(`${slug(h.name)}-plan.svg`, 'image/svg+xml', planSvg(h, { furniture: o.furniture, items: 'names', dims: o.dims, background: '#ffffff', scale: o.scale, ...(o.cards && o.furniture && { cards: planCards(h, { roomIds: o.room ? [o.room] : undefined, assets: o.assets }), roomIds: o.room ? [o.room] : undefined }) }).svg) },
  { id: 'plan-dxf', label: 'CAD drawing (DXF)', ext: 'dxf', furnitureOption: true, uses: ['architects', 'contractors', 'planners', 'permits'],
    description: 'Layered 2D plan in inches: walls, doors, swing arcs, windows, dimensions, optional furniture.',
    run: (h, o) => text(`${slug(h.name)}-plan.dxf`, 'application/dxf', toDxf(h, { furniture: o.furniture, dims: o.dims })) },
  { id: 'model-glb', label: '3D model (glTF / GLB)', ext: 'glb', furnitureOption: true, uses: ['AR / web viewers', 'Blender', 'game engines', 'virtual staging'],
    description: 'Binary glTF in meters. Opens in Blender, Android Scene Viewer, three.js, Unity, Unreal.',
    run: (h, o) => [{ name: `${slug(h.name)}.glb`, mime: 'model/gltf-binary', data: toGlb(model(h, o), h.name.replace(/[^\x20-\x7e]/g, '')) }] },
  { id: 'model-obj', label: '3D model (OBJ + MTL)', ext: 'obj', furnitureOption: true, uses: ['SketchUp', 'Rhino', 'Blender', '3D printing'],
    description: 'Wavefront OBJ with a material file, meters, Y up.',
    run: (h, o) => { const { obj, mtl } = toObj(model(h, o), `${slug(h.name)}.mtl`); return [{ name: `${slug(h.name)}.obj`, mime: 'model/obj', data: obj }, { name: `${slug(h.name)}.mtl`, mime: 'text/plain', data: mtl }]; } },
  { id: 'model-usdz', label: '3D model (USDZ, Apple AR)', ext: 'usdz', furnitureOption: true, uses: ['iPhone / iPad AR Quick Look', 'Vision Pro', 'Reality Composer'],
    description: 'Opens in Quick Look on Apple devices so a prospect can see the place at scale.',
    run: (h, o) => [{ name: `${slug(h.name)}.usdz`, mime: 'model/vnd.usdz+zip', data: toUsdz(model(h, o), h.name) }] },
  { id: 'model-ifc', label: 'BIM model (IFC4)', ext: 'ifc', furnitureOption: true, uses: ['architects', 'BIM / Revit / ArchiCAD / BlenderBIM', 'facility managers', 'building permits'],
    description: 'Storey, spaces with floor areas, walls with real door and window voids, optional furniture. SI metres.',
    run: (h, o) => text(`${slug(h.name)}.ifc`, 'application/x-step', toIfc(h, { furniture: o.furniture })) },
  { id: 'viewer-html', label: 'Shareable 3D viewer (one HTML file)', ext: 'html', furnitureOption: true, uses: ['realtors', 'listings', 'email to a client', 'virtual open house'],
    description: 'A single file anyone can open in a browser: orbit the model or walk through it. No install, no upload, works offline.',
    run: (h, o) => text(`${slug(h.name)}-viewer.html`, 'text/html', buildViewerHtml(sanitizedJson(h, o), o)) },
  { id: 'csv-rooms', label: 'Rooms (CSV)', ext: 'csv', uses: ['appraisers', 'listing systems', 'spreadsheets'], description: 'Sizes, areas, ceiling, windows, doors and verification per room.', run: h => text(`${slug(h.name)}-rooms.csv`, 'text/csv', csvRooms(h)) },
  { id: 'csv-openings', label: 'Doors and windows (CSV)', ext: 'csv', uses: ['window schedules', 'contractors', 'energy audits'], description: 'Every opening with width, sill, height, hinge and swing.', run: h => text(`${slug(h.name)}-openings.csv`, 'text/csv', csvOpenings(h)) },
  { id: 'csv-inventory', label: 'Furniture inventory (CSV)', ext: 'csv', uses: ['movers', 'insurance', 'storage', 'resale'], description: 'Each piece with size, room, source of the dimensions and whether it fits through the doors.', run: h => text(`${slug(h.name)}-inventory.csv`, 'text/csv', csvInventory(h)) },
  { id: 'csv-questions', label: 'Open measurements (CSV)', ext: 'csv', uses: ['site visits', 'checklists'], description: 'What still needs measuring, ranked by how much it changes the results.', run: h => text(`${slug(h.name)}-to-measure.csv`, 'text/csv', csvQuestions(h)) },
  { id: 'home-json', label: 'Home file (JSON, full)', ext: 'json', uses: ['backup', 'agents', 'other tools'], description: 'The complete source of truth, including notes and provenance. Keep private.', run: h => text(`${slug(h.name)}.home.json`, 'application/json', JSON.stringify(h, null, 2)) },
  { id: 'home-json-shareable', label: 'Home file (JSON, shareable)', ext: 'json', furnitureOption: true, uses: ['sharing', 'integrations', 'a prospect’s own agent'], description: 'Same schema without whiteboard notes, and without furniture unless included.', run: (h, o) => text(`${slug(h.name)}.shareable.json`, 'application/json', JSON.stringify(sanitizedJson(h, o), null, 2)) },
];
export const getExporter = (id: string) => EXPORTERS.find(e => e.id === id);
export function runExport(home: Home, id: string, o: ExportOptions = {}): ExportFile[] {
  const e = getExporter(id); if (!e) throw new Error(`unknown export "${id}". Available: ${EXPORTERS.map(x => x.id).join(', ')}`);
  return e.run(home, o);
}
export { buildComparisonHtml, changedRooms } from './comparison';
export { toUsdz, toIfc, buildSheetHtml, buildMoverSheetHtml, planSvg, toGlb, toObj, toDxf, csvRooms, csvOpenings, csvInventory, csvQuestions };
export type { SheetOptions } from './sheet';
