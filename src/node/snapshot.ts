// Headless 3D snapshot: loads the snapshot bundle with page.setContent (no dev server, no app chrome) and screenshots the canvas.
import { existsSync, readFileSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './browser';
import type { SnapshotSpec } from '../render/spec';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const newest = (d: string): number => readdirSync(d, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(d, e.name)) : statSync(join(d, e.name)).mtimeMs), 0);
/** Build a browser bundle when it is missing or older than its sources (core, render and the entry folder). */
export async function bundle(name: 'snapshot' | 'viewer'): Promise<string> {
  const file = resolve(ROOT, `public/${name}.iife.js`);
  const src = existsSync(resolve(ROOT, 'src')) ? Math.max(...['core', 'render', name].map(d => newest(resolve(ROOT, 'src', d)))) : 0;
  if (!existsSync(file) || statSync(file).mtimeMs < src) { const { build } = await import('vite'); await build({ configFile: resolve(ROOT, `vite.${name}.config.ts`), root: ROOT, logLevel: 'silent' }); }
  return readFileSync(file, 'utf8');
}
export const snapshotBundle = () => bundle('snapshot');

/** Render each spec to a PNG. One browser for the whole batch. Returns the files written. */
export async function renderSnapshots(jobs: { spec: SnapshotSpec; out: string }[], scale = 2): Promise<string[]> {
  const code = await snapshotBundle();
  const browser = await launchChromium();
  const files: string[] = [];
  try {
    for (const { spec, out } of jobs) {
      const page = await browser.newPage({ viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: scale });
      const errors: string[] = []; page.on('pageerror', (e: Error) => errors.push(e.message));
      await page.setContent(`<!doctype html><html><body style="margin:0;overflow:hidden"><div id="wrap" style="position:relative;width:max-content"><canvas id="stage" style="display:block"></canvas></div><script>${code.replace(/<\/script/gi, '<\\/script')}</script></body></html>`);
      await page.evaluate((s: SnapshotSpec) => (window as any).__render(s), { ...spec, width: spec.width, height: spec.height });
      if (errors.length) throw new Error('snapshot page errors: ' + errors.join('; '));
      mkdirSync(dirname(resolve(out)), { recursive: true });
      await page.locator('#wrap').screenshot({ path: resolve(out) });
      files.push(resolve(out)); await page.close();
    }
  } finally { await browser.close(); }
  return files;
}
