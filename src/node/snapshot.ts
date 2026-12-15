// Headless 3D snapshot: loads the snapshot bundle with page.setContent (no dev server, no app chrome) and screenshots the canvas.
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './browser';
import type { SnapshotSpec } from '../render/spec';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The snapshot bundle is a build artifact (public/snapshot.iife.js). Build it on first use. */
export async function snapshotBundle(): Promise<string> {
  const file = resolve(ROOT, 'public/snapshot.iife.js');
  if (!existsSync(file)) { const { build } = await import('vite'); await build({ configFile: resolve(ROOT, 'vite.snapshot.config.ts'), root: ROOT, logLevel: 'silent' }); }
  return readFileSync(file, 'utf8');
}

/** Render each spec to a PNG. One browser for the whole batch. Returns the files written. */
export async function renderSnapshots(jobs: { spec: SnapshotSpec; out: string }[], scale = 2): Promise<string[]> {
  const bundle = await snapshotBundle();
  const browser = await launchChromium();
  const files: string[] = [];
  try {
    for (const { spec, out } of jobs) {
      const page = await browser.newPage({ viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: scale });
      const errors: string[] = []; page.on('pageerror', (e: Error) => errors.push(e.message));
      await page.setContent(`<!doctype html><html><body style="margin:0;overflow:hidden"><canvas id="stage" style="display:block"></canvas><script>${bundle.replace(/<\/script/gi, '<\\/script')}</script></body></html>`);
      await page.evaluate((s: SnapshotSpec) => (window as any).__render(s), { ...spec, width: spec.width, height: spec.height });
      if (errors.length) throw new Error('snapshot page errors: ' + errors.join('; '));
      mkdirSync(dirname(resolve(out)), { recursive: true });
      await page.locator('#stage').screenshot({ path: resolve(out) });
      files.push(resolve(out)); await page.close();
    }
  } finally { await browser.close(); }
  return files;
}
