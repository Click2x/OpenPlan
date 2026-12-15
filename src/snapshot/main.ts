// Headless snapshot page: one canvas, no app chrome. Node loads this bundle with page.setContent and calls window.__render.
import { createStage, buildContent, cameraFor, clipPlanes } from '../render/scene';
import { parseHome, buildHome, computeFit } from '../core';
import type { SnapshotSpec } from '../render/spec';

declare global { interface Window { __render: (s: SnapshotSpec) => Promise<{ ok: true }> } }

window.__render = async (s: SnapshotSpec) => {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const home = parseHome(s.home), hg = buildHome(home);
  const st = createStage(canvas, { pixelRatio: 1 });
  st.setSize(s.width, s.height);
  const c = s.camera;
  const status = s.fitColors ? Object.fromEntries(Object.entries(computeFit(home, hg, { quick: true }).placements).map(([k, r]) => [k, r.status])) : {};
  buildContent(st.content, home, hg, { cutaway: c.cutaway, ceilings: c.ceilings, status });
  const cam = cameraFor(c, s.width / s.height);
  st.renderer.clippingPlanes = clipPlanes(c.clip);
  // two frames so the canvas holds a finished image when the screenshot is taken
  for (let i = 0; i < 2; i++) { st.renderer.render(st.scene, cam); await new Promise(r => requestAnimationFrame(() => r(null))); }
  return { ok: true };
};
