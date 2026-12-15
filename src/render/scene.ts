// Scene building: turns the shared 3D model (core/model3d) into three.js meshes. No DOM ids, no app state.
// Imports only three and core, so the future app can take it as is.
import * as THREE from 'three';
import { buildModel3d, polyToWorld, toWorld, vecToWorld, bbox, add, mul, type V, type Home, type HomeG } from '../core';

export const P3 = (p: V, y = 0) => new THREE.Vector3(p.x, y, -p.y);

export interface Stage { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; content: THREE.Group; setSize(w: number, h: number): void; render(): void }

/** A renderer, lights and an empty content group. Pass a canvas to draw into it, otherwise one is created. */
export function createStage(canvas?: HTMLCanvasElement, opts: { pixelRatio?: number } = {}): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, canvas });
  renderer.setPixelRatio(opts.pixelRatio ?? Math.min(globalThis.devicePixelRatio ?? 1, 2));
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#dfe8ee');
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 6000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8576, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-200, 500, 200); scene.add(sun);
  const content = new THREE.Group(); scene.add(content);
  return {
    renderer, scene, camera, content,
    setSize(w, h) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); },
    render() { renderer.render(scene, camera); },
  };
}

const mats = new Map<string, THREE.MeshStandardMaterial>();
const matFor = (color: string, alpha = 1, side: THREE.Side = THREE.DoubleSide) => {
  const k = `${color}|${alpha}|${side}`; let m = mats.get(k);
  if (!m) mats.set(k, m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, transparent: alpha < 1, opacity: alpha, side }));
  return m;
};

export interface ContentOpts { cutaway: number; ceilings: boolean; status?: Record<string, 'ok' | 'warn' | 'bad'> }

/** Replace the group's children with the home's meshes. Returns furniture footprints (world plan coords) for collision. */
export function buildContent(group: THREE.Group, home: Home, hg: HomeG, o: ContentOpts): { blockers: V[][] } {
  while (group.children.length) { const c = group.children.pop()!; c.traverse(x => (x as THREE.Mesh).geometry?.dispose()); }
  const blockers: V[][] = [];
  for (const p of buildModel3d(home, hg, { cutaway: o.cutaway, ceilings: o.ceilings }, o.status ?? {})) {
    const shape = new THREE.Shape(p.poly.map(q => new THREE.Vector2(q.x, q.y)));
    const flat = p.y1 - p.y0 < 1e-6;
    const geo = flat ? new THREE.ShapeGeometry(shape) : new THREE.ExtrudeGeometry(shape, { depth: p.y1 - p.y0, bevelEnabled: false });
    const mesh = new THREE.Mesh(geo, matFor(p.color, p.alpha ?? 1, p.face === 'down' ? THREE.BackSide : THREE.DoubleSide));
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = p.y0; group.add(mesh);
    if (p.group === 'Furniture') {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x222222 })); e.rotation.x = -Math.PI / 2; e.position.y = p.y0; group.add(e);
      blockers.push(p.poly);
    }
  }
  return { blockers };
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
