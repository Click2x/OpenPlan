// One product page, fetched once from the user's own machine when they ask about that product. Returns what the page
// publishes (JSON-LD Product, Open Graph, dimension-looking spec lines, image candidates imported as assets, a page
// screenshot). It does NOT interpret dimensions: the agent reads them, tags them src "listing" with the quote, and
// calls add_product. Stores whose terms forbid automated access are refused unless the user confirms.
import { importBytes, importImage } from './assets';
import { launchChromium } from './browser';

/** Hosts whose conditions of use prohibit automated access: ask for screenshots instead. */
export const BLOCKED_HOSTS = [/(^|\.)amazon\.[a-z.]+$/i, /(^|\.)amzn\.(to|com|eu)$/i, /(^|\.)a\.co$/i];
export const SCREENSHOT_ADVICE = 'This store does not allow automated access. Save the product photos and a screenshot of the dimensions (or the size chart), then import_image each file, or drop them on the app.';

export interface ProductPage {
  url: string; title?: string; brand?: string; sku?: string; price?: { v: number; currency: string };
  /** dimension fields from JSON-LD, as published (text, not interpreted) */ jsonLd: Record<string, string>;
  /** lines from the page that look like sizes, as published */ specText: string[];
  images: string[];
}

/** Where product data comes from. The page reader is the default; a licensed retailer API is the route for a hosted app. */
export interface ProductSource { id: string; canHandle(url: URL): boolean; read(url: URL): Promise<ProductPage & { hotlinkImages?: boolean }> }

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const text = (html: string) => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<(br|\/p|\/li|\/tr|\/div|\/h\d|\/dd|\/dt|\/th|\/td)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '));
const SIZE = /\d+(\.\d+)?\s*(?:"|”|''|in\b|inch|inches|cm\b|mm\b|ft\b|')/i;
const DIM_WORDS = /\b(dimension|size|width|height|depth|length|overall|assembled|seat|headboard|mattress|W\b|D\b|H\b|L\b)/i;

/** Parse a product page's HTML (pure; no network). */
export function parseProductHtml(html: string, url: string): ProductPage {
  const p: ProductPage = { url, jsonLd: {}, specText: [], images: [] };
  const abs = (u: string) => { try { return new URL(decode(u), url).href; } catch { return undefined; } };
  // JSON-LD Product (possibly inside @graph or an array)
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown; try { data = JSON.parse(m[1]); } catch { continue; }
    const all: any[] = []; const walk = (x: any) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { all.push(x); if (x['@graph']) walk(x['@graph']); } }; walk(data);
    const prod = all.find(x => [].concat(x['@type']).includes('Product' as never)); if (!prod) continue;
    p.title ??= prod.name; p.sku ??= prod.sku; p.brand ??= typeof prod.brand === 'string' ? prod.brand : prod.brand?.name;
    const offer = [].concat(prod.offers ?? [])[0] as any; if (offer?.price !== undefined && !p.price) p.price = { v: Number(offer.price), currency: offer.priceCurrency ?? 'USD' };
    for (const k of ['width', 'height', 'depth', 'length', 'size', 'weight']) {
      const v = prod[k]; if (v === undefined) continue;
      p.jsonLd[k] = typeof v === 'object' ? [v.value, v.unitText ?? v.unitCode].filter(x => x !== undefined).join(' ') : String(v);
    }
    for (const ad of [].concat(prod.additionalProperty ?? []) as any[]) if (ad?.name && ad?.value !== undefined && (DIM_WORDS.test(ad.name) || SIZE.test(String(ad.value)))) p.jsonLd[ad.name] = `${ad.value}${ad.unitText ? ' ' + ad.unitText : ''}`;
    for (const im of [].concat(prod.image ?? []) as any[]) { const u = abs(typeof im === 'string' ? im : im?.url ?? ''); if (u) p.images.push(u); }
  }
  // Open Graph
  const meta = (prop: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, 'i'))?.[1] ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, 'i'))?.[1];
  p.title ??= meta('og:title') ? decode(meta('og:title')!) : html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
  for (const k of ['og:image', 'og:image:url', 'twitter:image']) { const u = meta(k); const a = u && abs(u); if (a) p.images.push(a); }
  const amt = meta('product:price:amount') ?? meta('og:price:amount'); if (amt && !p.price) p.price = { v: Number(amt), currency: meta('product:price:currency') ?? meta('og:price:currency') ?? 'USD' };
  // spec lines: short lines with a size in them and a dimension word nearby
  const lines = text(html).split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], prev = lines[i - 1] ?? '';
    if (l.length > 160 || !SIZE.test(l)) continue;
    const label = prev.length < 60 && !SIZE.test(prev) && DIM_WORDS.test(prev); // a table row split over two lines: "Overall dimensions" / "55.1"W x ..."
    if (label) p.specText.push(`${prev}: ${l}`); else if (DIM_WORDS.test(l)) p.specText.push(l);
  }
  p.specText = [...new Set(p.specText)].slice(0, 40);
  p.images = [...new Set(p.images)];
  return p;
}

/** The default source: fetch the page HTML once, on this machine. */
export const pageSource: ProductSource = {
  id: 'page', canHandle: () => true,
  async read(url) {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (OpenPlan; personal product check)', accept: 'text/html' } });
    if (!res.ok) throw new Error(`the page answered HTTP ${res.status}. ${SCREENSHOT_ADVICE}`);
    const ct = res.headers.get('content-type') ?? ''; if (!/html/i.test(ct)) throw new Error(`not an HTML page (${ct || 'no content type'})`);
    return parseProductHtml(await res.text(), res.url || url.href);
  },
};

/** Licensed route, not wired up: a retailer product API (e.g. an affiliate programme). Its images are hotlinked, not stored. */
export const retailerApiSource: ProductSource = {
  id: 'retailer-api',
  canHandle: () => !!process.env.OPENPLAN_RETAILER_API, // set only once an adapter with real credentials exists
  async read() { throw new Error('the retailer API source is a stub: it needs an affiliate/API account and an adapter. Use the page reader or screenshots.'); },
};
export const SOURCES: ProductSource[] = [retailerApiSource, pageSource];

export interface FetchProductResult extends ProductPage { source: string; assets: { id: string; role: 'hero' | 'side' | 'lifestyle' | 'dimensions'; sourceUrl?: string }[]; failedImages: string[]; note: string }

export async function fetchProduct(dir: string, a: { url: string; maxImages?: number; screenshot?: boolean; userConfirmed?: boolean }): Promise<FetchProductResult> {
  const url = new URL(a.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('only http(s) product pages can be read');
  if (BLOCKED_HOSTS.some(r => r.test(url.hostname)) && !a.userConfirmed) throw new Error(SCREENSHOT_ADVICE);
  const src = SOURCES.find(s => s.canHandle(url))!;
  const page = await src.read(url);
  const assets: FetchProductResult['assets'] = [], failedImages: string[] = [];
  for (const [i, u] of page.images.slice(0, a.maxImages ?? 4).entries()) {
    if (page.hotlinkImages) { failedImages.push(u); continue; } // a licensed API would register api-hotlink assets here
    try { const r = await importImage(dir, { url: u, note: `${page.title ?? url.hostname} image ${i + 1}` }); assets.push({ id: r.id, role: i === 0 ? 'hero' : 'side', sourceUrl: u }); }
    catch { failedImages.push(u); }
  }
  if (a.screenshot !== false) {
    const b = await launchChromium();
    try {
      const pg = await b.newPage({ viewport: { width: 1280, height: 1600 } });
      await pg.goto(url.href, { waitUntil: 'load', timeout: 20000 });
      const shot = await pg.screenshot({ fullPage: false });
      const r = importBytes(dir, shot, { origin: 'user-fetch', sourceUrl: url.href, note: `page screenshot of ${url.hostname}` });
      assets.push({ id: r.id, role: 'dimensions', sourceUrl: url.href });
    } catch { /* the page text is still returned */ } finally { await b.close(); }
  }
  return { ...page, source: src.id, assets, failedImages,
    note: 'Sizes are given as published; nothing was interpreted. Put each one in add_product dims with src "listing" and the quote as written (or "listing-image" if you read it off a picture). Photos are for this household only.' };
}
