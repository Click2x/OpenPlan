// Gives the agent eyes: serve the app locally, screenshot a view, return the file path.
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export async function renderView(homeDir: string, view: 'plan' | '3d', out: string): Promise<string> {
  process.env.HS_HOME = homeDir;
  const { chromium } = createRequire(import.meta.url)('playwright');
  const server = await createServer({ configFile: resolve('vite.config.ts'), server: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
  await server.listen();
  const url = server.resolvedUrls!.local[0];
  const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, deviceScaleFactor: 1 });
    const errors: string[] = []; page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(url); await page.waitForSelector('#plan path', { timeout: 15000 });
    if (view === '3d') { await page.click('[data-view="3d"]'); await page.waitForTimeout(1200); }
    mkdirSync(dirname(resolve(out)), { recursive: true });
    await page.screenshot({ path: resolve(out) });
    if (errors.length) throw new Error('page errors: ' + errors.join('; '));
    return resolve(out);
  } finally { await browser.close(); await server.close(); }
}

