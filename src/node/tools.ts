// I/O tools: the second registry next to the pure verbs. Tools touch files and the headless browser; they never
// write home.json themselves (when they need to record something they call a verb). The CLI, the MCP server and
// the web app's /api/tool all serve this one list, so names and argument schemas are the contract.
import type { SnapshotSpec } from '../render/spec';
import { z } from 'zod';
import { resolve, join } from 'node:path';
import { summarize } from '../core';
import { EXPORTERS } from '../export';
import { loadHome, undo } from './store';
import { exportFiles } from './exportFiles';
import { resolveView, withLayout, assetsForPlacements, itemDisplay, gapsIn, gapTone, computeFit, type Home } from '../core';
import { readFileSync as readF } from 'node:fs';

/** Product photos the 3D view of these placements needs, as data: URIs (read from the home's assets/, never fetched). */
function photoUris(dir: string, home: Home): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of assetsForPlacements(home, home.placements)) { const x = home.assets.find(a => a.id === id); if (x && !x.file && x.origin === 'api-hotlink' && x.sourceUrl) out[id] = x.sourceUrl; // licensed feeds serve images from the retailer
    else if (x?.file) try { out[id] = `data:${x.mime};base64,${readF(join(dir, x.file)).toString('base64')}`; } catch { /* missing file: drawn without the photo */ } }
  return out;
}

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
      fitColors: z.boolean().default(true).describe('mark pieces that do not fit cleanly: amber or red outline on the floor and on their chip (furniture keeps its own colours)'),
      photos: z.boolean().default(true).describe('draw imported product photos (cutouts standing in the room, or cards); these images are for your household only'),
      labels: z.boolean().optional().describe('name and W x D x H chips over the furniture in view; default on for room views, off for whole-home views'),
      measure: z.boolean().optional().describe("draw the room's tightest clearance as a dimension line on the floor; default on for room views"),
    }),
    description: 'Render the home to PNG so you can look at your own work. Name a preset (doorway:<room> to stand in a door, corner:<room>, top:<room>, iso:<room>, elevation:<room>/<edge> for one wall, orbit, top, plan) or a saved view; add target (a placement) to aim at it and layout to show a saved arrangement. No coordinates needed. Batch with views:[...]. Over MCP the images are attached.',
    run: async (dir, a) => {
      const views: ViewA[] = a.views?.length ? a.views : [a];
      const files: string[] = [];
      const base = loadHome(dir);
      const jobs: { spec: SnapshotSpec; out: string }[] = [];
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
        const shown = camera.visible.map(pid => { const pl = home.placements.find(q => q.id === pid), it = pl && home.items.find(i => i.id === pl.item); if (!it?.product || !a.photos) return ''; const dsp = itemDisplay(home, it, pl!.variant); return dsp.mode === 'proxy' && !dsp.reason ? '' : `${pid} as ${dsp.mode}${dsp.reason ? ` (${dsp.reason})` : ''}`; }).filter(Boolean);
        notes.push(`${name}: ${camera.note}; sees ${camera.visible.join(', ') || 'no furniture'}${shown.length ? `; photos: ${shown.join('; ')}` : ''}`);
        const gap = camera.room && (a.measure ?? true) && !camera.preset?.startsWith('elevation') ? gapsIn(home, computeFit(home), camera.room).tightest : undefined;
        if (gap) notes.push(`${name}: tightest ${gap.inches} in (${gap.what})`);
        jobs.push({ spec: { home, camera, width: a.width, height: a.height, fitColors: a.fitColors, labels: a.labels ?? !!camera.room, ...(a.photos && { assets: photoUris(dir, home) }),
          ...(gap?.span && { measure: [{ a: gap.span[0], b: gap.span[1], label: `${gap.inches} in`, tone: gapTone(gap.inches) }] }) }, out });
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
      layouts: z.array(z.string()).optional().describe('comparison-sheet: layouts to compare (default all)'),
      room: z.string().optional().describe('comparison-sheet: the room (default: the one whose furniture differs)'),
      renders: z.array(z.string()).optional().describe('comparison-sheet: view presets per layout, {room} is filled in. Default ["doorway:{room}"]; [] for none'),
      cards: z.boolean().optional().describe('plan-svg with furniture: a card per product (name, size) in the margin with a leader line to the piece; room narrows the plan to one room'),
      photos: z.boolean().optional().describe('plan-svg cards: include the product photos (household use only, do not publish)'),
    }),
    description: 'Export the home: comparison-sheet (saved layouts side by side with product photos, renders and verdicts), listing sheet, move plan, box labels, plan SVG/DXF, 3D models (GLB, OBJ, USDZ, IFC), shareable viewer, CSVs, JSON. Sanitised unless asked: no photos, notes or address, and no furniture without furniture:true. id "list" describes every format.',
    run: async (dir, a) => {
      if (a.id === 'list') return { ok: true, message: `${EXPORTERS.length} formats`, data: EXPORTERS.map(e => ({ id: e.id, label: e.label, file: e.ext + (e.post ? ` (+ post:${e.post})` : ''), for: e.uses, about: e.description })) };
      const extra: Partial<Awaited<ReturnType<typeof comparisonInputs>>> = a.id === 'comparison-sheet' ? await comparisonInputs(dir, a)
        : a.id === 'plan-svg' && a.cards ? { room: a.room, ...(a.photos && { assets: photoUris(dir, loadHome(dir)) }) } : {};
      const files = await exportFiles(dir, a.id, a.out, { furniture: a.furniture, address: a.address, title: a.title, preparedBy: a.preparedBy, dims: a.dims, scale: a.scale, cards: a.cards, ...extra }, a.post);
      const photos = ['comparison-sheet', 'plan-svg'].includes(a.id) && Object.keys(extra.assets ?? {}).length > 0;
      return { ok: true, message: `exported ${a.id}`, files, images: a.post === 'png' ? files : undefined, data: { includes: { furniture: !!a.furniture || ['mover-sheet', 'csv-inventory', 'home-json', 'comparison-sheet'].includes(a.id), address: !!a.address, photos, notes: a.id === 'home-json' }, ...(photos && { note: 'contains product photos: personal use, do not publish' }) } };
    },
  }),
];

TOOLS.push(
  tool({
    name: 'fetch_product',
    args: z.object({
      url: z.string().describe('the product page the user asked about'),
      maxImages: z.number().int().min(0).max(8).default(4), screenshot: z.boolean().default(true).describe('also save a screenshot of the page as an asset'),
      userConfirmed: z.boolean().optional().describe('the user said to read this page even though the store forbids automated access'),
    }),
    description: 'Read ONE product page the user asked about, once, from this computer: title, price, the JSON-LD and spec-table sizes as published (text, not interpreted), product images imported as assets, and a page screenshot. Amazon and similar stores are refused with advice to send screenshots. Then read the sizes yourself and call add_product with src "listing" and the quote.',
    run: async (dir, a) => {
      const { fetchProduct } = await import('./fetchProduct'); const r = await fetchProduct(dir, a);
      return { ok: true, message: `${r.title ?? r.url}: ${Object.keys(r.jsonLd).length} structured size field(s), ${r.specText.length} spec line(s), ${r.assets.length} asset(s)${r.failedImages.length ? `, ${r.failedImages.length} image(s) could not be fetched` : ''}`, data: r };
    },
  }),
  tool({
    name: 'cutout_image',
    args: z.object({
      asset: z.string().describe('the imported photo'), item: z.string().optional().describe('product to attach the cutout to (its image entry, crop and colour)'),
      crop: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional().describe('fractions 0..1; defaults to the crop on the item\'s image'),
      tolerance: z.number().min(2).max(80).default(28).describe('how far from pure white still counts as background (0-255)'),
      setColor: z.boolean().default(true).describe('colour the item\'s boxes with the photo\'s dominant colour'),
    }),
    description: 'Remove the white background from a product photo (flood fill from the edges), trim it and save it as a new asset. With item, the cutout becomes that product\'s billboard: it stands in the room at the listed width and height. If the photo is not a straight-on view (its shape differs from the listed width:height by more than 10%) it is shown as a card instead, and the reason is returned. Busy backgrounds do not work: ask for a photo on white or a transparent PNG.',
    run: async (dir, a) => {
      const { cutoutImage } = await import('./cutout'); const r = await cutoutImage(dir, a);
      return { ok: true, message: `cutout ${r.id}: ${r.w} × ${r.h} px, ${Math.round(r.background * 100)}% background removed, dominant colour ${r.color}${r.display ? `; shows as ${r.display.mode}${r.display.reason ? ` (${r.display.reason})` : ''}` : ''}`, data: r };
    },
  }),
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

/** Product photos (as data: URIs) and per-layout renders for the comparison sheet. Everything stays on this computer. */
async function comparisonInputs(dir: string, a: { layouts?: string[]; room?: string; renders?: string[] }) {
  const { changedRooms } = await import('../export');
  const { readFileSync, mkdtempSync, rmSync } = await import('node:fs'); const { tmpdir } = await import('node:os');
  const home = loadHome(dir), ids = a.layouts ?? home.layouts.map(l => l.id);
  const room = a.room ?? (changedRooms(home, ids).length === 1 ? changedRooms(home, ids)[0] : undefined);
  const assets: Record<string, string> = {};
  const used = new Set(ids.flatMap(id => withLayout(home, id).placements).flatMap(p => home.items.find(i => i.id === p.item)?.product?.images.map(im => im.asset) ?? []));
  for (const x of home.assets) if (used.has(x.id) && x.file) { try { assets[x.id] = `data:${x.mime};base64,${readFileSync(join(dir, x.file)).toString('base64')}`; } catch { /* missing file: card shows without photo */ } }
  const presets = (a.renders ?? (room ? ['doorway:{room}'] : ['orbit'])).map(p => p.replace('{room}', room ?? ''));
  const renders: Record<string, { label: string; src: string }[]> = {};
  if (presets.length) {
    const tmp = mkdtempSync(join(tmpdir(), 'op-sheet-'));
    try {
      const jobs = ids.flatMap((id, i) => presets.map((preset, k) => { const h = withLayout(home, id); return { id, label: resolveView(h, { preset }).note, spec: { home: h, camera: resolveView(h, { preset }), width: 900, height: 600, fitColors: true, labels: true, assets: photoUris(dir, h) }, out: join(tmp, `${i}-${k}.png`) }; }));
      const { renderSnapshots } = await import('./snapshot');
      await renderSnapshots(jobs, 2);
      for (const j of jobs) (renders[j.id] ??= []).push({ label: j.label, src: `data:image/png;base64,${readFileSync(j.out).toString('base64')}` });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  return { layouts: ids, room, assets, renders, date: new Date().toISOString().slice(0, 10) };
}

export const getTool = (name: string) => TOOLS.find(t => t.name === name);

/** Validate the arguments and run the tool. Never throws: errors come back as ok:false. */
export async function runTool(dir: string, name: string, args: unknown): Promise<ToolResult> {
  const t = getTool(name); if (!t) return { ok: false, message: `unknown tool "${name}"` };
  const parsed = t.args.safeParse(args ?? {});
  if (!parsed.success) return { ok: false, message: `bad arguments for ${name}: ${parsed.error.issues.map(i => `${i.path.join('.') || '(args)'}: ${i.message}`).join('; ')}` };
  try { return await t.run(dir, parsed.data); } catch (e: any) { return { ok: false, message: String(e?.message ?? e) }; }
}
