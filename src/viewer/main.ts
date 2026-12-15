// Standalone viewer: runs from a single HTML file, no server, no network. Uses the shared render module, not the app.
import { createView } from '../render/view';
import { parseHome, buildHome } from '../core';

declare global { interface Window { __HOME__: unknown; __META__: { title: string; address?: string } } }
const home = parseHome(window.__HOME__), hg = buildHome(home);
document.title = window.__META__.title;
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
q('#vtitle').textContent = window.__META__.title; q('#vaddr').textContent = window.__META__.address ?? '';
q('#three').style.display = 'block';
const view = createView({ host: q('#three'), hud: q('#hud'), get: () => ({ home, hg }) });
view.setMode('orbit');
const rooms = q<HTMLSelectElement>('#vrooms');
rooms.innerHTML = '<option value="">Jump into a room…</option>' + hg.rooms.map(r => `<option value="${r.room.id}">${r.room.name}</option>`).join('');
const set = (m: 'orbit' | 'walk') => { view.setMode(m); q('#vorbit').classList.toggle('on', m === 'orbit'); q('#vwalk').classList.toggle('on', m === 'walk'); };
q('#vorbit').onclick = () => set('orbit'); q('#vwalk').onclick = () => set('walk');
rooms.onchange = () => { if (!rooms.value) return; set('walk'); view.teleport(rooms.value); rooms.value = ''; };
