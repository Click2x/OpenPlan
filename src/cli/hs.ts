#!/usr/bin/env tsx
// hs: the agent-facing CLI. Everything the web app can do goes through the same verbs.
import { VERBS, READONLY, summarize, agentPrompt, parseCommands } from '../core';
import { resolveDir, loadHome, runVerb, undo } from './store';

const argv = process.argv.slice(2);
let dir: string | undefined;
const hi = argv.indexOf('--home'); if (hi >= 0) { dir = argv[hi + 1]; argv.splice(hi, 2); }
const [cmd, ...rest] = argv;
const home = resolveDir(dir);
const out = (x: unknown) => console.log(JSON.stringify(x, null, 2));
async function tool(name: string, args: unknown) {
  const { runTool } = await import('../node/tools'); const r = await runTool(home, name, args);
  out({ ok: r.ok, message: r.message, ...(r.data !== undefined && { data: r.data }), ...(r.files && { files: r.files }) }); process.exit(r.ok ? 0 : 1);
}

const HELP = `hs [--home DIR] <command>
  show                     summary: rooms, status, problems, top questions
  <verb> '<json args>'     ${VERBS.join(', ')}
  prompt                   print instructions to paste into ANY chat assistant; its reply is a command list
  batch <file|->           apply a command list ({"commands":[{verb,args}]}, or a pasted reply) in order
  undo                     restore the previous home.json
  render_view '<json>'     PNG of a view: {"preset":"orbit|top|eye|plan", x,y,yaw for eye, "views":[..] to batch}
  render <plan|3d|top> [out.png]  shorthand for render_view
  export list              every export format and what it is for
  schema [out]             JSON Schema for home.json (default schema/home.schema.json) + api.schema.json (verb and tool args)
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
  if (cmd === 'render') { // alias: hs render <plan|3d|top|orbit> [out.png]
    const preset = ({ '3d': 'orbit' } as Record<string, string>)[rest[0]] ?? rest[0] ?? 'plan';
    return tool('render_view', { preset, ...(rest[1] && { out: rest[1] }) });
  }
  if (cmd === 'schema') {
    const { z } = await import('zod'); const { Home } = await import('../core/schema'); const { VERB_INPUT_ARGS: VERB_ARGS } = await import('../core/verbArgs'); const { TOOLS } = await import('../node/tools');
    const fs = await import('node:fs'); const path = await import('node:path');
    const f = rest[0] ?? 'schema/home.schema.json'; fs.mkdirSync(path.dirname(f), { recursive: true });
    const js = (s: unknown) => z.toJSONSchema(s as never, { unrepresentable: 'any', io: 'input' });
    fs.writeFileSync(f, JSON.stringify(js(Home), null, 2));
    const api = path.join(path.dirname(f), 'api.schema.json');
    fs.writeFileSync(api, JSON.stringify({ verbs: Object.fromEntries(VERBS.map(v => [v, VERB_ARGS[v] ? js(VERB_ARGS[v]) : { type: 'object', additionalProperties: true }])), readonly: [...READONLY], tools: Object.fromEntries(TOOLS.map(t => [t.name, { description: t.description, readOnly: !!t.readOnly, args: js(t.args) }])) }, null, 2));
    return out({ ok: true, files: [f, api] });
  }
  if (cmd === 'export') { // hs export <id|list> [out] [--pdf|--png] [--furniture] [--address ..] [--title ..] [--by ..] [--no-dims] [--scale 48] [--layouts a,b] [--room r], or hs export '{json}'
    if (rest[0]?.startsWith('{')) return tool('export', JSON.parse(rest[0]));
    const valued = ['--address', '--title', '--by', '--scale', '--layouts', '--room'], flags: Record<string, string | true> = {}, pos: string[] = [];
    for (let i = 1; i < rest.length; i++) { if (valued.includes(rest[i])) flags[rest[i]] = rest[++i]; else if (rest[i].startsWith('--')) flags[rest[i]] = true; else pos.push(rest[i]); }
    return tool('export', { id: rest[0] ?? 'list', out: pos[0], post: flags['--pdf'] ? 'pdf' : flags['--png'] ? 'png' : undefined, furniture: !!flags['--furniture'], address: flags['--address'], title: flags['--title'], preparedBy: flags['--by'], dims: !flags['--no-dims'], scale: flags['--scale'] ? Number(flags['--scale']) : undefined,
      ...(typeof flags['--layouts'] === 'string' && { layouts: flags['--layouts'].split(',') }), ...(typeof flags['--room'] === 'string' && { room: flags['--room'] }) });
  }
  { const { getTool } = await import('../node/tools'); if (getTool(cmd)) return tool(cmd, rest[0] ? JSON.parse(rest[0]) : {}); }
  if (!(VERBS as readonly string[]).includes(cmd)) { console.error(`unknown command "${cmd}"\n${HELP}`); process.exit(2); }
  let args = {};
  if (rest[0]) { try { args = JSON.parse(rest[0].startsWith('@') ? (await import('node:fs')).readFileSync(rest[0].slice(1), 'utf8') : rest[0]); } catch { console.error('args must be a JSON object'); process.exit(2); } }
  const r = runVerb(home, cmd, args);
  out({ ok: r.ok, message: r.message, ...(r.data !== undefined && { data: r.data }), ...(r.summary && { summary: r.summary }) });
  if (!r.ok) process.exit(1);
}
main();
