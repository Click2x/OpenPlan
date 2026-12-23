// Layering rules that keep the core portable to the future app (see docs/PLAN-product-viz.md section 12).
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
const imports = (f: string) => [...readFileSync(f, 'utf8').matchAll(/(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g)].map(m => m[1]);

describe('import boundaries', () => {
  it('src/core imports only zod and itself', () => {
    for (const f of files('src/core')) for (const i of imports(f)) expect(i === 'zod' || i.startsWith('./'), `${f} imports ${i}`).toBe(true);
  });
  it('src/render imports only three, core and itself', () => {
    for (const f of files('src/render')) for (const i of imports(f)) expect(i === 'three' || i.startsWith('three/') || i.startsWith('./') || i === '../core', `${f} imports ${i}`).toBe(true);
  });
  it('src/export imports only core and itself', () => {
    for (const f of files('src/export')) for (const i of imports(f)) expect(i.startsWith('./') || i.startsWith('../core'), `${f} imports ${i}`).toBe(true);
  });
  it('src/kit imports only core, export, zod and itself; only its entry file touches the disk', () => {
    for (const f of files('src/kit')) for (const i of imports(f)) expect(i === 'zod' || /^\.\/|^\.\.\/(core|export)/.test(i) || (f.endsWith('main.ts') && i === 'node:fs'), `${f} imports ${i}`).toBe(true);
  });
  it('the viewer and snapshot bundles never import the web app', () => {
    for (const f of [...files('src/viewer'), ...files('src/snapshot')]) for (const i of imports(f)) expect(i.includes('/web'), `${f} imports ${i}`).toBe(false);
  });
});
