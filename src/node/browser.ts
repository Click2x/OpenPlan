// Finds a headless Chromium on this machine. Order: a full `playwright` install (bundled browser), then
// `playwright-core` with the system Chrome, then Edge. No browser download is ever triggered from here.
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const ARGS = ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export async function launchChromium(): Promise<any> {
  const tried: string[] = [];
  for (const mod of ['playwright', 'playwright-core']) {
    let chromium: any;
    try { ({ chromium } = req(mod)); } catch { tried.push(`${mod}: not installed`); continue; }
    for (const channel of mod === 'playwright' ? [undefined, 'chrome', 'msedge'] : ['chrome', 'msedge', undefined]) {
      try { return await chromium.launch({ args: ARGS, ...(channel && { channel }) }); }
      catch (e: any) { tried.push(`${mod}${channel ? ` (${channel})` : ''}: ${String(e?.message ?? e).split('\n')[0]}`); }
    }
  }
  throw new Error(`No headless browser found. Install Chrome or Edge, or use the web app's Snapshot button.\n  ${tried.join('\n  ')}`);
}
