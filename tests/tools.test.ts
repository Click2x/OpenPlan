import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS, runTool } from '../src/node/tools';
import { buildSample, applyVerb, VERB_ARGS, VERBS } from '../src/core';

const home = () => { const d = mkdtempSync(join(tmpdir(), 'op-')); writeFileSync(join(d, 'home.json'), JSON.stringify(buildSample().home)); return d; };

describe('tool registry', () => {
  it('has the agent-facing tools with object arg schemas', () => {
    expect(TOOLS.map(t => t.name)).toEqual(expect.arrayContaining(['show', 'read_home', 'undo', 'render_view', 'export']));
  });
  it('rejects bad arguments without throwing', async () => {
    const r = await runTool(home(), 'render_view', { preset: 'sideways' });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/preset/);
    expect((await runTool(home(), 'nope', {})).ok).toBe(false);
  });
  it('eye preset needs a position', async () => {
    const r = await runTool(home(), 'render_view', { preset: 'eye', x: 10 });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/x, y and yaw/);
  });
  it('export writes files and lists formats', async () => {
    const d = home();
    const list = await runTool(d, 'export', { id: 'list' }); expect((list.data as unknown[]).length).toBeGreaterThan(10);
    const r = await runTool(d, 'export', { id: 'csv-rooms', out: join(d, 'out') + '/' });
    expect(r.ok).toBe(true); expect(existsSync(r.files![0])).toBe(true); expect(readFileSync(r.files![0], 'utf8')).toMatch(/room/i);
  });
});

describe('typed verb args', () => {
  it('only names real verbs', () => { for (const k of Object.keys(VERB_ARGS)) expect(VERBS as readonly string[]).toContain(k); });
  it('gives a readable error for a wrong type', () => {
    const r = applyVerb(buildSample().home, 'set_edge', { room: 'hall', edge: 'e1', length: 'long' });
    expect(r.ok).toBe(false); expect(r.message).toMatch(/length/);
  });
  it('still accepts feet-and-inches strings', () => {
    expect(applyVerb(buildSample().home, 'set_edge', { room: 'hall', edge: 'e1', length: "4' 2\"", src: 'measured' }).ok).toBe(true);
  });
});
