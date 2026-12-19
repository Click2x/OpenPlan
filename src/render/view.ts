// Interactive 3D view: orbit + walkthrough with collision. Used by the web app and the standalone viewer.
// Takes its data through `get()`, never from app state, so any host page can drive it.
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { polyToWorld, toWorld, vecToWorld, bbox, v, dot, sub, len, add, mul, type V, type Home, type HomeG } from '../core';
import { createStage, buildContent, collisionSegs, orbitPose, eyePose, type Stage } from './scene';
import { addLabels, CHIP_CSS, declutter } from './labels';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';

export interface ViewData { home: Home; hg: HomeG; status?: Record<string, 'ok' | 'warn' | 'bad'> ; /** asset id -> image URL for product photos */ assets?: Record<string, string> }
export interface ViewHost { host: HTMLElement; hud?: HTMLElement; get: () => ViewData; active?: () => boolean }
export type View = ReturnType<typeof createView>;

const RADIUS = 9;

export function createView(h: ViewHost) {
  let st: Stage, orbit: OrbitControls, started = false;
  let mode: 'orbit' | 'walk' = 'orbit';
  let labels!: CSS2DRenderer, chipsOn = true;
  const walk = { pos: v(0, 0), yaw: 0, pitch: 0, keys: new Set<string>() };
  let segs: [V, V][] = []; let blockers: V[][] = [];
  const active = () => h.active?.() ?? true;

  function init() {
    st = createStage();
    h.host.appendChild(st.renderer.domElement);
    // name and size chips over the furniture: same code as the headless snapshots
    if (!document.getElementById('op-chip-css')) { const css = document.createElement('style'); css.id = 'op-chip-css'; css.textContent = CHIP_CSS; document.head.appendChild(css); }
    if (getComputedStyle(h.host).position === 'static') h.host.style.position = 'relative';
    labels = new CSS2DRenderer(); Object.assign(labels.domElement.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' }); h.host.appendChild(labels.domElement);
    orbit = new OrbitControls(st.camera, st.renderer.domElement); orbit.enableDamping = true;
    new ResizeObserver(resize).observe(h.host);
    const el = st.renderer.domElement; let dragLook: { x: number; y: number } | null = null;
    const look = (dx: number, dy: number) => { // ignore the browser's occasional huge pointer-lock jumps
      if (Math.abs(dx) > 150 || Math.abs(dy) > 150) return;
      walk.yaw -= dx * 0.0025; walk.pitch = Math.max(-0.9, Math.min(0.9, walk.pitch - dy * 0.0025));
    };
    el.addEventListener('click', () => { if (mode === 'walk' && !dragLook) el.requestPointerLock?.(); });
    el.addEventListener('pointerdown', e => { if (mode === 'walk' && document.pointerLockElement !== el) dragLook = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointerup', () => { dragLook = null; });
    document.addEventListener('mousemove', e => {
      if (mode !== 'walk') return;
      if (document.pointerLockElement === el) return look(e.movementX, e.movementY);
      if (dragLook) { look(e.clientX - dragLook.x, e.clientY - dragLook.y); dragLook = { x: e.clientX, y: e.clientY }; }
    });
    window.addEventListener('keydown', e => { if (mode === 'walk' && !(e.target instanceof HTMLInputElement)) { const k = e.key.toLowerCase(); if (k === 'q' || k === 'home') walk.pitch = 0; walk.keys.add(k); } });
    window.addEventListener('keyup', e => walk.keys.delete(e.key.toLowerCase()));
    let last = performance.now(), lastDeclutter = 0;
    const tick = (t: number) => {
      requestAnimationFrame(tick);
      if (!active()) { last = t; return; }
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      if (mode === 'walk') stepWalk(dt); else orbit.update();
      st.render(); labels.render(st.scene, st.camera);
      if (t - lastDeclutter > 250) { lastDeclutter = t; declutter(labels.domElement); }
    };
    requestAnimationFrame(tick);
    started = true;
  }
  function resize() { if (!started) return; const w = h.host.clientWidth, hh = h.host.clientHeight; if (!w) return; st.setSize(w, hh); labels.setSize(w, hh); }

  function update() {
    if (!started) init();
    const { home, hg, status, assets } = h.get();
    for (const el of Array.from(labels.domElement.children)) el.remove(); // CSS2DRenderer leaves removed chips in the DOM
    let bounds, cardTops; ({ blockers, bounds, cardTops } = buildContent(st.content, home, hg, { cutaway: mode === 'walk' ? 0 : 54, ceilings: mode === 'walk', assets }));
    // fit status as chip colour and floor outline; furniture keeps its own colours
    addLabels(st.content, home, hg, { status, chips: chipsOn, lift: cardTops });
    st.frame(bounds, home.north);
    segs = collisionSegs(hg);
    resize();
  }

  function stepWalk(dt: number) {
    const k = walk.keys, sp = (k.has('shift') ? 120 : 60) * dt;
    const f = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const s = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0);
    if (k.has('arrowleft')) walk.yaw += dt * 1.8; if (k.has('arrowright')) walk.yaw -= dt * 1.8;
    const fwd = v(-Math.sin(walk.yaw), Math.cos(walk.yaw)); // yaw 0 faces +y (north on the plan)
    const right = v(fwd.y, -fwd.x);
    let p = add(walk.pos, add(mul(fwd, f * sp), mul(right, s * sp)));
    for (let it = 0; it < 3; it++) { // push out of walls and furniture
      for (const [a, b] of segs) p = pushFromSeg(p, a, b);
      for (const poly of blockers) p = pushFromPoly(p, poly);
    }
    walk.pos = p;
    eyePose(st.camera, p, walk.yaw, walk.pitch);
  }

  function setMode(m: 'orbit' | 'walk') {
    if (!started) init();
    mode = m;
    const { home, hg } = h.get();
    if (m === 'walk') {
      orbit.enabled = false;
      const e = home.entry && hg.openings.find(o => o.room === home.entry!.room && o.op.id === home.entry!.opening);
      const rg = hg.rooms[0];
      walk.pos = e ? add(toWorld(hg, e.room, e.center), mul(vecToWorld(hg, e.room, e.edge.nIn), 52)) : toWorld(hg, rg.room.id, v(rg.poly[0].x + 30, rg.poly[0].y + 30));
      const face = e ? vecToWorld(hg, e.room, e.edge.nIn) : v(0, 1);
      walk.yaw = Math.atan2(-face.x, face.y); walk.pitch = 0;
      if (h.hud) {
        h.hud.style.display = 'block';
        h.hud.innerHTML = `<b>Walkthrough</b> — drag (or click) the view to look around · WASD move · Shift run · Q levels your gaze · Esc releases the mouse.<br><span class="muted">Doors are open where the arc is drawn on the plan. Windows and furniture block you.</span>`;
      }
    } else {
      orbit.enabled = true; if (h.hud) h.hud.style.display = 'none';
      if (document.pointerLockElement) document.exitPointerLock();
      const pose = orbitPose(hg);
      orbit.target.copy(pose.target); st.camera.position.copy(pose.position); st.camera.rotation.order = 'XYZ';
      st.camera.lookAt(orbit.target); orbit.update();
    }
    update();
  }

  /** Drop the walker in the roomiest free spot of a room and face the room's middle. */
  function teleport(roomId: string) {
    const { hg } = h.get();
    const rg = hg.byId.get(roomId); if (!rg) return;
    const poly = polyToWorld(hg, roomId, rg.poly), b = bbox(poly);
    let best: { p: V; score: number } | null = null;
    for (let x = b.x0; x <= b.x1; x += 6) for (let y = b.y0; y <= b.y1; y += 6) {
      const p = v(x, y); if (!inPoly(p, poly)) continue;
      if (blockers.some(q => inPoly(p, q))) continue;
      const score = Math.min(edgeDist(p, poly), ...blockers.map(q => edgeDist(p, q)));
      if (!best || score > best.score) best = { p, score };
    }
    const p = best?.p ?? v((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
    walk.pos = p;
    const c = v(poly.reduce((s2, q) => s2 + q.x, 0) / poly.length, poly.reduce((s2, q) => s2 + q.y, 0) / poly.length), face = len(sub(c, p)) > 20 ? sub(c, p) : v(0, 1);
    walk.yaw = Math.atan2(-face.x, face.y); walk.pitch = -0.05;
  }

  /** Put the walker at a world position (inches) facing a compass-style yaw (0 = north, positive turns left). */
  function setWalkPose(x: number, y: number, yawDeg: number, pitchDeg = 0) { walk.pos = v(x, y); walk.yaw = (yawDeg * Math.PI) / 180; walk.pitch = (pitchDeg * Math.PI) / 180; }

  /** show or hide the name and size chips */
  function setLabels(on: boolean) { chipsOn = on; if (started) update(); }
  return { update, setMode, resizeNow: resize, teleport, setWalkPose, setLabels };
}

function inPoly(p: V, q: V[]) { let ins = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const a = q[i], c = q[j]; if ((a.y > p.y) !== (c.y > p.y) && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) ins = !ins; } return ins; }
function edgeDist(p: V, q: V[]) { return Math.min(...q.map((a, i) => { const c = q[(i + 1) % q.length], ab = sub(c, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))); return len(sub(p, add(a, mul(ab, t)))); })); }
function pushFromSeg(p: V, a: V, b: V): V {
  const ab = sub(b, a), l2 = dot(ab, ab), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  const c = add(a, mul(ab, t)), d = sub(p, c), L = len(d);
  if (L >= RADIUS || L < 1e-6) return p;
  return add(c, mul(d, RADIUS / L));
}
function pushFromPoly(p: V, poly: V[]): V {
  let best: { c: V; d: number } | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ab = sub(b, a), l2 = dot(ab, ab);
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)), c = add(a, mul(ab, t)), d = len(sub(p, c));
    if (!best || d < best.d) best = { c, d };
  }
  if (!best) return p;
  if (inPoly(p, poly)) { const dir = sub(best.c, p); const L = len(dir) || 1; return add(best.c, mul(dir, RADIUS / L)); }
  if (best.d >= RADIUS) return p;
  const d = sub(p, best.c); return add(best.c, mul(d, RADIUS / (len(d) || 1)));
}
