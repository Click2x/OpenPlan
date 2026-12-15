// I/O tools: the second registry next to the pure verbs. Tools touch files and the headless browser; they never
// write home.json themselves (when they need to record something they call a verb). The CLI, the MCP server and
// the web app's /api/tool all serve this one list, so names and argument schemas are the contract.
import { z } from 'zod';
import { resolve, join } from 'node:path';
import { summarize } from '../core';
import { EXPORTERS } from '../export';
import { loadHome, undo } from './store';
import { exportFiles } from './exportFiles';
import { resolveView, withLayout, type Home } from '../core';

export interface ToolResult { ok: boolean; message: string; data?: unknown; files?: string[]; images?: string[] }
export interface Tool<A extends z.ZodType = z.ZodType> { name: string; description: string; args: A; readOnly?: boolean; run(dir: string, args: z.infer<A>): Promise<ToolResult> }
const tool = <A extends z.ZodType>(t: Tool<A>) => t as unknown as Tool;

const View = z.object({
  view: z.string().optional().describe('a saved view id (add_view)'),
  preset: z.string().optional().describe('orbit (default) | top | plan | doorway:<room>[/<opening>] | corner:<room> | top:<room> | iso:<room> | elevation:<room>/<edge> | eye (needs x, y, yaw)'),
  room: z.string().optional(), target: z.string().optional().describe('placement id to look at'),
  layout: z.string().optional().describe('render a saved layout instead of the current arrangement'),
  eye: z.number().optional().describe('eye height in inches (default 62; 42 for a child)'), fov: z.number().optional(),
  x: z.number().optional(), y: z.number().optional(), yaw: z.number().optional(), pitch: z.number().optional(),
  out: z.string().optional().describe('PNG path; default snapshots/<name>.png in the home folder'),
});
type ViewA = z.infer<typeof View>;
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();

export const TOOLS: Tool[] = [
  tool({
    name: 'show', readOnly: true, args: z.object({}),
    description: 'Summary of the home: room status, problems, top questions. Start here.',
    run: async dir => ({ ok: true, message: 'summary', data: summarize(loadHome(dir)) }),
  }),
  tool({
    name: 'read_home', readOnly: true, args: z.object({}),
    description: 'The full home.json (source of truth).',
    run: async dir => ({ ok: true, message: 'home.json', data: loadHome(dir) }),
  }),
  tool({
    name: 'undo', args: z.object({}),
    description: 'Restore the previous home.json.',
    run: async dir => { const ok = undo(dir); return { ok, message: ok ? 'restored the previous version' : 'nothing to undo' }; },
  }),
  tool({
    name: 'render_view', readOnly: true,
    args: View.extend({
      views: z.array(View).optional().describe('several views in one browser session; overrides the single view'),
      width: z.number().int().min(200).max(4000).default(1400), height: z.number().int().min(200).max(4000).default(860),
      scale: z.number().int().min(1).max(3).default(1).describe('pixel density; 2 for print-quality images'),
      fitColors: z.boolean().default(true).describe('colour furniture by fit status (green / amber / red)'),
    }),
    description: 'Render the home to PNG so you can look at your own work. Name a preset (doorway:<room> to stand in a door, corner:<room>, top:<room>, iso:<room>, elevation:<room>/<edge> for one wall, orbit, top, plan) or a saved view; add target (a placement) to aim at it and layout to show a saved arrangement. No coordinates needed. Batch with views:[...]. Over MCP the images are attached.',
    run: async (dir, a) => {
      const views: ViewA[] = a.views?.length ? a.views : [a];
      const files: string[] = [];
      const base = loadHome(dir);
      const jobs: { spec: { home: Home; camera: ReturnType<typeof resolveView>; width: number; height: number; fitColors: boolean }; out: string }[] = [];
      const notes: string[] = [];
      for (const [i, v0] of views.entries()) {
        const saved = v0.view ? base.views.find(x => x.id === v0.view) : undefined;
        if (v0.view && !saved) throw new Error(`no saved view ${v0.view}. Views: ${base.views.map(x => x.id).join(', ') || '(none)'}`);
        const v = { ...saved, ...v0, preset: v0.preset ?? saved?.preset ?? 'orbit' };
        const home = withLayout(base, v.layout);
        const name = slug([v.view ?? v.preset, v.layout].filter(Boolean).join('-')) + (views.length > 1 ? `-${i + 1}` : '');
        const out = v.out ?? join(dir, 'snapshots', `${name}.png`);
        if (v.preset === 'plan') { files.push(...await exportFiles(dir, 'plan-svg', resolve(out), { furniture: true, dims: true }, 'png', home)); notes.push(`${name}: plan drawing`); continue; }
        const camera = resolveView(home, v);
        notes.push(`${name}: ${camera.note}; sees ${camera.visible.join(', ') || 'no furniture'}`);
        jobs.push({ spec: { home, camera, width: a.width, height: a.height, fitColors: a.fitColors }, out });
      }
      if (jobs.length) { const { renderSnapshots } = await import('./snapshot'); files.push(...await renderSnapshots(jobs, a.scale)); }
      return { ok: true, message: `${files.length} view(s) rendered`, files, images: files, data: notes };
    },
  }),
  tool({
    name: 'export', readOnly: true,
    args: z.object({
      id: z.string().describe('exporter id, or "list" for every format'),
      out: z.string().optional().describe('file or folder; default exports/'),
      post: z.enum(['pdf', 'png']).optional().describe('turn a page or drawing into PDF/PNG with headless Chromium'),
      furniture: z.boolean().optional(), address: z.string().optional(), title: z.string().optional(), preparedBy: z.string().optional(),
      dims: z.boolean().default(true), scale: z.number().optional(),
    }),
    description: 'Export the home: listing sheet, move plan, box labels, plan SVG/DXF, 3D models (GLB, OBJ, USDZ, IFC), shareable viewer, CSVs, JSON. Sanitised unless asked: no photos, notes or address, and no furniture without furniture:true. id "list" describes every format.',
    run: async (dir, a) => {
      if (a.id === 'list') return { ok: true, message: `${EXPORTERS.length} formats`, data: EXPORTERS.map(e => ({ id: e.id, label: e.label, file: e.ext + (e.post ? ` (+ post:${e.post})` : ''), for: e.uses, about: e.description })) };
      const files = await exportFiles(dir, a.id, a.out, { furniture: a.furniture, address: a.address, title: a.title, preparedBy: a.preparedBy, dims: a.dims, scale: a.scale }, a.post);
      return { ok: true, message: `exported ${a.id}`, files, data: { includes: { furniture: !!a.furniture || ['mover-sheet', 'csv-inventory', 'home-json'].includes(a.id), address: !!a.address, photos: false, notes: a.id === 'home-json' } } };
    },
  }),
];

TOOLS.push(
  tool({
    name: 'import_image',
    args: z.object({
      path: z.string().optional().describe('image file on this computer (a saved product photo or a screenshot of the listing)'),
      url: z.string().optional().describe('image URL, fetched once from this computer. Amazon and some stores block this: use a screenshot instead'),
      dataBase64: z.string().optional(), note: z.string().optional(),
    }),
    description: 'Add a product photo or listing screenshot to the home (PNG, JPEG or WebP, up to 15 MB). Stored locally in assets/; the same image twice gives the same id. Returns the asset id for add_product or set_product_image.',
    run: async (dir, a) => {
      const { importImage } = await import('./assets'); const r = await importImage(dir, a);
      return { ok: true, message: r.existed ? `already have this image: ${r.id}` : `imported ${r.id} (${r.w}×${r.h})`, data: r };
    },
  }),
  tool({
    name: 'list_assets', readOnly: true,
    args: z.object({ unused: z.boolean().optional().describe('only images no product uses yet') }),
    description: 'Images in the home, which products use them, and files waiting in the inbox/ folder (drop screenshots there, then import_image them).',
    run: async (dir, a) => { const { listAssets } = await import('./assets'); const r = listAssets(dir, a.unused); return { ok: true, message: `${r.assets.length} asset(s), ${r.inbox.length} in the inbox`, data: r }; },
  }),
  tool({
    name: 'get_asset', readOnly: true,
    args: z.object({ id: z.string() }),
    description: 'Look at a stored image (over MCP it is attached), e.g. to read a dimension diagram. Numbers read off a picture are src "listing-image".',
    run: async (dir, a) => { const { assetFile } = await import('./assets'); const f = assetFile(dir, a.id); return { ok: true, message: a.id, files: [f.file], images: [f.file] }; },
  }),
);

export const getTool = (name: string) => TOOLS.find(t => t.name === name);

/** Validate the arguments and run the tool. Never throws: errors come back as ok:false. */
export async function runTool(dir: string, name: string, args: unknown): Promise<ToolResult> {
  const t = getTool(name); if (!t) return { ok: false, message: `unknown tool "${name}"` };
  const parsed = t.args.safeParse(args ?? {});
  if (!parsed.success) return { ok: false, message: `bad arguments for ${name}: ${parsed.error.issues.map(i => `${i.path.join('.') || '(args)'}: ${i.message}`).join('; ')}` };
  try { return await t.run(dir, parsed.data); } catch (e: any) { return { ok: false, message: String(e?.message ?? e) }; }
}
