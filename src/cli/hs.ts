#!/usr/bin/env tsx
// hs: the agent-facing CLI. Everything the web app can do goes through the same verbs.
import { VERBS, validateHome, computeFit, summarize, agentPrompt, parseCommands, applyBatch } from '../core';
import { resolveDir, loadHome, runVerb, undo } from './store';

const argv = process.argv.slice(2);
let dir: string | undefined;
const hi = argv.indexOf('--home'); if (hi >= 0) { dir = argv[hi + 1]; argv.splice(hi, 2); }
const [cmd, ...rest] = argv;
const home = resolveDir(dir);
const out = (x: unknown) => console.log(JSON.stringify(x, null, 2));

const HELP = `hs [--home DIR] <command>
  show                     summary: rooms, status, problems, top questions
  <verb> '<json args>'     ${VERBS.join(', ')}
  prompt                   print instructions to paste into ANY chat assistant; its reply is a command list
  batch <file|->           apply a command list ({"commands":[{verb,args}]}, or a pasted reply) in order
  undo                     restore the previous home.json
  render <plan|3d> [out.png]  screenshot a view so you can look at your own work
  export list              every export format and what it is for
  schema [out]             write the JSON Schema for home.json (default schema/home.schema.json)
  export <id> [out] [--pdf|--png] [--furniture] [--address "..."] [--title "..."] [--by "..."] [--no-dims] [--scale 48]
                           sheets, drawings, 3D models, CSVs, JSON. Sanitised unless you ask: no photos,
                           notes or address, and no furniture without --furniture
Examples:
  hs add_room '{"id":"bed","name":"Bedroom","rect":{"w":132,"d":120}}'
  hs set_edge '{"room":"bed","edge":"e2","length":121.5,"src":"measured"}'
  hs flip_room '{"room":"bed"}'      # "the bump is on the other side"
  hs questions                       # what the sketches can't tell us
  hs list_annotations                # whiteboard comments waiting for you`;

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help') return console.log(HELP);
  if (cmd === 'show') { const h = loadHome(home); return out({ name: h.name, ...summarize(h), openAnnotations: h.annotations.filter(a => a.status === 'open').length }); }
  if (cmd === 'prompt') { const h = loadHome(home); console.log(agentPrompt({ currentSummary: h.rooms.length ? JSON.stringify(summarize(h)).slice(0, 1500) : undefined })); return; }
  if (cmd === 'batch') {
    const fs = await import('node:fs'); const text = fs.readFileSync(rest[0] && rest[0] !== '-' ? rest[0] : 0, 'utf8');
    const { commands, questions } = parseCommands(text);
    let applied = 0; let failed; const messages: string[] = [];
    for (let i = 0; i < commands.length; i++) { const c = commands[i]; const r = runVerb(home, c.verb, c.args ?? {}); if (!r.ok) { failed = { index: i, verb: c.verb, message: r.message }; break; } applied++; messages.push(`${c.verb}: ${r.message}`); }
    out({ ok: !failed, applied, total: commands.length, ...(failed && { failed }), messages, questions }); if (failed) process.exit(1); return;
  }
  if (cmd === 'undo') return out({ ok: undo(home) });
  if (cmd === 'render') {
    const { renderView } = await import('./render');
    const file = await renderView(home, (rest[0] as 'plan' | '3d') ?? 'plan', rest[1] ?? `snapshots/${rest[0] ?? 'plan'}.png`);
    out({ ok: true, file }); process.exit(0);
  }
  if (cmd === 'schema') {
    const { z } = await import('zod'); const { Home } = await import('../core/schema'); const fs = await import('node:fs');
    const f = rest[0] ?? 'schema/home.schema.json'; fs.mkdirSync((await import('node:path')).dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(z.toJSONSchema(Home as never, { unrepresentable: 'any' }), null, 2)); return out({ ok: true, file: f });
  }
  if (cmd === 'export') {
    const { EXPORTERS } = await import('../export');
    if (!rest[0] || rest[0] === 'list') return out(EXPORTERS.map(e => ({ id: e.id, label: e.label, file: e.ext + (e.post ? ` (+ --${e.post})` : ''), for: e.uses, about: e.description })));
    const valued = ['--address', '--title', '--by', '--scale'], flags: Record<string, string | true> = {}, pos: string[] = [];
    for (let i = 1; i < rest.length; i++) { if (valued.includes(rest[i])) flags[rest[i]] = rest[++i]; else if (rest[i].startsWith('--')) flags[rest[i]] = true; else pos.push(rest[i]); }
    const post = flags['--pdf'] ? 'pdf' : flags['--png'] ? 'png' : undefined;
    const opts = { furniture: !!flags['--furniture'], address: flags['--address'] as string | undefined, title: flags['--title'] as string | undefined, preparedBy: flags['--by'] as string | undefined, dims: !flags['--no-dims'], scale: flags['--scale'] ? Number(flags['--scale']) : undefined };
    const { exportFiles } = await import('./exportFiles');
    const files = await exportFiles(home, rest[0], pos[0], opts, post);
    out({ ok: true, files, includes: { furniture: opts.furniture || ['mover-sheet', 'csv-inventory', 'home-json'].includes(rest[0]), address: !!opts.address, photos: false, notes: rest[0] === 'home-json' } }); process.exit(0);
  }
  if (!(VERBS as readonly string[]).includes(cmd)) { console.error(`unknown command "${cmd}"\n${HELP}`); process.exit(2); }
  let args = {};
  if (rest[0]) { try { args = JSON.parse(rest[0].startsWith('@') ? (await import('node:fs')).readFileSync(rest[0].slice(1), 'utf8') : rest[0]); } catch { console.error('args must be a JSON object'); process.exit(2); } }
  const r = runVerb(home, cmd, args);
  out({ ok: r.ok, message: r.message, ...(r.data !== undefined && { data: r.data }), ...(r.summary && { summary: r.summary }) });
  if (!r.ok) process.exit(1);
}
main();
void validateHome; void computeFit; void applyBatch;
