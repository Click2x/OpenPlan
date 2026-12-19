import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHome } from './store';
import type { Home } from '../core';
import { runExport, getExporter, type ExportOptions } from '../export';
import { launchChromium } from './browser';

/** Run an exporter and write the files. `post` turns a page/drawing into PDF or PNG with local headless Chromium. Nothing is uploaded. */
export async function exportFiles(homeDir: string, id: string, out: string | undefined, opts: ExportOptions, post?: 'pdf' | 'png', home: Home = loadHome(homeDir)): Promise<string[]> {
  const ex = getExporter(id); if (!ex) throw new Error(`unknown export "${id}". Run: hs export list`);
  if (id === 'viewer-html') opts = { ...opts, viewerBundle: await viewerBundle() };
  const files = runExport(home, id, opts), written: string[] = [];
  // `out` is a directory if it ends in / or already is one, or if there are several files; otherwise it is the file path.
  const outIsDir = !!out && (out.endsWith('/') || files.length > 1 || (existsSync(out) && statSync(out).isDirectory()));
  const dir = out ? (outIsDir ? resolve(out) : dirname(resolve(out))) : resolve('exports');
  mkdirSync(dir, { recursive: true });
  const first = files[0], target = (name: string) => (out && !outIsDir ? resolve(out) : resolve(dir, name));
  if (post) {
    if (!/html|svg/.test(first.mime)) throw new Error(`${id} cannot be turned into a ${post}`);
    const html = first.mime.includes('svg') ? `<!doctype html><html><body style="margin:0;background:#fff">${first.data}</body></html>` : String(first.data);
    const file = target(first.name.replace(/\.\w+$/, '.' + post)).replace(/\.\w+$/, '.' + post); // out may name the html; the result is .pdf/.png
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: post === 'png' && !first.mime.includes('svg') ? 2 : 1 }); await page.setContent(html, { waitUntil: 'load' });
      if (post === 'pdf') await page.pdf({ path: file, format: 'Letter', printBackground: true, preferCSSPageSize: true, landscape: first.mime.includes('svg') });
      else if (first.mime.includes('svg')) await page.locator('svg').first().screenshot({ path: file });
      else await page.screenshot({ path: file, fullPage: true });
    } finally { await browser.close(); }
    return [file];
  }
  for (const f of files) { const file = target(f.name); writeFileSync(file, f.data); written.push(file); }
  return written;
}

async function viewerBundle(): Promise<string> { const { bundle } = await import('./snapshot'); return bundle('viewer'); }
