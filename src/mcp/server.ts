#!/usr/bin/env tsx
// MCP wrapper (stdio) over the same verbs the CLI and the web app use. No network, no accounts.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { VERBS, READONLY, summarize, VERB_DOCS } from '../core';
import { resolveDir, loadHome, runVerb, undo } from '../cli/store';

const dir = resolveDir();
const server = new McpServer({ name: 'openplan', version: '0.1.0' });
const text = (x: unknown) => ({ content: [{ type: 'text' as const, text: typeof x === 'string' ? x : JSON.stringify(x, null, 2) }] });


for (const verb of VERBS) {
  server.registerTool(verb, {
    description: VERB_DOCS[verb] ?? `OpenPlan verb ${verb}.`,
    inputSchema: { args: z.record(z.string(), z.any()).optional().describe('verb arguments') },
    annotations: { readOnlyHint: READONLY.has(verb) },
  }, async ({ args }) => {
    const r = runVerb(dir, verb, args ?? {});
    return { ...text({ ok: r.ok, message: r.message, ...(r.data !== undefined && { data: r.data }), ...(r.summary && { summary: r.summary }) }), isError: !r.ok };
  });
}
server.registerTool('show', { description: 'Summary of the home: room status, problems, top questions. Start here.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () => text(summarize(loadHome(dir))));
server.registerTool('read_home', { description: 'The full home.json (source of truth).', inputSchema: {}, annotations: { readOnlyHint: true } }, async () => text(loadHome(dir)));
server.registerTool('undo', { description: 'Restore the previous home.json.', inputSchema: {} }, async () => text({ ok: undo(dir) }));
await server.connect(new StdioServerTransport());
