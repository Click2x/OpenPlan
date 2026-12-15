#!/usr/bin/env tsx
// MCP wrapper (stdio) over the two registries: pure verbs (change home.json) and I/O tools (render, export, show, undo).
// The CLI and the web app serve the same lists. No network, no accounts.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { VERBS, READONLY, VERB_DOCS, VERB_INPUT_ARGS } from '../core';
import { resolveDir, runVerb } from '../node/store';
import { TOOLS, runTool } from '../node/tools';

const dir = resolveDir();
const server = new McpServer({ name: 'openplan', version: '0.2.0' });
const text = (x: unknown) => ({ type: 'text' as const, text: typeof x === 'string' ? x : JSON.stringify(x, null, 2) });

for (const verb of VERBS) {
  server.registerTool(verb, {
    description: VERB_DOCS[verb] ?? `OpenPlan verb ${verb}.`,
    inputSchema: { args: (VERB_INPUT_ARGS[verb] ?? z.record(z.string(), z.any())).optional().describe('verb arguments') },
    annotations: { readOnlyHint: READONLY.has(verb) },
  }, async ({ args }) => {
    const r = runVerb(dir, verb, (args ?? {}) as Record<string, unknown>);
    return { content: [text({ ok: r.ok, message: r.message, ...(r.data !== undefined && { data: r.data }), ...(r.summary && { summary: r.summary }) })], isError: !r.ok };
  });
}

for (const t of TOOLS) {
  const shape = t.args instanceof z.ZodObject ? (t.args as z.ZodObject<z.ZodRawShape>).shape : {};
  server.registerTool(t.name, { description: t.description, inputSchema: shape, annotations: { readOnlyHint: !!t.readOnly } }, async (args: unknown) => {
    const r = await runTool(dir, t.name, args);
    const content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] = [text({ ok: r.ok, message: r.message, ...(r.data !== undefined && { data: r.data }), ...(r.files && { files: r.files }) })];
    for (const f of r.images ?? []) content.push({ type: 'image', data: readFileSync(f).toString('base64'), mimeType: f.endsWith('.jpg') ? 'image/jpeg' : f.endsWith('.webp') ? 'image/webp' : 'image/png' });
    return { content, isError: !r.ok };
  });
}
await server.connect(new StdioServerTransport());
