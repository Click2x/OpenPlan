import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { state } from './state';
import { buildModel3d, polyToWorld, toWorld, vecToWorld, bbox, v, dot, sub, len, add, mul, type V } from '../core';

const host = document.getElementById('three')!;
const hud = document.getElementById('hud')!;
let renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, orbit: OrbitControls;
let content: THREE.Group;
let mode: 'orbit' | 'walk' = 'orbit';
let started = false;
// walk state
const walk = { pos: v(0, 0), yaw: 0, pitch: 0, keys: new Set<string>() };
let segs: [V, V][] = []; let blockers: V[][] = [];
const EYE = 62, RADIUS = 9;
const P3 = (p: V, y = 0) => new THREE.Vector3(p.x, y, -p.y);

function init() {
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  scene = new THREE.Scene(); scene.background = new THREE.Color('#dfe8ee');
  camera = new THREE.PerspectiveCamera(60, 1, 1, 6000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8576, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-200, 500, 200); scene.add(sun);
  content = new THREE.Group(); scene.add(content);
  orbit = new OrbitControls(camera, renderer.domElement); orbit.enableDamping = true;
  new ResizeObserver(resize).observe(host);
  // walk controls
  const el = renderer.domElement; let dragLook: { x: number; y: number } | null = null;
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
  let last = performance.now();
  const tick = (t: number) => {
    requestAnimationFrame(tick);
    if (state.view === 'plan') { last = t; return; }
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (mode === 'walk') stepWalk(dt); else orbit.update();
    renderer.render(scene, camera);
  };
  requestAnimationFrame(tick);
  started = true;
}
function resize() { if (!started) return; const w = host.clientWidth, h = host.clientHeight; if (!w) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }

const mats = new Map<string, THREE.MeshStandardMaterial>();
const matFor = (color: string, alpha = 1, side: THREE.Side = THREE.DoubleSide) => {
  const k = `${color}|${alpha}`; let m = mats.get(k);
  if (!m) mats.set(k, m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, transparent: alpha < 1, opacity: alpha, side }));
  return m;
};

export function update() {
  if (!started) init();
  while (content.children.length) { const c = content.children.pop()!; c.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose(); }); }
  const { hg, home, fit } = state;
  segs = []; blockers = [];
  // Geometry comes from the shared model (the same one the exporters use); this file only turns it into meshes.
  const status = state.plain ? {} : Object.fromEntries(Object.entries(fit.placements).map(([k, r]) => [k, r.status]));
  const parts = buildModel3d(home, hg, { cutaway: mode === 'walk' ? 0 : 54, ceilings: mode === 'walk' }, status);
  for (const p of parts) {
    const shape = new THREE.Shape(p.poly.map(q => new THREE.Vector2(q.x, q.y)));
    const flat = p.y1 - p.y0 < 1e-6;
    const geo = flat ? new THREE.ShapeGeometry(shape) : new THREE.ExtrudeGeometry(shape, { depth: p.y1 - p.y0, bevelEnabled: false });
    const mesh = new THREE.Mesh(geo, matFor(p.color, p.alpha ?? 1, p.face === 'down' ? THREE.BackSide : THREE.DoubleSide));
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = p.y0; content.add(mesh);
    if (p.group === 'Furniture') {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x222222 })); e.rotation.x = -Math.PI / 2; e.position.y = p.y0; content.add(e);
      blockers.push(p.poly);
    }
  }
  // collision: solid wall spans and windows block, door openings do not
  hg.rooms.forEach(rg => {
    const id = rg.room.id;
    for (const e of rg.edges) {
      const d = vecToWorld(hg, id, e.dir), A = toWorld(hg, id, e.a);
      const ops = hg.openings.filter(o => o.room === id && o.edge.id === e.id).sort((x, y) => x.offset - y.offset);
      for (const o of ops) if (o.op.kind === 'window') segs.push([toWorld(hg, id, o.a), toWorld(hg, id, o.b)]);
      let c0 = 0; const solid: [number, number][] = [];
      for (const o of ops.filter(o => o.op.kind !== 'window')) { solid.push([c0, o.offset]); c0 = o.offset + o.width; }
      solid.push([c0, e.len]);
      for (const [s0, s1] of solid) if (s1 - s0 > 0.1) segs.push([add(A, mul(d, s0)), add(A, mul(d, s1))]);
    }
  });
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
  camera.position.set(p.x, EYE, -p.y);
  camera.rotation.order = 'YXZ'; camera.rotation.y = walk.yaw; camera.rotation.x = walk.pitch;
}
function pushFromSeg(p: V, a: V, b: V): V {
  const ab = sub(b, a), l2 = dot(ab, ab), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  const c = add(a, mul(ab, t)), d = sub(p, c), L = len(d);
  if (L >= RADIUS) return p;
  if (L < 1e-6) return p;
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
  // inside the polygon? then push out through the nearest edge
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside; }
  if (inside) { const dir = sub(best.c, p); const L = len(dir) || 1; return add(best.c, mul(dir, RADIUS / L)); }
  if (best.d >= RADIUS) return p;
  const d = sub(p, best.c); return add(best.c, mul(d, RADIUS / (len(d) || 1)));
}

export function setMode(m: 'orbit' | 'walk') {
  if (!started) init();
  mode = m;
  if (m === 'walk') {
    orbit.enabled = false;
    const { hg, home } = state;
    const e = home.entry && hg.openings.find(o => o.room === home.entry!.room && o.op.id === home.entry!.opening);
    const rg = hg.rooms[0];
    const start = e ? add(toWorld(hg, e.room, e.center), mul(vecToWorld(hg, e.room, e.edge.nIn), 52)) : toWorld(hg, rg.room.id, v(rg.poly[0].x + 30, rg.poly[0].y + 30));
    walk.pos = start;
    const face = e ? vecToWorld(hg, e.room, e.edge.nIn) : v(0, 1);
    walk.yaw = Math.atan2(-face.x, face.y); walk.pitch = 0;
    hud.style.display = 'block';
    hud.innerHTML = `<b>Walkthrough</b> — drag (or click) the view to look around · WASD move · Shift run · Q levels your gaze · Esc releases the mouse.<br><span class="muted">Doors are open where the arc is drawn on the plan. Windows and furniture block you.</span>`;
  } else {
    orbit.enabled = true; hud.style.display = 'none';
    if (document.pointerLockElement) document.exitPointerLock();
    const b = bbox(state.hg.rooms.flatMap(r => polyToWorld(state.hg, r.room.id, r.poly)));
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, span = Math.max(b.x1 - b.x0, b.y1 - b.y0);
    orbit.target.set(cx, 0, -cy); camera.position.set(cx + span * 0.2, span * 1.15, -cy + span * 0.55); camera.rotation.order = 'XYZ';
    camera.lookAt(orbit.target); orbit.update();
  }
  update();
}
export function resizeNow() { resize(); }
/** Drop the walker in the roomiest free spot of a room and face the room's middle. */
export function teleport(roomId: string) {
  const rg = state.hg.byId.get(roomId); if (!rg) return;
  const poly = polyToWorld(state.hg, roomId, rg.poly), b = bbox(poly);
  const inPoly = (p: V, q: V[]) => { let ins = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const a = q[i], c = q[j]; if ((a.y > p.y) !== (c.y > p.y) && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) ins = !ins; } return ins; };
  const edgeDist = (p: V, q: V[]) => Math.min(...q.map((a, i) => { const c = q[(i + 1) % q.length], ab = sub(c, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))); return len(sub(p, add(a, mul(ab, t)))); }));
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

/** Put the walker at a world position (inches) facing a compass-style yaw (0 = north, positive turns left). Used by screenshots and tools. */
export function setWalkPose(x: number, y: number, yawDeg: number, pitchDeg = 0) { walk.pos = v(x, y); walk.yaw = (yawDeg * Math.PI) / 180; walk.pitch = (pitchDeg * Math.PI) / 180; }
