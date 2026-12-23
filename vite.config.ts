import { defineConfig, type Plugin } from 'vite';
import { randomBytes } from 'node:crypto';
import { watch, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolveDir, loadHome, runVerb, undo, homePath } from './src/node/store';

// Local API: the browser edits through the same verbs as the CLI. Bound to 127.0.0.1, token + same-origin required to write.
function homeApi(): Plugin {
  const dir = resolveDir();
  const token = randomBytes(16).toString('hex');
  const clients = new Set<ServerResponse>();
  const json = (res: ServerResponse, code: number, body: unknown) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  const body = (req: IncomingMessage) => new Promise<any>((ok, no) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 1e6) { no(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(e); } });
  });
  return {
    name: 'home-api',
    transformIndexHtml: html => html.replace('</head>', `<meta name="hs-token" content="${token}"></head>`),
    configureServer(server) {
      let t: NodeJS.Timeout | undefined;
      try { watch(homePath(dir), () => { clearTimeout(t); t = setTimeout(() => clients.forEach(c => c.write('data: changed\n\n')), 80); }); } catch { /* no file yet */ }
      server.middlewares.use('/api', async (req, res) => {
        try {
          const url = (req.url ?? '/').split('?')[0];
          if (req.method === 'GET' && url === '/home') return json(res, 200, { home: loadHome(dir), dir });
          if (req.method === 'GET' && url.startsWith('/asset/')) { // product photos for the live 3D view; local only, from the home's assets/
            const { assetFile } = await server.ssrLoadModule('/src/node/assets.ts');
            const { file, mime } = assetFile(dir, decodeURIComponent(url.slice(7)));
            res.writeHead(200, { 'content-type': mime, 'cache-control': 'max-age=3600' }); res.end(readFileSync(file)); return;
          }
          if (req.method === 'GET' && url.startsWith('/export/')) { // a sheet the export tool just wrote to exports/ (file name only, no folders)
            const name = decodeURIComponent(url.slice(8)), mime = ({ pdf: 'application/pdf', png: 'image/png', html: 'text/html', svg: 'image/svg+xml' } as Record<string, string>)[name.split('.').pop()!.toLowerCase()];
            if (!/^[\w.-]+$/.test(name) || name.startsWith('.') || !mime) return json(res, 400, { ok: false, message: 'bad file name' });
            const { resolve: rs, join: jn } = await import('node:path');
            res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' }); res.end(readFileSync(jn(rs('exports'), name))); return;
          }
          if (req.method === 'GET' && url === '/events') {
            res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
            res.write('retry: 1500\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
          }
          if (req.method === 'POST') {
            const origin = req.headers.origin;
            if (req.headers['x-hs-token'] !== token || (origin && new URL(origin).host !== req.headers.host)) return json(res, 403, { ok: false, message: 'forbidden' });
            if (url === '/verb') { const b = await body(req); const r = runVerb(dir, String(b.verb), b.args ?? {}); return json(res, r.ok ? 200 : 400, { ok: r.ok, message: r.message, data: r.data, summary: r.summary }); }
            if (url === '/upload') { // raw image bytes, 15 MB cap; stored by content hash in the home's assets/
              const chunks: Buffer[] = []; let n = 0;
              await new Promise<void>((ok, no) => { req.on('data', (c: Buffer) => { n += c.length; if (n > 15 * 1024 * 1024) { no(new Error('image is larger than 15 MB')); req.destroy(); } else chunks.push(c); }); req.on('end', () => ok()); req.on('error', no); });
              const { importBytes } = await server.ssrLoadModule('/src/node/assets.ts');
              const name = String(req.headers['x-filename'] ?? '').slice(0, 200);
              return json(res, 200, { ok: true, ...importBytes(dir, Buffer.concat(chunks), { note: name ? decodeURIComponent(name) : undefined }) });
            }
            if (url === '/tool') { const b = await body(req); const { runTool } = await server.ssrLoadModule('/src/node/tools.ts'); const r = await runTool(dir, String(b.tool), b.args ?? {}); return json(res, r.ok ? 200 : 400, r); }
            if (url === '/undo') { const ok = undo(dir); return json(res, 200, { ok, home: loadHome(dir) }); }
          }
          json(res, 404, { ok: false, message: 'not found' });
        } catch (e: any) { json(res, 500, { ok: false, message: String(e?.message ?? e) }); }
      });
    },
  };
}
export default defineConfig({ plugins: [homeApi()], build: { target: 'es2022' }, server: { host: '127.0.0.1' } });
