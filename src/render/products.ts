// Product photos in 3D: a cutout standing in the footprint at true size (billboard), a floating card when the
// photo is not a straight-on view, and straight-on photos on a box face. What to show is decided by core/display.
import * as THREE from 'three';
import type { Part, Item } from '../core';
type Crop = { x: number; y: number; w: number; h: number };

const loader = new THREE.TextureLoader();
const cache = new Map<string, { t: THREE.Texture; ready: Promise<void> }>();
/** A texture for an image URL (data: URI or /api/asset/...), cropped. `ready` settles once it has loaded or failed. */
export function textureFor(url: string, crop?: Crop) {
  const k = url + JSON.stringify(crop ?? null); let e = cache.get(k);
  if (e) return e;
  let done!: () => void; const ready = new Promise<void>(r => (done = r));
  const t = loader.load(url, () => done(), undefined, () => done());
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (crop) { t.repeat.set(crop.w, crop.h); t.offset.set(crop.x, 1 - crop.y - crop.h); }
  cache.set(k, e = { t, ready }); return e;
}

/** Keep a flat object turned toward whichever camera draws it (the sun's too, so its shadow is the photo's shape). */
function faceCamera(m: THREE.Object3D) {
  const d = new THREE.Vector3();
  const turn = (cam: THREE.Camera) => {
    let dx: number, dz: number;
    if ((cam as THREE.OrthographicCamera).isOrthographicCamera) { cam.getWorldDirection(d); dx = -d.x; dz = -d.z; }
    else { cam.getWorldPosition(d); dx = d.x - m.position.x; dz = d.z - m.position.z; }
    if (dx * dx + dz * dz < 1e-6) return; // looking straight down: keep the last turn
    m.rotation.y = Math.atan2(dx, dz); m.updateMatrix(); m.updateMatrixWorld(true);
  };
  m.onBeforeRender = (_r, _s, cam) => turn(cam);
  m.onBeforeShadow = (_r, _o, _c, shadowCam) => turn(shadowCam);
}

/** The cutout on an upright plane, w x h inches, standing at (x, y) plan. Casts a shadow shaped like the photo. */
export function billboard(url: string, x: number, y: number, w: number, h: number) {
  const { t, ready } = textureFor(url);
  const geo = new THREE.PlaneGeometry(w, h); geo.translate(0, h / 2, 0);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 }));
  m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: t, alphaTest: 0.5 });
  m.position.set(x, 0, -y); m.castShadow = true; m.receiveShadow = false; m.userData = { kind: 'billboard' };
  faceCamera(m); return { mesh: m, ready };
}

/** A photo card floating above a piece: at most 30 in wide, white border, facing the camera. Returns its top height. */
export function card(url: string, crop: Crop | undefined, aspect: number, x: number, y: number, z: number, maxW: number) {
  const { t, ready } = textureFor(url, crop);
  const w = Math.min(30, Math.max(14, maxW * 0.6)), h = w / aspect, b = 1.2;
  const g = new THREE.Group(); g.position.set(x, z, -y);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w + 2 * b, h + 2 * b), new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }));
  const pic = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide, toneMapped: false }));
  back.position.y = pic.position.y = h / 2 + b; pic.position.z = 0.05; g.add(back, pic); g.userData = { kind: 'card' };
  faceCamera(g); return { obj: g as THREE.Object3D, ready, top: z + h + 2 * b };
}

/** A straight-on photo on one side of a box part, fitted inside the face ("contain"); the part colour shows around it. */
export function facePhoto(url: string, crop: Crop | undefined, aspect: number, poly: { x: number; y: number }[], y0: number, y1: number, side: NonNullable<Part['face']>['side']) {
  const { t, ready } = textureFor(url, crop);
  const c = poly.reduce((s, p) => ({ x: s.x + p.x / poly.length, y: s.y + p.y / poly.length }), { x: 0, y: 0 });
  const h = y1 - y0;
  if (side === 'top') {
    const ex = Math.hypot(poly[1].x - poly[0].x, poly[1].y - poly[0].y), ey = Math.hypot(poly[2].x - poly[1].x, poly[2].y - poly[1].y);
    let w = ex - 1.5, d = w / aspect; if (d > ey - 1.5) { d = ey - 1.5; w = d * aspect; }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: t, roughness: 0.8 }));
    m.rotation.order = 'YXZ'; m.rotation.y = Math.atan2(poly[1].y - poly[0].y, poly[1].x - poly[0].x); m.rotation.x = -Math.PI / 2;
    m.position.set(c.x, y1 + 0.06, -c.y); return { mesh: m, ready };
  }
  // footprint corners run front (local y = 0), right, back, left
  const k = { front: 0, right: 1, back: 2, left: 3 }[side], a = poly[k], b = poly[(k + 1) % 4];
  const ex = Math.hypot(b.x - a.x, b.y - a.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  let nx = mx - c.x, ny = my - c.y; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
  let w = ex - 1.5, ph = w / aspect; if (ph > h - 1.5) { ph = h - 1.5; w = ph * aspect; }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, ph), new THREE.MeshStandardMaterial({ map: t, roughness: 0.8 }));
  m.position.set(mx + nx * 0.06, y0 + h / 2, -(my + ny * 0.06)); m.rotation.y = Math.atan2(nx, -ny);
  return { mesh: m, ready };
}
export type { Item };
