// Scene building: turns the shared 3D model (core/model3d) into three.js meshes. No DOM ids, no app state.
// Imports only three and core, so the future app can take it as is.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { billboard, card, facePhoto } from './products';
import { itemDisplay, itemOf, partsOf, footprint, type ItemDisplay } from '../core';
import { buildModel3d, polyToWorld, toWorld, vecToWorld, bbox, add, mul, type V, type Home, type HomeG } from '../core';

export const P3 = (p: V, y = 0) => new THREE.Vector3(p.x, y, -p.y);

export interface Stage {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; content: THREE.Group; sun: THREE.DirectionalLight;
  setSize(w: number, h: number): void;
  /** Draw a frame. With ao on (snapshots) it goes through the ambient-occlusion composer. */
  render(camera?: THREE.Camera): void;
  /** Aim the sun and fit its shadow map to the home. Call after buildContent. */
  frame(bounds: { x0: number; x1: number; y0: number; y1: number }, north?: number): void;
}
export interface StageOpts { pixelRatio?: number; /** ambient occlusion and multisampling through a composer: on for snapshots */ ao?: boolean }

/** A renderer, lights and an empty content group. Pass a canvas to draw into it, otherwise one is created. */
export function createStage(canvas?: HTMLCanvasElement, opts: StageOpts = {}): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, canvas });
  renderer.setPixelRatio(opts.pixelRatio ?? Math.min(globalThis.devicePixelRatio ?? 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0; // Neutral keeps product colours close to the photo
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#e4e9ec');
  // soft procedural ambient light (ships with three, nothing downloaded)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55; pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0x8a8576, 0.35));
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 6000);
  const sun = new THREE.DirectionalLight(0xfff4e2, 1.6); sun.position.set(-200, 500, 200);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6; sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const content = new THREE.Group(); scene.add(content);
  let w = 1, h = 1, composer: { cam: THREE.Camera; c: EffectComposer } | undefined;
  const composerFor = (cam: THREE.Camera) => {
    if (composer?.cam === cam) return composer.c;
    composer?.c.dispose();
    const rt = new THREE.WebGLRenderTarget(w * renderer.getPixelRatio(), h * renderer.getPixelRatio(), { samples: 4, type: THREE.HalfFloatType });
    const c = new EffectComposer(renderer, rt);
    c.addPass(new RenderPass(scene, cam));
    const ao = new GTAOPass(scene, cam, w, h);
    // world units are inches: look about a foot around each point for occluders
    ao.updateGtaoMaterial({ radius: 14, distanceExponent: 1, thickness: 6, scale: 1, samples: 16, distanceFallOff: 1 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    ao.blendIntensity = 0.9;
    c.addPass(ao); c.addPass(new OutputPass());
    c.setSize(w, h);
    composer = { cam, c }; return c;
  };
  return {
    renderer, scene, camera, content, sun,
    setSize(nw, nh) { w = nw; h = nh; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); composer?.c.setSize(w, h); },
    render(cam = camera) { if (opts.ao) composerFor(cam).render(); else renderer.render(scene, cam); },
    frame(b, north = 90) {
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, span = Math.max(b.x1 - b.x0, b.y1 - b.y0, 120);
      // sun from the south-west of plan north, high enough that walls do not throw the whole floor into shade
      const az = (north + 180 + 35) * Math.PI / 180, el = 62 * Math.PI / 180, d = span * 1.5;
      const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), -Math.sin(az) * Math.cos(el));
      sun.target.position.set(cx, 0, -cy); sun.position.copy(sun.target.position).addScaledVector(dir, d);
      const sc = sun.shadow.camera, r = span * 0.75;
      sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = d * 0.3; sc.far = d * 1.8; sc.updateProjectionMatrix();
      sun.target.updateMatrixWorld(); sun.shadow.needsUpdate = true;
    },
  };
}

type Kind = 'floor' | 'ceiling' | 'wall' | 'glass' | 'door' | 'furniture' | 'trim';
const mats = new Map<string, THREE.Material>();
let floorTex: THREE.Texture | undefined;
/** Oak-ish planks drawn on a canvas: 96 in square tile, 5.5 in boards, staggered joints, slight tone variation. */
function planks(): THREE.Texture | undefined {
  if (floorTex) return floorTex;
  if (typeof document === 'undefined') return undefined;
  const S = 1024, inch = S / 96, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d')!; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const boardW = 5.5 * inch;
  for (let row = 0; row * boardW < S; row++) {
    let x = -rnd() * 40 * inch;
    while (x < S) {
      const L = (30 + rnd() * 42) * inch, t = 0.93 + rnd() * 0.1;
      g.fillStyle = `rgb(${Math.round(196 * t)},${Math.round(170 * t)},${Math.round(132 * t)})`; g.fillRect(x, row * boardW, L, boardW);
      g.globalAlpha = 0.05; for (let k = 0; k < 6; k++) { g.fillStyle = rnd() > 0.5 ? '#5a4128' : '#fff3dc'; g.fillRect(x, row * boardW + rnd() * boardW, L, 1 + rnd() * 2); } g.globalAlpha = 1;
      g.fillStyle = 'rgba(70,50,30,.3)'; g.fillRect(x, row * boardW, 1.5, boardW); x += L;
    }
    g.fillStyle = 'rgba(70,50,30,.25)'; g.fillRect(0, row * boardW, S, 1.5);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 96, 1 / 96); t.anisotropy = 8;
  return floorTex = t;
}
const matFor = (kind: Kind, color: string, alpha = 1, side: THREE.Side = THREE.DoubleSide) => {
  const k = `${kind}|${color}|${alpha}|${side}`; let m = mats.get(k);
  if (m) return m;
  if (kind === 'glass') m = new THREE.MeshPhysicalMaterial({ color: '#cfe6f2', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, side, envMapIntensity: 1.4, depthWrite: false });
  else if (kind === 'floor') { const map = planks(); m = new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : color, map, roughness: 0.62, side }); }
  else m = new THREE.MeshStandardMaterial({ color, side, transparent: alpha < 1, opacity: alpha,
    roughness: kind === 'wall' || kind === 'ceiling' ? 0.95 : kind === 'furniture' ? 0.72 : kind === 'trim' ? 0.5 : 0.6 });
  mats.set(k, m); return m;
};
const ghostMat = (color: string) => { const k = `ghost|${color}`; let m = mats.get(k); if (!m) mats.set(k, m = new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false, roughness: 0.9 })); return m; };
const kindOf = (group: string, name: string): Kind => group === 'Furniture' ? 'furniture' : name === 'floor' ? 'floor' : name === 'ceiling' ? 'ceiling' : name === 'window glass' ? 'glass' : name === 'door' ? 'door' : 'wall';

/** A rectangle footprint as centre, size and turn, or null when the polygon is not a rectangle. */
function asRect(poly: V[]) {
  if (poly.length !== 4) return null;
  const e = poly.map((p, i) => ({ x: poly[(i + 1) % 4].x - p.x, y: poly[(i + 1) % 4].y - p.y }));
  for (let i = 0; i < 4; i++) { const a = e[i], b = e[(i + 1) % 4]; if (Math.abs(a.x * b.x + a.y * b.y) > 1e-3 * (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y) + 1)) return null; }
  return { cx: (poly[0].x + poly[2].x) / 2, cy: (poly[0].y + poly[2].y) / 2, w: Math.hypot(e[0].x, e[0].y), d: Math.hypot(e[1].x, e[1].y), ang: Math.atan2(e[0].y, e[0].x) };
}

export interface ContentOpts { cutaway: number; ceilings: boolean; status?: Record<string, 'ok' | 'warn' | 'bad'>; /** 3.5 in baseboards along solid wall runs (default on) */ trim?: boolean;
  /** asset id -> image URL. Product photos are drawn only for assets given here. */ assets?: Record<string, string> }
export interface Content { blockers: V[][]; bounds: { x0: number; x1: number; y0: number; y1: number };
  /** settles when every product image has loaded (or failed) */ ready: Promise<void>;
  /** placement id -> height of the photo card above it, so labels can sit higher */ cardTops: Record<string, number>;
  /** placement id -> how its product is shown, with the reason for any fallback */ displays: Record<string, ItemDisplay> }

/** Replace the group's children with the home's meshes. Returns furniture footprints (world plan coords) for collision and the home's plan bounds. */
export function buildContent(group: THREE.Group, home: Home, hg: HomeG, o: ContentOpts): Content {
  while (group.children.length) { const c = group.children.pop()!; c.traverse(x => (x as THREE.Mesh).geometry?.dispose()); }
  const blockers: V[][] = [], pending: Promise<void>[] = [], cardTops: Record<string, number> = {}, displays: Record<string, ItemDisplay> = {};
  const url = (id?: string) => id ? o.assets?.[id] : undefined;
  for (const pl of home.placements) { const it = itemOf(home, pl); if (it?.product) displays[pl.id] = itemDisplay(home, it, pl.variant); }
  const ghost = (pid?: string) => !!pid && displays[pid]?.mode === 'billboard' && !!url(displays[pid].asset);
  for (const p of buildModel3d(home, hg, { cutaway: o.cutaway, ceilings: o.ceilings }, o.status ?? {})) {
    const kind = kindOf(p.group, p.name), h = p.y1 - p.y0, flat = h < 1e-6;
    const r = kind === 'furniture' ? asRect(p.poly) : null;
    let mesh: THREE.Mesh;
    if (r) { // furniture: softened boxes read as objects, not extrusions
      const rad = Math.max(0.01, Math.min(0.75, r.w / 2 - 0.01, r.d / 2 - 0.01, h / 2 - 0.01));
      mesh = new THREE.Mesh(new RoundedBoxGeometry(r.w, h, r.d, 3, rad), matFor(kind, p.color));
      mesh.position.set(r.cx, p.y0 + h / 2, -r.cy); mesh.rotation.y = r.ang;
    } else {
      const shape = new THREE.Shape(p.poly.map(q => new THREE.Vector2(q.x, q.y)));
      const geo = flat ? new THREE.ShapeGeometry(shape) : new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      mesh = new THREE.Mesh(geo, matFor(kind, p.color, p.alpha ?? 1, p.face === 'down' ? THREE.BackSide : THREE.DoubleSide));
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = p.y0;
    }
    if (ghost(p.placement)) mesh.material = ghostMat(p.color); // the photo stands in; the true-size volume stays as a faint outline
    mesh.castShadow = (kind === 'wall' || kind === 'furniture' || kind === 'door') && !ghost(p.placement);
    mesh.receiveShadow = kind !== 'glass' && kind !== 'ceiling';
    mesh.name = p.name; mesh.userData = { kind, placement: p.placement };
    group.add(mesh);
    if (kind === 'furniture') blockers.push(p.poly);
    // a straight-on photo on one face of this part
    if (kind === 'furniture' && p.placement && p.partIndex !== undefined && !ghost(p.placement)) {
      const pl = home.placements.find(q => q.id === p.placement)!, it = itemOf(home, pl), part = it && partsOf(it, pl.variant)[p.partIndex];
      const f = part?.face, u = url(f?.image), a = f && home.assets.find(x => x.id === f.image);
      if (f && u && a && it?.product?.display !== 'proxy') {
        const ph = facePhoto(u, f.crop, (a.w * (f.crop?.w ?? 1)) / (a.h * (f.crop?.h ?? 1)), p.poly, p.y0, p.y1, f.side);
        group.add(ph.mesh); pending.push(ph.ready);
      }
    }
  }
  for (const pl of home.placements) {
    const d = displays[pl.id], u = url(d?.asset), it = itemOf(home, pl);
    if (!d || !u || !it || !hg.byId.has(pl.room)) continue;
    const pts = footprint(it, pl).flatMap(q => polyToWorld(hg, pl.room, q)), cx = pts.reduce((s, q) => s + q.x, 0) / pts.length, cy = pts.reduce((s, q) => s + q.y, 0) / pts.length;
    if (d.mode === 'billboard') { const b = billboard(u, cx, cy, d.w, d.h); group.add(b.mesh); pending.push(b.ready); }
    else if (d.mode === 'card') { const c = card(u, d.crop, d.aspect ?? 1, cx, cy, d.h + 3, d.w); group.add(c.obj); pending.push(c.ready); cardTops[pl.id] = c.top; }
  }
  if (o.trim !== false) for (const c of casings(hg)) {
    const y1 = o.cutaway ? Math.min(c.y1, o.cutaway) : c.y1; if (y1 <= c.y0) continue;
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(c.poly.map(x => new THREE.Vector2(x.x, x.y))), { depth: y1 - c.y0, bevelEnabled: false }), matFor('trim', '#fbfaf6'));
    m.rotation.x = -Math.PI / 2; m.position.y = c.y0; m.castShadow = true; m.receiveShadow = true; m.userData = { kind: 'trim' }; group.add(m);
  }
  if (o.trim !== false) for (const q of baseboards(hg)) {
    const shape = new THREE.Shape(q.map(x => new THREE.Vector2(x.x, x.y)));
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: Math.min(3.5, o.cutaway || 3.5), bevelEnabled: false }), matFor('trim', '#fbfaf6'));
    m.rotation.x = -Math.PI / 2; m.receiveShadow = true; m.userData = { kind: 'trim' }; group.add(m);
  }
  // floor through doorways and openings, so the wall thickness under them is not a gap
  for (const op of hg.openings) if (op.op.kind !== 'window') {
    const a = toWorld(hg, op.room, op.a), c = toWorld(hg, op.room, op.b), n = vecToWorld(hg, op.room, op.nOut), t = hg.byId.get(op.room)!.thickness;
    const q = [a, c, add(c, mul(n, t)), add(a, mul(n, t))];
    const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(q.map(x => new THREE.Vector2(x.x, x.y)))), matFor('floor', '#c9b99a'));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.015; m.receiveShadow = true; group.add(m);
  }
  const b = bbox(hg.rooms.flatMap(r => polyToWorld(hg, r.room.id, r.poly)));
  return { blockers, bounds: b, ready: Promise.all(pending).then(() => undefined), cardTops, displays };
}

/** Door and window casings on the room side: 2.5 in wide, 0.75 in proud; windows also get a stool under the glass. World plan coords. */
export function casings(hg: HomeG): { poly: V[]; y0: number; y1: number }[] {
  const out: { poly: V[]; y0: number; y1: number }[] = [], W = 2.5, T = 0.75;
  for (const op of hg.openings) {
    if (op.op.kind === 'opening') continue;
    const A = toWorld(hg, op.room, op.a), d = vecToWorld(hg, op.room, op.edge.dir), n = vecToWorld(hg, op.room, op.edge.nIn);
    const rect = (s0: number, s1: number, t0: number, t1: number) => { const p = (s: number, t: number) => add(add(A, mul(d, s)), mul(n, t)); return [p(s0, t0), p(s1, t0), p(s1, t1), p(s0, t1)]; };
    const top = op.sill + op.height, bot = op.op.kind === 'window' ? op.sill - W : 0;
    out.push({ poly: rect(-W, 0, 0, T), y0: bot, y1: top + W }, { poly: rect(op.width, op.width + W, 0, T), y0: bot, y1: top + W }, { poly: rect(0, op.width, 0, T), y0: top, y1: top + W });
    if (op.op.kind === 'window') out.push({ poly: rect(-W - 1, op.width + W + 1, 0, 1.75), y0: op.sill - 1, y1: op.sill }, { poly: rect(0, op.width, 0, T), y0: op.sill - W, y1: op.sill - 1 });
  }
  return out;
}

/** Baseboard footprints (0.6 in deep) along the inside of every wall, broken at doors and openings. World plan coords. */
export function baseboards(hg: HomeG): V[][] {
  const out: V[][] = [];
  for (const rg of hg.rooms) {
    const id = rg.room.id;
    for (const e of rg.edges) {
      const A = toWorld(hg, id, e.a), d = vecToWorld(hg, id, e.dir), n = vecToWorld(hg, id, e.nIn);
      const ops = hg.openings.filter(x => x.room === id && x.edge.id === e.id && x.op.kind !== 'window').sort((x, y) => x.offset - y.offset);
      let c0 = 0; const runs: [number, number][] = [];
      for (const x of ops) { runs.push([c0, x.offset]); c0 = x.offset + x.width; }
      runs.push([c0, e.len]);
      for (const [s0, s1] of runs) if (s1 - s0 > 1) {
        const p = (s: number, t: number) => add(add(A, mul(d, s)), mul(n, t));
        out.push([p(s0, 0), p(s1, 0), p(s1, 0.6), p(s0, 0.6)]);
      }
    }
  }
  return out;
}

/** Wall spans and windows block a walker; door openings do not. World plan coords. */
export function collisionSegs(hg: HomeG): [V, V][] {
  const segs: [V, V][] = [];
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
  return segs;
}

/** The default overview camera: above and south of the whole home, looking at its middle. */
export function orbitPose(hg: HomeG): { position: THREE.Vector3; target: THREE.Vector3 } {
  const b = bbox(hg.rooms.flatMap(r => polyToWorld(hg, r.room.id, r.poly)));
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, span = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  return { target: new THREE.Vector3(cx, 0, -cy), position: new THREE.Vector3(cx + span * 0.2, span * 1.15, -cy + span * 0.55) };
}

/** Eye-level pose. yaw 0 faces plan north (+y), positive turns left. Radians. */
export function eyePose(camera: THREE.Camera, p: V, yaw: number, pitch: number, eye = 62) {
  camera.position.set(p.x, eye, -p.y); camera.rotation.order = 'YXZ'; camera.rotation.y = yaw; camera.rotation.x = pitch; camera.rotation.z = 0;
}

/** A three.js camera for a camera resolved by core/views (world plan inches, z up). */
export function cameraFor(c: { projection: 'perspective' | 'orthographic'; pos: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov: number; half?: { w: number; h: number }; up?: { x: number; y: number; z: number } }, aspect: number): THREE.Camera {
  const to3 = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.z, -p.y);
  let cam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  if (c.projection === 'orthographic') {
    let w = c.half?.w ?? 100, h = c.half?.h ?? 100;
    if (w / h < aspect) w = h * aspect; else h = w / aspect;
    cam = new THREE.OrthographicCamera(-w, w, h, -h, 0.5, 5000);
  } else cam = new THREE.PerspectiveCamera(c.fov, aspect, 1, 6000);
  if (c.up) cam.up.copy(new THREE.Vector3(c.up.x, c.up.z, -c.up.y));
  cam.position.copy(to3(c.pos)); cam.lookAt(to3(c.target)); cam.updateProjectionMatrix();
  return cam;
}

/** Clipping planes that keep only what is inside a plan box (world inches). Set on renderer.clippingPlanes. */
export function clipPlanes(c?: { x0: number; x1: number; y0: number; y1: number }): THREE.Plane[] {
  if (!c) return [];
  // three: x = plan x, z = -plan y. A plane keeps points where normal·p + constant >= 0.
  return [new THREE.Plane(new THREE.Vector3(1, 0, 0), -c.x0), new THREE.Plane(new THREE.Vector3(-1, 0, 0), c.x1),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), -c.y0), new THREE.Plane(new THREE.Vector3(0, 0, 1), c.y1)];
}
