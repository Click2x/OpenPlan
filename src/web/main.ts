import { state, setHome, act, undoLast, listeners, refresh, toast } from './state';
import * as plan from './plan';
import * as view3d from './view3d';
import { EXPORTERS, runExport, changedRooms } from '../export';
import { parseHome, buildSample, applyVerb, itemOf, itemBBox, centroid, VERBS, val, agentPrompt, parseCommands, applyBatch, summarize, validateHome, parseLength, type Home } from '../core';

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const panel = $('#panel');
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function load() {
  state.view = 'plan'; state.tool = 'select'; state.sel = null; state.panelTab = 'fit';
  try {
    const r = await fetch('/api/home'); if (!r.ok) throw 0;
    setHome(parseHome((await r.json()).home)); state.online = true;
    const es = new EventSource('/api/events');
    es.onmessage = async () => { // the agent (or CLI) changed the file: take it
      const j = await fetch('/api/home').then(r => r.json()); const next = parseHome(j.home);
      if (JSON.stringify(next) !== JSON.stringify(state.home)) { setHome(next); toast('Updated from disk'); draw(); }
    };
  } catch { // static / no server: read-only demo
    setHome(buildSample().home); state.online = false;
    toast('No local server: showing the built-in sample (edits are not saved).');
  }
  $('#homename').textContent = state.home.name;
  draw();
}

function draw() {
  $('#homename').textContent = state.home.name;
  if (state.view === 'plan') plan.render(); else view3d.update();
  renderPanel(); renderLayouts();
  const errs = state.val.issues.filter(i => i.severity === 'bad').length + state.fit.issues.filter(i => RED(i.code)).length;
  const warns = state.fit.issues.filter(i => i.severity === 'warn').length;
  $('#status').innerHTML = `<span class="chip ${errs ? 'bad' : 'ok'}">${errs} problem${errs === 1 ? '' : 's'}</span> <span class="chip ${warns ? 'warn' : 'ok'}">${warns} warning${warns === 1 ? '' : 's'}</span>`;
}
const RED = (c: string) => c === 'out-of-room' || c === 'overlap' || c === 'obstacle-hard' || c === 'above-ceiling';
// ---------- layouts: saved furniture arrangements ----------
const esc1 = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function renderLayouts() {
  const sel = $('#layouts') as HTMLSelectElement, h = state.home, cur = h.layouts.find(l => l.id === h.activeLayout);
  const dirty = !!cur && JSON.stringify(cur.placements) !== JSON.stringify(h.placements);
  sel.innerHTML = (cur ? '' : `<option value="" selected>Layout: unsaved</option>`)
    + h.layouts.map(l => `<option value="${esc1(l.id)}"${l.id === h.activeLayout ? ' selected' : ''}>Layout: ${esc1(l.name)}${l.id === h.activeLayout && dirty ? ' (changed)' : ''}</option>`).join('')
    + (cur && dirty ? `<option value="__update">Save changes to “${esc1(cur.name)}”</option>` : '')
    + `<option value="__new">Save as new layout…</option>`;
}
($('#layouts') as HTMLSelectElement).addEventListener('change', e => {
  const sel = e.target as HTMLSelectElement, v = sel.value;
  if (v === '__new') {
    const name = prompt('Name this layout (e.g. "Daybed + toy cabinet")'); if (!name) { renderLayouts(); return; }
    let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'layout'; while (state.home.layouts.some(l => l.id === id)) id += '_2';
    act('save_layout', { id, name }); toast(`Saved layout “${name}”`);
  } else if (v === '__update') act('save_layout', { id: state.home.activeLayout! });
  else if (v) { const r = act('use_layout', { id: v }); if (r.ok) toast(r.message); }
  draw();
});
listeners.push(mode => { if (mode === 'lite') { renderPanel(); return; } draw(); });

// ---------- header ----------
document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach(b => b.addEventListener('click', () => {
  state.view = b.dataset.view as State['view']; document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
  const three = state.view !== 'plan';
  $('#plan').style.display = three ? 'none' : 'block'; $('#three').style.display = three ? 'block' : 'none'; $('#hud').style.display = 'none';
  if (three) { view3d.setMode(state.view === 'walk' ? 'walk' : 'orbit'); view3d.resizeNow(); } else plan.render();
  $('#tools').style.visibility = three ? 'hidden' : 'visible';
  draw();
}));
type State = typeof state;
document.querySelectorAll<HTMLButtonElement>('#tools button').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool as State['tool'])));
function setTool(t: State['tool']) { state.tool = t; document.querySelectorAll('#tools button').forEach(x => x.classList.toggle('on', (x as HTMLElement).dataset.tool === t)); plan.render(); }
$('#export').addEventListener('click', () => {
  document.querySelector('.pop.exp')?.remove();
  const pop = document.createElement('div'); pop.className = 'pop exp';
  pop.style.cssText = 'position:fixed;right:12px;top:50px;flex-direction:column;width:420px;max-height:80vh;overflow:auto;gap:8px;padding:12px;z-index:20';
  pop.innerHTML = `<div class="row" style="justify-content:space-between"><b>Export</b><button id="x-no">Close</button></div>
    <small>Everything is made on this machine. Whiteboard notes and source photos are never included. Furniture is left out unless you tick the box.</small>
    <input id="x-title" value="${esc(state.home.name)}" placeholder="title" style="width:100%"/><input id="x-addr" placeholder="address (optional, not saved)" style="width:100%"/><input id="x-by" placeholder="prepared by (optional)" style="width:100%"/>
    <label><input type="checkbox" id="x-furn"/> include furniture where the format supports it</label>
    ${EXPORTERS.map(e => `<div class="card"><div class="row" style="justify-content:space-between;align-items:flex-start"><div style="flex:1"><b>${esc(e.label)}</b><div class="muted">${esc(e.description)}</div><small>For ${esc(e.uses.join(', '))}</small></div>
      <div class="row" style="flex-direction:column;align-items:stretch"><button data-x="${e.id}" data-m="file">${e.ext === 'html' ? 'Page' : e.ext.toUpperCase()}</button>${e.post ? `<button class="primary" data-x="${e.id}" data-m="${e.post}">${e.post.toUpperCase()}</button>` : ''}</div></div></div>`).join('')}`;
  document.body.appendChild(pop);
  const v = (id: string) => (document.getElementById(id) as HTMLInputElement);
  document.getElementById('x-no')!.onclick = () => pop.remove();
  pop.addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest('button[data-x]') as HTMLElement | null; if (!b) return;
    const opts = { title: v('x-title').value || undefined, address: v('x-addr').value || undefined, preparedBy: v('x-by').value || undefined, furniture: v('x-furn').checked };
    exportNow(b.dataset.x!, b.dataset.m as 'file' | 'pdf' | 'png', opts).catch((e: any) => toast(String(e.message ?? e)));
  });
});
function download(name: string, mime: string, data: string | Uint8Array) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: mime })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function exportNow(id: string, mode: 'file' | 'pdf' | 'png', opts: object) {
  if (id === 'viewer-html') { const r = await fetch('/viewer.iife.js'); if (!r.ok) throw new Error('viewer bundle not built: run npm run build:viewer'); opts = { ...opts, viewerBundle: await r.text() }; }
  const files = runExport(state.home, id, opts);
  if (mode === 'file') { files.forEach((f, i) => setTimeout(() => download(f.name, f.mime, f.data), i * 250)); toast(files.length > 1 ? `Downloading ${files.length} files (keep them together)` : `Saved ${files[0].name}`); return; }
  const f = files[0];
  if (mode === 'pdf') {
    const html = f.mime.includes('svg') ? `<!doctype html><title>${esc(f.name)}</title><style>@page{size:landscape;margin:.4in}body{margin:0}svg{width:100%;height:auto}</style>${f.data}` : String(f.data);
    const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups, or run: hs export ' + id + ' --pdf');
    w.document.open(); w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); toast('In the print dialog choose "Save as PDF"');
  } else {
    const svg = String(f.data), m = /viewBox="[^"]*? ([\d.]+) ([\d.]+)"/.exec(svg)!, W = 2400, H = Math.round(W * Number(m[2]) / Number(m[1]));
    const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d')!.drawImage(img, 0, 0, W, H); c.toBlob(b => b && b.arrayBuffer().then(ab => download(f.name.replace(/\.svg$/, '.png'), 'image/png', new Uint8Array(ab)))); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', `<svg width="${W}" height="${H}" `));
  }
}
$('#undo').addEventListener('click', async () => { await undoLast(); draw(); });
const SHORTCUTS: [string, string][] = [['A', 'Arrange rooms: drag a room; R / Shift+R turn it, F mirrors it, arrows nudge it'], ['V / C / N', 'Move, Circle, Note tools'], ['R / Shift+R', 'Rotate selected piece 90°'], ['F', 'Flip (mirror) selected piece'], ['D', 'Duplicate selected piece'],
  ['S', 'Find a spot: move selected piece to the best clear place in its room'], ['Arrows', 'Nudge 0.5 in (Shift: 6 in)'], ['Delete', 'Remove selected piece'], ['M', 'Switch feet / metres'], ['Ctrl+Z', 'Undo'], ['?', 'This list']];
function toggleHelp(force?: boolean) { const el = $('#help'); const on = force ?? el.hidden; el.hidden = !on; el.dataset.kind = on ? 'keys' : ''; if (on) el.innerHTML = `<div class="card"><h3>Keyboard shortcuts</h3><table>${SHORTCUTS.map(([k, d]) => `<tr><td><kbd>${k}</kbd></td><td>${d}</td></tr>`).join('')}</table><small>Click anywhere to close</small></div>`; }
// the shortcuts card closes on any click; dialogs (AI, walls, crop) only on a click outside them
$('#help').addEventListener('click', e => { if ($('#help').dataset.kind === 'keys' || e.target === $('#help')) toggleHelp(false); }); $('#keys').addEventListener('click', () => toggleHelp());
function setArrange(on: boolean) {
  state.arrange = on; if (!on) state.selRoom = null; $('#arrange').classList.toggle('on', on);
  toast(on ? 'Arrange rooms: drag a room to move it. R turns it, F mirrors it, arrows nudge it. Edges snap flush to neighbours.' : 'Back to furniture'); plan.render(); refresh('lite');
}
$('#arrange').addEventListener('click', () => setArrange(!state.arrange));
function toggleUnits() { act('patch', { path: 'display', value: state.home.display === 'metric' ? 'imperial' : 'metric' }); draw(); toast(`Showing ${state.home.display === 'metric' ? 'metres' : 'feet and inches'}`); }
$('#units').addEventListener('click', toggleUnits);
function duplicateSelected() {
  const pl = state.home.placements.find(p => p.id === state.sel); if (!pl) return toast('Select a piece first');
  const id = `${pl.id}_copy${state.home.placements.length + 1}`;
  const r = act('place_item', { id, item: pl.item, room: pl.room, x: pl.x + 12, y: pl.y + 12, rot: pl.rot, flip: pl.flip, variant: pl.variant });
  if (r.ok) { state.sel = id; draw(); }
}
function findSpot() {
  const pl = state.home.placements.find(p => p.id === state.sel); if (!pl) return toast('Select a piece first');
  const r = applyVerb(state.home, 'suggest_placement', { item: pl.item, room: pl.room, n: 1, ignore: pl.id });
  const best = (r.data as { x: number; y: number; rot: number; flip: boolean; status: string }[] | undefined)?.[0];
  if (!best) return toast('No clear spot found in this room');
  act('move_placement', { id: pl.id, x: best.x, y: best.y, rot: best.rot, flip: best.flip }); draw(); toast(best.status === 'ok' ? 'Moved to a clear spot' : 'Best available spot still has a warning: see Fit');
}
window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undoLast().then(draw); return; }
  if (e.key === '?') { toggleHelp(); return; }
  if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey) { toggleUnits(); return; }
  if (state.view === 'plan' && e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey) { setArrange(!state.arrange); return; }
  if (state.view === 'plan' && state.arrange) {
    const kk = e.key.toLowerCase(), st = e.shiftKey ? 6 : 0.5;
    if (kk === 'r') { plan.rotateRoom(e.shiftKey ? -90 : 90); return; }
    if (kk === 'f') { plan.flipRoomInPlace(); return; }
    if (kk === 'escape') { state.selRoom = null; plan.render(); return; }
    if (kk.startsWith('arrow')) { e.preventDefault(); plan.nudgeRoom(kk === 'arrowleft' ? -st : kk === 'arrowright' ? st : 0, kk === 'arrowup' ? st : kk === 'arrowdown' ? -st : 0); return; }
  }
  if (state.view !== 'plan') return;
  const k = e.key.toLowerCase(), step = e.shiftKey ? 6 : 0.5;
  if (k === 'r') plan.rotateSelected(e.shiftKey ? -90 : 90); else if (k === 'f') plan.flipSelected(); else if (k === 'd') duplicateSelected(); else if (k === 's') findSpot();
  else if (k === 'v') setTool('select'); else if (k === 'c') setTool('circle'); else if (k === 'n') setTool('note');
  else if (k === 'escape') { state.sel = null; setTool('select'); refresh(); }
  else if (k === 'delete' || k === 'backspace') { if (state.sel) { act('remove_placement', { id: state.sel }); state.sel = null; draw(); } }
  else if (k === 'arrowleft') { plan.nudgeSelected(-step, 0); e.preventDefault(); } else if (k === 'arrowright') { plan.nudgeSelected(step, 0); e.preventDefault(); }
  else if (k === 'arrowup') { plan.nudgeSelected(0, step); e.preventDefault(); } else if (k === 'arrowdown') { plan.nudgeSelected(0, -step); e.preventDefault(); }
});
window.addEventListener('resize', () => { if (state.view === 'plan') { plan.fitView(); plan.render(); } });

// ---------- side panel ----------
const TABS: [string, string][] = [['fit', 'Fit'], ['questions', 'Questions'], ['notes', 'Notes'], ['add', 'Add']];
function renderPanel() {
  const body = { fit: tabFit, questions: tabQuestions, notes: tabNotes, add: tabAdd }[state.panelTab as 'fit']!();
  const keep = panel.scrollTop;
  const focused = document.activeElement as HTMLInputElement | null;
  if (focused && panel.contains(focused) && focused.tagName === 'INPUT' && state.panelTab === 'add') return; // do not clobber typing in forms
  const n = { questions: state.val.questions.length, notes: state.home.annotations.filter(a => a.status === 'open').length } as Record<string, number>;
  panel.innerHTML = `<div class="ptabs">${TABS.map(([k, l]) => `<button data-ptab="${k}" class="${state.panelTab === k ? 'on' : ''}">${l}${n[k] ? ` <small>${n[k]}</small>` : ''}</button>`).join('')}</div><div class="pbody">${body}</div>`;
  panel.scrollTop = keep;
}
panel.addEventListener('click', e => {
  const el = (e.target as HTMLElement).closest('[data-ptab],[data-act]') as HTMLElement | null; if (!el) return;
  if (el.dataset.ptab) { state.panelTab = el.dataset.ptab; renderPanel(); return; }
  const a = el.dataset.act!, d = el.dataset;
  if (a === 'sel') { state.sel = d.id!; plan.render(); renderPanel(); }
  else if (a === 'rotate') plan.rotateSelected(); else if (a === 'flip') plan.flipSelected();
  else if (a === 'remove') { act('remove_placement', { id: state.sel }); state.sel = null; draw(); }
  else if (a === 'solve') { const r = act('solve_assembly', {}); if (r?.ok) toast(r.message); draw(); }
  else if (a === 'confirm') { act('confirm_assembly', {}); toast('Orientation confirmed'); draw(); }
  else if (a === 'flipRoom') { act('flip_room', { room: d.room }); act('solve_assembly', {}); toast(`Mirrored ${d.room} and re-aligned. Check the orientation question again.`); draw(); }
  else if (a === 'resolve') { act('resolve_annotation', { id: d.id }); draw(); }
  else if (a === 'confirmEdge') { act('set_edge', { room: d.room, edge: d.edge, length: Number(d.len), src: 'measured', conf: 1 }); draw(); }
  else if (a === 'crop') openCrop(d.item!, d.asset!);
  else if (a === 'place') placeFromForm();
  else if (a === 'addRoom') addRoomFromForm();
  else if (a === 'addItem') addItemFromForm();
  else if (a === 'runVerb') runVerbFromForm();
  else if (a === 'answer') answer(d.q!);
  else if (a === 'sample') { setHome(buildSample().home); act('solve_assembly', {}); draw(); }
});
panel.addEventListener('change', e => {
  const t = e.target as HTMLSelectElement;
  if (t.dataset.variant && state.sel) { act('move_placement', { id: state.sel, variant: t.value || undefined }); draw(); }
});

function tabFit(): string {
  const { home, fit, val: vr } = state;
  const sel = home.placements.find(p => p.id === state.sel);
  let h = '';
  if (home.links.length) {
    const solved = home.rooms.every(r => home.assembly.transforms[r.id]);
    h += `<div class="card"><h4>House assembly</h4><div class="row"><span class="chip ${home.assembly.confirmed ? 'ok' : 'warn'}">${home.assembly.confirmed ? 'confirmed' : solved ? 'solved, unconfirmed' : 'not solved'}</span><button data-act="solve">Re-solve from doors</button></div>
      <p class="muted" style="margin:6px 0 0">Rooms were sketched separately. The solver lines them up from shared doors and checks hinge, swing and compass evidence.</p>${home.assembly.confirmed ? '' : assemblyQuestion()}</div>`;
  }
  if (sel) {
    const it = itemOf(home, sel)!, bb = itemBBox(it, sel.variant), r = fit.placements[sel.id];
    h += `<div class="card"><h4>${esc(it.name)}</h4><div class="muted">${bb.w}×${bb.d}×${it.height} in${it.source ? ` · ${esc(it.source.src)}${it.source.conf !== undefined && it.source.conf < 0.8 ? ' (uncertain)' : ''}` : ''}</div>
      <div class="row" style="margin:6px 0"><button data-act="rotate">Rotate (R)</button><button data-act="flip">Flip (F)</button><button data-act="remove">Remove</button>
      ${it.variants ? `<select data-variant="1"><option value="">default footprint</option>${Object.keys(it.variants).map(k => `<option ${sel.variant === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>` : ''}</div>
      <div class="muted">at ${sel.x}, ${sel.y} · rot ${sel.rot}°${sel.flip ? ' · flipped' : ''} · arrows nudge 0.5 in (Shift 6 in)</div>
      ${r.issues.map(i => `<div class="issue ${i.severity}">${esc(i.message)}</div>`).join('') || '<div class="muted">No problems.</div>'}
      ${it.product?.images.length ? `<div class="photos">${it.product.images.map(im => `<figure><img src="/api/asset/${encodeURIComponent(im.asset)}" alt=""><figcaption>${esc(im.role)}${im.crop ? ' · cropped' : ''}${im.cutout ? ' · cut out' : ''}</figcaption><button data-act="crop" data-item="${esc(it.id)}" data-asset="${esc(im.asset)}">Crop</button></figure>`).join('')}</div>` : ''}</div>`;
  } else h += `<div class="card muted">Drag a piece to try it. <b style="color:#d6453d">Red</b> = overlap, heater hit or outside the room. <b style="color:#c98a0a">Amber</b> = blocks a door swing, covers an outlet, or may not fit through the door.</div>`;
  const all = [...vr.issues.map(i => ({ ...i })), ...fit.issues];
  const groups: [string, typeof all][] = [['Problems', all.filter(i => i.severity === 'bad')], ['Warnings', all.filter(i => i.severity === 'warn')], ['Notes', all.filter(i => i.severity === 'info')]];
  for (const [t, list] of groups) if (list.length) h += `<div class="card"><h4>${t} (${list.length})</h4>${list.map(i => `<div class="issue ${i.severity}" ${i.subjects.find(s => home.placements.some(p => p.id === s)) ? `data-act="sel" data-id="${i.subjects.find(s => home.placements.some(p => p.id === s))}"` : ''}>${esc(i.message)}</div>`).join('')}</div>`;
  if (!all.length) h += `<div class="card">Nothing to flag.</div>`;
  const moves = fit.passage.filter(p => !p.fits || (p.tightest && p.tightest.margin < 1));
  void moves;
  h += `<div class="card"><h4>Rooms</h4>${vr.rooms.map(r => `<div class="row" style="justify-content:space-between"><span>${esc(home.rooms.find(x => x.id === r.id)!.name)}</span><span><span class="chip ${r.status === 'verified' ? 'ok' : r.status === 'blocked' ? 'bad' : 'warn'}">${r.status}</span> <small>closure ${r.closureErr.toFixed(2)} in</small></span></div>`).join('')}</div>`;
  return h;
}
function assemblyQuestion(): string {
  const r = applyVerb(state.home, 'solve_assembly', { apply: false });
  const m = /CHECK: (.*)$/.exec(r.message);
  if (!m) return `<div class="row" style="margin-top:6px"><button class="primary" data-act="confirm">Looks right</button></div>`;
  const room = /"flip (\w+)"/.exec(m[1])?.[1];
  return `<div style="margin-top:8px;padding:8px;background:#fff6e0;border-radius:6px"><b>Check:</b> ${esc(m[1].replace(/ \(If not.*$/, ''))}<div class="row" style="margin-top:6px"><button class="primary" data-act="confirm">Yes, that's right</button>${room ? `<button data-act="flipRoom" data-room="${room}">No, flip ${esc(room)}</button>` : ''}</div></div>`;
}

function tabQuestions(): string {
  const qs = state.val.questions;
  if (!qs.length) return '<div class="card">No open questions. Everything the sketches could not tell us has been answered.</div>';
  return `<div class="card"><h4>What the sketches can't tell us</h4><p class="muted" style="margin:0 0 6px">Ranked by how much the answer changes fit results. Answer here, or just tell your agent.</p>${qs.map(q => `<div class="q"><div>${esc(q.ask)}</div><div class="why">${esc(q.why)}</div>${answerWidget(q.id)}</div>`).join('')}</div>`;
}
function answerWidget(id: string): string {
  const [k, a, b] = id.split(':');
  if (k === 'ceiling') return `<div class="row"><input type="number" id="ans-${id}" placeholder="in" /><button data-act="answer" data-q="${id}">Set</button></div>`;
  if (k === 'wall') return `<div class="row"><input type="number" step="0.25" id="ans-${id}" placeholder="in" /><button data-act="answer" data-q="${id}">Set</button></div>`;
  if (k === 'sill') return `<div class="row"><input type="number" id="ans-${id}" placeholder="in" /><button data-act="answer" data-q="${id}">Set</button></div>`;
  if (k === 'hinge') return `<div class="row"><select id="ans-${id}-h"><option value="start">hinge at start</option><option value="end">hinge at end</option></select><select id="ans-${id}-s"><option value="in">opens in</option><option value="out">opens out</option></select><button data-act="answer" data-q="${id}">Set</button></div>`;
  if (k === 'edge') { const e = state.hg.byId.get(a)!.edges.find(e => e.id === b)!; return `<div class="row"><button data-act="confirmEdge" data-room="${a}" data-edge="${b}" data-len="${+e.len.toFixed(2)}">Yes, ${+e.len.toFixed(1)} in</button></div>`; }
  if (k === 'north') return `<div class="row"><select id="ans-north"><option value="90">+y (up) is north</option><option value="0">+x (right) is north</option><option value="-90">-y (down) is north</option><option value="180">-x (left) is north</option></select><button data-act="answer" data-q="north">Set</button></div>`;
  if (k === 'entry') return `<div class="row"><select id="ans-entry">${state.hg.openings.filter(o => o.op.kind === 'door').map(o => `<option value="${o.room}|${o.op.id}">${esc(state.hg.byId.get(o.room)!.room.name)}: ${esc(o.op.label ?? o.op.id)}</option>`).join('')}</select><button data-act="answer" data-q="entry">Set</button></div>`;
  return '';
}
function answer(id: string) {
  const [k, a, b] = id.split(':'); const g = (s: string) => (document.getElementById(`ans-${s}`) as HTMLInputElement | null)?.value;
  const num = () => Number(g(id)); const src = { src: 'user' };
  if (k === 'ceiling' || k === 'wall') { if (!(num() > 0)) return toast('Enter a number'); act('patch', { path: `rooms.${a}.${k === 'wall' ? 'wallThickness' : 'ceiling'}`, value: { v: num(), ...src } }); }
  else if (k === 'sill') { if (isNaN(num())) return toast('Enter a number'); for (const r of state.home.rooms) if (r.id === a) act('update_opening', { room: a, id: b, sill: { v: num(), ...src } }); }
  else if (k === 'hinge') act('update_opening', { room: a, id: b, hinge: g(`${id}-h`), swing: g(`${id}-s`) });
  else if (k === 'north') act('patch', { path: 'north', value: Number(g('north')) });
  else if (k === 'entry') { const [r, o] = g('entry')!.split('|'); act('set_entry', { room: r, opening: o }); }
  draw();
}

function tabNotes(): string {
  const ns = state.home.annotations;
  return `<div class="card"><h4>Whiteboard</h4><p class="muted" style="margin:0">Use <b>Circle</b> or <b>Note</b> on the plan. Your agent reads these with <code>hs list_annotations</code> and marks them done with a reply.</p></div>` +
    (ns.map(n => `<div class="card"><div class="row" style="justify-content:space-between"><span class="chip ${n.status === 'open' ? 'warn' : 'ok'}">${n.status}</span><small>${n.kind}${n.targets.length ? ' on ' + esc(n.targets.join(', ')) : ''}</small></div>
      <div style="margin:4px 0">${esc(n.text)}</div>${n.reply ? `<div class="muted">Claude: ${esc(n.reply)}</div>` : ''}
      ${n.status === 'open' ? `<button data-act="resolve" data-id="${n.id}">Mark done</button>` : ''}</div>`).join('') || '<div class="card muted">No notes yet.</div>');
}

function tabAdd(): string {
  const rooms = state.home.rooms.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('');
  const items = state.home.items.map(i => `<option value="${i.id}">${esc(i.name)} (${itemBBox(i).w}×${itemBBox(i).d})</option>`).join('');
  return `<div class="card"><h4>Place furniture</h4><div class="row"><select id="f-item">${items}</select><select id="f-room">${rooms}</select><button class="primary" data-act="place">Place</button></div></div>
  <div class="card"><h4>New furniture</h4><div class="row"><input id="n-name" placeholder="name" style="width:110px"/><input id="n-w" type="number" placeholder="W"/><input id="n-d" type="number" placeholder="D"/><input id="n-h" type="number" placeholder="H"/><button data-act="addItem">Add</button></div><small>Inches. For L-shapes, add the item via the CLI with several parts.</small></div>
  <div class="card"><h4>New room from measurements</h4>
    <div class="row"><input id="r-name" placeholder="name" style="width:110px"/><select id="r-shape"><option value="rect">Rectangle</option><option value="l">L-shape</option></select></div>
    <div class="row" style="margin-top:6px"><input id="r-w" type="number" placeholder="width"/><input id="r-d" type="number" placeholder="depth"/><input id="r-nw" type="number" placeholder="notch W"/><input id="r-nd" type="number" placeholder="notch D"/></div>
    <div class="row" style="margin-top:6px"><button data-act="addRoom">Add room</button></div><small>Walls are then edited one at a time. Sketches and photos go to your agent, which calls the same verbs.</small></div>
  <div class="card"><h4>Run a verb</h4><div class="row"><select id="v-name">${VERBS.map(v => `<option>${v}</option>`).join('')}</select></div><textarea id="v-args" placeholder='{"room":"hall","edge":"e1","length":50}'></textarea><div class="row"><button data-act="runVerb">Run</button></div></div>
  ${state.online ? '' : '<div class="card"><button data-act="sample">Reset to sample</button></div>'}`;
}
const gv = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
function placeFromForm() {
  const item = gv('f-item'), room = gv('f-room'), rg = state.hg.byId.get(room); if (!item || !rg) return toast('Pick an item and a room');
  const it = state.home.items.find(i => i.id === item)!, bb = itemBBox(it), c = centroid(rg.poly);
  const id = `p_${item}_${state.home.placements.length + 1}`;
  act('place_item', { id, item, room, x: Math.round((c.x - bb.w / 2) * 2) / 2, y: Math.round((c.y - bb.d / 2) * 2) / 2 }); state.sel = id; draw();
}
function addRoomFromForm() {
  const name = gv('r-name') || 'Room', id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'room', w = +gv('r-w'), d = +gv('r-d');
  if (!(w > 0 && d > 0)) return toast('Enter width and depth');
  const args: Record<string, unknown> = { id: state.home.rooms.some(r => r.id === id) ? `${id}_${state.home.rooms.length + 1}` : id, name, edges: undefined };
  if (gv('r-shape') === 'l') { const nw = +gv('r-nw'), nd = +gv('r-nd'); if (!(nw > 0 && nd > 0 && nw < w && nd < d)) return toast('Notch must be smaller than the room'); args.lshape = { w, d, notchW: nw, notchD: nd }; } else args.rect = { w, d };
  delete args.edges; act('add_room', args); toast('Added. It sits to the side until you link its doors and solve the assembly.'); plan.fitView(); draw();
}
function addItemFromForm() {
  const name = gv('n-name'), w = +gv('n-w'), d = +gv('n-d'), h = +gv('n-h'); if (!name || !(w > 0 && d > 0 && h > 0)) return toast('Name, W, D and H are required');
  act('add_item', { item: { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name, parts: [{ x: 0, y: 0, w, d }], height: h, source: { src: 'user' } } }); draw();
}
function runVerbFromForm() {
  let args = {}; try { args = JSON.parse(gv('v-args') || '{}'); } catch { return toast('Args must be JSON'); }
  const r = act(gv('v-name'), args); if (r?.ok) toast(r.message); draw();
}

export type { Home };
void val;
load();

// Crop a product photo: drag the box (or its corners) over the product. Saves with set_product_image, so the
// sheet, the plan footprint and the 3D card show the product instead of the whole screenshot.
function openCrop(itemId: string, assetId: string) {
  const it = state.home.items.find(i => i.id === itemId), im = it?.product?.images.find(i => i.asset === assetId);
  if (!it || !im) return;
  const h = $('#help'); h.hidden = false; h.dataset.kind = 'dialog';
  let c = { ...(im.crop ?? { x: 0, y: 0, w: 1, h: 1 }) };
  h.innerHTML = `<div class="card cropper" style="max-width:760px"><h3>Crop: ${esc(it.name)} <small class="muted">(${esc(im.role)})</small></h3>
    <div class="crop-stage"><img id="crop-img" src="/api/asset/${encodeURIComponent(assetId)}" alt="" draggable="false"><div id="crop-box"><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div>
    <p class="muted">Drag the box over the product, or drag a corner. ${im.cutout ? 'Saving drops the cut-out made from the old crop: ask your AI to run cutout_image again.' : ''}</p>
    <p><button id="crop-save">Save crop</button> <button id="crop-reset">Whole image</button> <button id="crop-close">Cancel</button></p></div>`;
  const box = $('#crop-box') as HTMLElement, img = $('#crop-img') as HTMLImageElement;
  const show = () => Object.assign(box.style, { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });
  show();
  box.onpointerdown = (e: PointerEvent) => {
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    const r = img.getBoundingClientRect(), h0 = (e.target as HTMLElement).dataset.h, start = { ...c }, x0 = e.clientX, y0 = e.clientY, MIN = 0.03;
    box.onpointermove = (m: PointerEvent) => {
      const dx = (m.clientX - x0) / r.width, dy = (m.clientY - y0) / r.height, cl = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
      if (!h0) c = { ...start, x: cl(start.x + dx, 0, 1 - start.w), y: cl(start.y + dy, 0, 1 - start.h) };
      else {
        let { x, y, w, h: hh } = start;
        if (h0.includes('w')) { const nx = cl(x + dx, 0, x + w - MIN); w += x - nx; x = nx; } else w = cl(w + dx, MIN, 1 - x);
        if (h0.includes('n')) { const ny = cl(y + dy, 0, y + hh - MIN); hh += y - ny; y = ny; } else hh = cl(hh + dy, MIN, 1 - y);
        c = { x, y, w, h: hh };
      }
      show();
    };
    box.onpointerup = () => { box.onpointermove = null; };
  };
  $('#crop-reset').onclick = () => { c = { x: 0, y: 0, w: 1, h: 1 }; show(); };
  $('#crop-close').onclick = () => { h.hidden = true; };
  $('#crop-save').onclick = () => {
    const r4 = (v: number) => Math.round(v * 1e4) / 1e4, whole = c.x < 0.002 && c.y < 0.002 && c.w > 0.996 && c.h > 0.996;
    const res = act('set_product_image', { item: itemId, asset: assetId, role: im.role, ...(!whole && { crop: { x: r4(c.x), y: r4(c.y), w: r4(c.w), h: r4(c.h) } }) });
    if (res?.ok) { toast(whole ? 'Crop removed' : 'Crop saved'); h.hidden = true; draw(); } else toast(res?.message ?? 'Could not save the crop');
  };
}

// "Add with AI": for people without a local agent. Copy the instructions into any chat assistant, paste its reply back.
function openAi() {
  const h = $('#help'); h.hidden = false; h.dataset.kind = 'dialog';
  h.innerHTML = `<div class="card" style="max-width:640px"><h3>Add things with your AI</h3>
  <ol><li>Copy the instructions, paste them into any assistant (Claude, ChatGPT, Gemini, a local model) along with your sketches, photos and measurements.</li>
  <li>Paste its whole reply here and press Apply.</li></ol>
  <p><button id="ai-copy">Copy instructions</button></p>
  <textarea id="ai-in" rows="8" style="width:100%" placeholder="Paste the assistant's reply here"></textarea>
  <p id="ai-out" style="white-space:pre-wrap"></p>
  <p><button id="ai-apply">Apply</button> <button id="ai-close">Close</button></p>
  <h4 style="margin:14px 0 4px">Saved layouts</h4>
  <p class="muted" style="margin:0 0 6px">${state.home.layouts.length ? `${state.home.layouts.length} saved: compare them, or make one page with plans, renders and verdicts.` : 'Save an arrangement from the Layout menu first; then compare them here.'}</p>
  <p><button id="ai-compare" ${state.home.layouts.length ? '' : 'disabled'}>Compare layouts</button> <button id="ai-sheet" ${state.home.layouts.length ? '' : 'disabled'}>Make sheet</button></p>
  <div id="ai-cmp"></div></div>`;
  $('#ai-close').onclick = () => { h.hidden = true; };
  $('#ai-copy').onclick = async () => { const t = agentPrompt({ currentSummary: state.home.rooms.length ? JSON.stringify(summarize(state.home)).slice(0, 1500) : undefined }); try { await navigator.clipboard.writeText(t); toast('Instructions copied'); } catch { ($('#ai-in') as HTMLTextAreaElement).value = t; toast('Copy the text from the box'); } };
  $('#ai-apply').onclick = () => {
    const out = $('#ai-out');
    try {
      const { commands, questions } = parseCommands(($('#ai-in') as HTMLTextAreaElement).value);
      const r = applyBatch(state.home, commands);
      for (let i = 0; i < r.applied; i++) act(commands[i].verb, commands[i].args ?? {});
      out.textContent = `Applied ${r.applied} of ${commands.length}.` + (r.failed ? `\nStopped at #${r.failed.index + 1} (${r.failed.verb}): ${r.failed.message}\nTell the assistant this message and paste its corrected reply.` : '') + (questions.length ? `\n\nQuestions for you:\n- ` + questions.join('\n- ') : '');
      draw();
    } catch (e) { out.textContent = String((e as Error).message ?? e); }
  };
}
$('#ai').onclick = openAi;
// "Compare layouts": the same numbers compare_layouts gives an agent, as a table, without leaving the app
function compareTable(): string {
  const room = changedRooms(state.home, state.home.layouts.map(l => l.id))[0], rn = state.home.rooms.find(x => x.id === room)?.name;
  const r = applyVerb(state.home, 'compare_layouts', room ? { room } : {});
  if (!r.ok) return `<p class="issue bad">${esc(r.message)}</p>`;
  const rows = r.data as { id: string; name: string; tightest?: { inches: number; what: string }; problems: number; warnings: number; floorUsedPct: number; unverified: string[] }[];
  return `${rn ? `<p class="muted" style="margin:6px 0 0">${esc(rn)}: the room that changes between layouts</p>` : ''}<table class="cmp"><tr><th>Layout</th><th>Verdict</th><th>Tightest</th><th>Floor used</th><th>Not verified</th></tr>${rows.map(x => `<tr${x.id === state.home.activeLayout ? ' class="on"' : ''}><td>${esc(x.name)}</td>
    <td><span class="chip ${x.problems ? 'bad' : x.warnings ? 'warn' : 'ok'}">${x.problems ? `${x.problems} problem${x.problems > 1 ? 's' : ''}` : x.warnings ? `fits, ${x.warnings} warning${x.warnings > 1 ? 's' : ''}` : 'fits'}</span></td>
    <td>${x.tightest ? `<b>${x.tightest.inches} in</b> <small class="muted">${esc(x.tightest.what)}</small>` : ''}</td><td>${x.floorUsedPct ?? '–'}${x.floorUsedPct === undefined ? '' : '%'}</td><td>${x.unverified.length}</td></tr>`).join('')}</table>`;
}
document.addEventListener('click', async e => {
  const id = (e.target as HTMLElement).id;
  if (id === 'ai-compare') { $('#ai-cmp').innerHTML = compareTable(); return; }
  if (id !== 'ai-sheet') return;
  const out = $('#ai-cmp'), btn = e.target as HTMLButtonElement; btn.disabled = true;
  out.innerHTML = '<p class="muted">Making the sheet (renders take a few seconds per layout)…</p>';
  try {
    // the local server renders each layout and writes the PDF; without it (a static copy of the app) print the page here
    const r = await fetch('/api/tool', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hs-token': document.querySelector<HTMLMetaElement>('meta[name=hs-token]')?.content ?? '' },
      body: JSON.stringify({ tool: 'export', args: { id: 'comparison-sheet', post: 'pdf' } }) }).then(x => x.json()).catch(() => null);
    const pdf = r?.ok && (r.files as string[]).find(f => f.endsWith('.pdf'));
    if (pdf) { const name = pdf.split(/[\\/]/).pop()!; out.innerHTML = `<p>Saved <b>${esc(name)}</b> in exports/. <a href="/api/export/${encodeURIComponent(name)}" target="_blank">Open it</a>${r.data?.note ? ` <small class="muted">(${esc(r.data.note)})</small>` : ''}</p>`; window.open(`/api/export/${encodeURIComponent(name)}`, '_blank'); }
    else { await exportNow('comparison-sheet', 'pdf', {}); out.innerHTML = `<p class="muted">${r?.message ? esc(r.message) + '. ' : ''}Opened the sheet to print (no renders without the local server).</p>`; }
  } finally { btn.disabled = false; }
});

// "Wall dimensions": one form with every wall of every room. Type what the tape says, watch each room close or not.
function openWalls() {
  const h = $('#help'); h.hidden = false; h.dataset.kind = 'dialog';
  const rooms = state.home.rooms;
  const sec = rooms.map(r => {
    const rg = state.hg.byId.get(r.id)!, pts = rg.poly, xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = Math.max(x1 - x0, y1 - y0) * 0.14;
    const X = (p: { x: number }) => (p.x - x0).toFixed(1), Y = (p: { y: number }) => (y1 - p.y).toFixed(1);
    const labels = r.edges.map((e, i) => { const a = pts[i], b = pts[(i + 1) % pts.length]; return `<text x="${((+X(a) + +X(b)) / 2).toFixed(1)}" y="${((+Y(a) + +Y(b)) / 2).toFixed(1)}" font-size="${(pad * 0.9).toFixed(1)}" fill="#a2481f" text-anchor="middle" dominant-baseline="middle" style="paint-order:stroke;stroke:#fbf9f3;stroke-width:3px">${esc(e.id)}</text>`; }).join('');
    const svg = `<svg viewBox="${-pad} ${-pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}" width="150" height="130"><polygon points="${pts.map(p => X(p) + ',' + Y(p)).join(' ')}" fill="#f1ede1" stroke="#5a5548" stroke-width="${(pad * 0.12).toFixed(1)}"/>${labels}</svg>`;
    const rows = r.edges.map(e => {
      const on = r.openings.filter(o => o.edge === e.id).map(o => `${o.label || o.kind} ${o.id}`).join(', ');
      return `<tr><td><b>${esc(e.id)}</b></td><td><input data-r="${esc(r.id)}" data-e="${esc(e.id)}" data-k="len" placeholder="${esc(val(e.length))}" size="9" title="inches, or 9'11&quot;, or 15 3/4"></td><td><input data-r="${esc(r.id)}" data-e="${esc(e.id)}" data-k="turn" placeholder="${e.turn}" size="4" title="angle at the end of this wall: 90 = left turn, -90 = right"></td><td class="muted">${esc(on)}</td></tr>`;
    }).join('');
    return `<section style="display:flex;gap:14px;margin:0 0 14px;align-items:flex-start"><div>${svg}</div><div style="flex:1"><h4 style="margin:0 0 4px">${esc(r.name)} <span class="muted" id="wc-${esc(r.id)}"></span></h4><table><tr><td></td><td class="muted">length</td><td class="muted">turn°</td><td></td></tr>${rows}</table></div></section>`;
  }).join('');
  h.innerHTML = `<div class="card" style="max-width:720px;max-height:88vh;overflow:auto"><h3>Wall dimensions</h3>
  <p class="muted">Leave a box empty to keep the number shown in grey. Walk each room counter-clockwise: e1 is the first wall, then e2... The orange labels show which wall is which. Turn is 90 for a left turn, -90 for a right turn.</p>
  ${sec}<p style="position:sticky;bottom:0;background:#fbf9f3;padding:6px 0"><button id="wl-save">Save measurements</button> <button id="wl-close">Cancel</button> <span id="wl-msg" class="muted"></span></p></div>`;
  const inputs = () => [...h.querySelectorAll<HTMLInputElement>('input[data-k]')];
  const edits = () => inputs().filter(i => i.value.trim()).map(i => ({ room: i.dataset.r!, edge: i.dataset.e!, k: i.dataset.k!, v: i.value.trim() }));
  const preview = () => {
    let home = state.home; const bad: string[] = [];
    const byEdge = new Map<string, { length?: number; turn?: number }>();
    for (const e of edits()) { const key = e.room + '/' + e.edge, o = byEdge.get(key) ?? {}; try { if (e.k === 'len') o.length = parseLength(e.v); else { const t = Number(e.v); if (isNaN(t)) throw new Error('turn'); o.turn = t; } byEdge.set(key, o); } catch { bad.push(`${e.room} ${e.edge}`); } }
    for (const [key, o] of byEdge) { const [room, edge] = key.split('/'); const r = applyVerb(home, 'set_edge', { room, edge, length: o.length ?? val(home.rooms.find(x => x.id === room)!.edges.find(x => x.id === edge)!.length), ...(o.turn !== undefined && { turn: o.turn }), src: 'measured' }); if (r.ok) home = r.home; }
    const rep = validateHome(home);
    for (const rs of rep.rooms) { const el = h.querySelector('#wc-' + CSS.escape(rs.id)); if (el) { el.textContent = rs.closureErr < 0.6 ? 'closes' : `gap of ${rs.closureErr.toFixed(1)} in: a wall length or angle is off`; (el as HTMLElement).style.color = rs.closureErr < 0.6 ? '#2d7a4f' : '#b3401f'; } }
    $('#wl-msg').textContent = bad.length ? `Cannot read: ${bad.join(', ')}` : edits().length ? `${byEdge.size} wall(s) changed` : '';
  };
  inputs().forEach(i => i.addEventListener('input', preview)); preview();
  $('#wl-close').onclick = () => { h.hidden = true; };
  $('#wl-save').onclick = () => {
    let n = 0; const seen = new Map<string, { length?: number; turn?: number }>();
    for (const e of edits()) { const key = e.room + '/' + e.edge, o = seen.get(key) ?? {}; try { if (e.k === 'len') o.length = parseLength(e.v); else o.turn = Number(e.v); seen.set(key, o); } catch { return toast(`Cannot read "${e.v}" for ${e.room} ${e.edge}`); } }
    for (const [key, o] of seen) { const [room, edge] = key.split('/'); const cur = state.home.rooms.find(x => x.id === room)!.edges.find(x => x.id === edge)!; act('set_edge', { room, edge, length: o.length ?? val(cur.length), ...(o.turn !== undefined && { turn: o.turn }), src: 'measured' }); n++; }
    h.hidden = true; draw(); toast(n ? `Saved ${n} wall(s). Rooms keep their positions: re-check the Fit tab.` : 'Nothing changed');
  };
}
$('#walls').onclick = openWalls;

(window as any).__openplan = { setWalkPose: view3d.setWalkPose };

// Drop product photos or listing screenshots anywhere on the page: they are stored in the home's assets/ folder
// and your AI can attach them to a product (list_assets shows them).
{
  const veil = document.createElement('div'); veil.id = 'dropveil'; veil.textContent = 'Drop product photos or listing screenshots';
  document.body.appendChild(veil);
  let depth = 0;
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; depth++; veil.classList.add('on'); });
  window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; veil.classList.remove('on'); } });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async e => {
    if (!hasFiles(e)) return; e.preventDefault(); depth = 0; veil.classList.remove('on');
    if (!state.online) return toast('No local server: images cannot be saved.');
    const token = document.querySelector<HTMLMetaElement>('meta[name=hs-token]')?.content ?? '';
    const ids: string[] = [];
    for (const f of [...(e.dataTransfer?.files ?? [])]) {
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { toast(`${f.name}: only PNG, JPEG or WebP`); continue; }
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'x-hs-token': token, 'x-filename': encodeURIComponent(f.name), 'content-type': 'application/octet-stream' }, body: f }).then(r => r.json()).catch(() => ({ ok: false, message: 'upload failed' }));
      if (r.ok) ids.push(`${r.id}${r.existed ? ' (already had it)' : ''}`); else toast(`${f.name}: ${r.message}`);
    }
    if (ids.length) toast(`Saved ${ids.join(', ')}. Ask your AI to use ${ids.length > 1 ? 'them' : 'it'} for a product.`);
  });
}
