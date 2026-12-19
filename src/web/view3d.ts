// The app's 3D tab: the shared interactive view (src/render) fed from app state.
import { createView } from '../render/view';
import { state } from './state';

const view = createView({
  host: document.getElementById('three')!,
  hud: document.getElementById('hud')!,
  active: () => state.view !== 'plan',
  get: () => ({ home: state.home, hg: state.hg, assets: Object.fromEntries(state.home.assets.filter(a => a.file).map(a => [a.id, `/api/asset/${a.id}`])), status: state.plain ? {} : Object.fromEntries(Object.entries(state.fit.placements).map(([k, r]) => [k, r.status])) }),
});
export const { update, setMode, resizeNow, teleport, setWalkPose } = view;
