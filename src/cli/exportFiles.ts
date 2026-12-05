import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, existsSync, statSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHome } from './store';
import { runExport, getExporter, type ExportOptions } from '../export';

/** Run an exporter and write the files. `post` turns a page/drawing into PDF or PNG with local headless Chromium. Nothing is uploaded. */
export async function exportFiles(homeDir: string, id: string, out: string | undefined, opts: ExportOptions, post?: 'pdf' | 'png'): Promise<string[]> {
  const ex = getExporter(id); if (!ex) throw new Error(`unknown export "${id}". Run: hs export list`);
  if (id === 'viewer-html') opts = { ...opts, viewerBundle: await viewerBundle() };
  const files = runExport(loadHome(homeDir), id, opts), written: string[] = [];
  // `out` is a directory if it ends in / or already is one, or if there are several files; otherwise it is the file path.
  const outIsDir = !!out && (out.endsWith('/') || files.length > 1 || (existsSync(out) && statSync(out).isDirectory()));
  const dir = out ? (outIsDir ? resolve(out) : dirname(resolve(out))) : resolve('exports');
  mkdirSync(dir, { recursive: true });
  const first = files[0], target = (name: string) => (out && !outIsDir ? resolve(out) : resolve(dir, name));
  if (post) {
    if (!/html|svg/.test(first.mime)) throw new Error(`${id} cannot be turned into a ${post}`);
    const html = first.mime.includes('svg') ? `<!doctype html><html><body style="margin:0;background:#fff">${first.data}</body></html>` : String(first.data);
    const file = target(first.name.replace(/\.\w+$/, '.' + post));
    const { chromium } = createRequire(import.meta.url)('playwright');
    const browser = await chromium.launch({ args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } }); await page.setContent(html);
      if (post === 'pdf') await page.pdf({ path: file, format: 'Letter', printBackground: true, preferCSSPageSize: true, landscape: first.mime.includes('svg') });
      else await (first.mime.includes('svg') ? page.locator('svg').first() : page).screenshot({ path: file });
    } finally { await browser.close(); }
    return [file];
  }
  for (const f of files) { const file = target(f.name); writeFileSync(file, f.data); written.push(file); }
  return written;
}

/** The viewer bundle is a build artifact (public/viewer.iife.js). Build it on first use. */
async function viewerBundle(): Promise<string> {
  const file = resolve('public/viewer.iife.js');
  if (!existsSync(file)) { const { build } = await import('vite'); await build({ configFile: resolve('vite.viewer.config.ts'), logLevel: 'silent' }); }
  return readFileSync(file, 'utf8');
}
