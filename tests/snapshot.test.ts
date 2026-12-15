// Headless render smoke test. Skipped when no browser is available on this machine.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTool } from '../src/node/tools';
import { buildSample } from '../src/core';
import { launchChromium } from '../src/node/browser';

const hasBrowser = await launchChromium().then(b => (b.close(), true), () => false);

describe.skipIf(!hasBrowser)('render_view', () => {
  it('renders orbit and top at the requested size, not blank', async () => {
    const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(buildSample().home));
    const r = await runTool(d, 'render_view', { views: [{ preset: 'orbit' }, { preset: 'top' }], width: 400, height: 300 });
    expect(r.ok, r.message).toBe(true); expect(r.files).toHaveLength(2);
    for (const f of r.files!) {
      const png = readFileSync(f);
      expect(png.readUInt32BE(16)).toBe(400); expect(png.readUInt32BE(20)).toBe(300);
      expect(png.length).toBeGreaterThan(2000); // a single flat colour compresses to a few hundred bytes
    }
  }, 60000);
});
