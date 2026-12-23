// Headless snapshot page: one canvas, no app chrome. Node loads this bundle with page.setContent and calls window.__render.
import { createStage, buildContent, cameraFor, clipPlanes } from '../render/scene';
import { addLabels, addMeasure, CHIP_CSS, declutter } from '../render/labels';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { parseHome, buildHome, computeFit } from '../core';
import type { SnapshotSpec } from '../render/spec';

declare global { interface Window { __render: (s: SnapshotSpec) => Promise<{ ok: true }> } }

window.__render = async (s: SnapshotSpec) => {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const home = parseHome(s.home), hg = buildHome(home);
  const st = createStage(canvas, { pixelRatio: 1, ao: true });
  st.setSize(s.width, s.height);
  const c = s.camera;
  const status = s.fitColors ? Object.fromEntries(Object.entries(computeFit(home, hg, { quick: true }).placements).map(([k, r]) => [k, r.status])) : {};
  const { bounds, ready, cardTops } = buildContent(st.content, home, hg, { cutaway: c.cutaway, ceilings: c.ceilings, assets: s.assets });
  await Promise.race([ready, new Promise(r => setTimeout(r, 8000))]); // product photos decoded before the frame is taken
  // fit status shows as a floor outline and the chip colour, so the furniture keeps its own colours
  addLabels(st.content, home, hg, { only: c.visible, status, chips: !!s.labels, lift: cardTops });
  for (const m of s.measure ?? []) addMeasure(st.content, m, !!s.labels);
  st.frame(bounds, home.north);
  // an elevation is a measured drawing: no raking sun shadows across the wall
  if (c.preset?.startsWith('elevation')) st.sun.castShadow = false;
  const cam = cameraFor(c, s.width / s.height);
  st.renderer.clippingPlanes = clipPlanes(c.clip);
  // two frames so the canvas holds a finished image when the screenshot is taken
  let labels: CSS2DRenderer | undefined;
  if (s.labels) {
    const css = document.createElement('style'); css.textContent = CHIP_CSS; document.head.appendChild(css);
    labels = new CSS2DRenderer(); labels.setSize(s.width, s.height);
    Object.assign(labels.domElement.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
    document.getElementById('wrap')!.appendChild(labels.domElement);
  }
  for (let i = 0; i < 2; i++) { st.render(cam); labels?.render(st.scene, cam); await new Promise(r => requestAnimationFrame(() => r(null))); }
  // keep chips inside the frame (a piece at the edge of the view would otherwise lose half its label)
  if (labels) for (const el of Array.from(document.querySelectorAll<HTMLElement>('.op-chip'))) {
    const r = el.getBoundingClientRect(), dx = Math.max(4 - r.left, Math.min(0, s.width - 4 - r.right)), dy = Math.max(4 - r.top, Math.min(0, s.height - 4 - r.bottom));
    if (dx || dy) el.style.translate = `${dx}px ${dy}px`;
    if (r.bottom < 0 || r.top > s.height || r.right < 0 || r.left > s.width) el.style.display = 'none'; // behind the camera or far off
  }
  if (labels) declutter(labels.domElement);
  return { ok: true };
};
