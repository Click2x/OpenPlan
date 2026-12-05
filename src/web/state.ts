import { buildHome, validateHome, computeFit, applyVerb, type Home, type HomeG, type ValidationReport, type FitReport } from '../core';

export interface State {
  home: Home; hg: HomeG; val: ValidationReport; fit: FitReport;
  plain?: boolean; sel: string | null; arrange?: boolean; selRoom?: string | null; tool: 'select' | 'circle' | 'note'; view: 'plan' | '3d' | 'walk'; panelTab: string; online: boolean;
}
export const state = {} as State;
export function setHome(home: Home, quick = false) {
  state.home = home; state.hg = buildHome(home); state.val = validateHome(home, state.hg); state.fit = computeFit(home, state.hg, { quick });
}

// Local-first edit loop: apply the verb here for instant feedback, then persist through the local API.
let chain: Promise<unknown> = Promise.resolve();
const token = () => document.querySelector<HTMLMetaElement>('meta[name=hs-token]')?.content ?? '';
export function persist(verb: string, args: object) {
  if (!state.online) return;
  chain = chain.then(() => fetch('/api/verb', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hs-token': token() }, body: JSON.stringify({ verb, args }) })
    .then(r => r.ok ? null : r.json().then(j => toast(`Not saved: ${j.message}`)))
    .catch(() => toast('Could not reach the local server; edit is not saved.')));
}
export function act(verb: string, args: object, opts: { quick?: boolean; save?: boolean } = {}) {
  const r = applyVerb(state.home, verb, args as Record<string, unknown>);
  if (!r.ok) { toast(r.message); return r; }
  setHome(r.home, opts.quick);
  if (opts.save !== false) persist(verb, args);
  return r;
}
export async function undoLast() {
  if (!state.online) return;
  const r = await fetch('/api/undo', { method: 'POST', headers: { 'x-hs-token': token() } }).then(r => r.json());
  if (r.ok) { setHome(r.home); toast('Undid last change'); } else toast('Nothing to undo');
}
let tt: number | undefined;
export function toast(msg: string) {
  const el = document.getElementById('toast')!; el.textContent = msg; el.classList.add('on');
  clearTimeout(tt); tt = window.setTimeout(() => el.classList.remove('on'), 3200);
}
export const listeners: ((mode?: string) => void)[] = [];
export const refresh = (mode?: string) => listeners.forEach(f => f(mode));
