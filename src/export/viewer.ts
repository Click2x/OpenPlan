import type { Home } from '../core';
import { esc } from './planSvg';

/** Wrap the prebuilt viewer bundle and a sanitised home into one self-contained HTML file. */
export function buildViewerHtml(home: Home, o: { viewerBundle?: string; title?: string; address?: string; preparedBy?: string }): string {
  if (!o.viewerBundle) throw new Error('viewer bundle missing: run `npm run build:viewer` (the CLI does this for you; the web app fetches /viewer.iife.js)');
  const safe = (x: unknown) => JSON.stringify(x).replace(/</g, '\\u003c').replace(new RegExp('[\\u2028\\u2029]', 'g'), '');
  const title = o.title ?? home.name;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
html,body{margin:0;height:100%;font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;background:#dfe8ee;color:#26241f}
#bar{position:fixed;top:0;left:0;right:0;display:flex;gap:10px;align-items:center;padding:8px 12px;background:rgba(250,248,243,.94);border-bottom:1px solid #d6d0c2;z-index:5;flex-wrap:wrap}
#vtitle{font-weight:650}#vaddr{color:#7a7568}.sp{flex:1}
button,select{font:inherit;border:1px solid #d6d0c2;background:#fff;padding:4px 10px;border-radius:6px;cursor:pointer}button.on{background:#26241f;color:#fff;border-color:#26241f}
#three{position:fixed;inset:44px 0 0 0;display:block}#three canvas{display:block}
#hud{position:fixed;left:12px;bottom:12px;background:rgba(250,248,243,.92);border:1px solid #d6d0c2;border-radius:8px;padding:8px 10px;font-size:12px;max-width:420px;display:none;z-index:5}
#toast,#compass{display:none}.muted{color:#7a7568}.foot{position:fixed;right:12px;bottom:10px;font-size:11px;color:#7a7568;z-index:5}
</style></head><body>
<div id="bar"><span id="vtitle"></span><span id="vaddr"></span><span class="sp"></span><button id="vorbit" class="on">Orbit</button><button id="vwalk">Walk through</button><select id="vrooms"></select></div>
<div id="three"></div><div id="hud"></div><div id="toast"></div><div id="compass"></div>
<div class="foot">${o.preparedBy ? 'Prepared by ' + esc(o.preparedBy) + ' · ' : ''}Dimensions approximate. Drag to look around, scroll to zoom.</div>
<script>window.__HOME__=${safe(home)};window.__META__=${safe({ title, address: o.address })};</script>
<script>${o.viewerBundle.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}
