// Headless snapshot page: one canvas, no app chrome. Node loads this bundle with page.setContent and calls window.__render.
import { createStage, buildContent, orbitPose, topPose, eyePose } from '../render/scene';
import { parseHome, buildHome, computeFit } from '../core';
import type { SnapshotSpec } from '../render/spec';

declare global { interface Window { __render: (s: SnapshotSpec) => Promise<{ ok: true }> } }

window.__render = async (s: SnapshotSpec) => {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const home = parseHome(s.home), hg = buildHome(home);
  const st = createStage(canvas, { pixelRatio: 1 });
  st.setSize(s.width, s.height);
  const cam = s.camera;
  const status = s.fitColors ? Object.fromEntries(Object.entries(computeFit(home, hg, { quick: true }).placements).map(([k, r]) => [k, r.status])) : {};
  buildContent(st.content, home, hg, { cutaway: cam.kind === 'eye' ? 0 : 54, ceilings: cam.kind === 'eye', status });
  if (cam.kind === 'eye') {
    st.camera.fov = cam.fov ?? 60; st.camera.updateProjectionMatrix();
    eyePose(st.camera, { x: cam.x, y: cam.y }, (cam.yaw * Math.PI) / 180, ((cam.pitch ?? 0) * Math.PI) / 180, cam.eye ?? 62);
  } else {
    if (cam.kind === 'top') { st.camera.fov = 40; st.camera.updateProjectionMatrix(); }
    const p = cam.kind === 'top' ? topPose(hg, s.width / s.height, 40) : orbitPose(hg);
    st.camera.position.copy(p.position); st.camera.lookAt(p.target);
  }
  // two frames so the canvas holds a finished image when the screenshot is taken
  for (let i = 0; i < 2; i++) { st.render(); await new Promise(r => requestAnimationFrame(() => r(null))); }
  return { ok: true };
};
