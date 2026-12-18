// The boats' models: the police boat, the fire boat, the harbour launch and the speedboat, drawn in code.
//
// THIS FILE IS A PLACEHOLDER, to be replaced whole by the file chat Claude writes from docs/boat-prompts.md. Plain three.js, nothing
// else imported, so it can be written without this project in front of it. The rules (game/boats.js depends on them):
//
//   * Each function returns a new THREE.Group. Bow towards +Z. Origin: the middle of the hull seen from above; y = 0 the waterline.
//   * SIZE is each footprint (the physics box); hull down to about -0.7 m; nothing above +3.2 m (it goes under bridges).
//   * 'beacon-blue' meshes, each its own material, flash (police and fire). The fire boat's 'monitorMount' Object3D is where the
//     game stands its water monitor.

import * as THREE from 'three';

/** Length (z) and beam (x) of each, m. game/vehicles.js boatSpec reads these for the physics. */
export const SIZE = {
  police: { l: 7.2, w: 2.5 }, fire: { l: 7.2, w: 2.5 }, launch: { l: 7.2, w: 2.5 }, speedboat: { l: 6.2, w: 2.3 },
};

export function policeBoatModel() { return cabinBoat(SIZE.police, 0x1d2f5c, 0xf4f2ec, 'police'); }
export function fireBoatModel() { return cabinBoat(SIZE.fire, 0xb3221b, 0xf4f2ec, 'fire'); }
export function launchModel(paint = 0xf1efe8) { return cabinBoat(SIZE.launch, paint, 0x2a6f9e, null); }

export function speedboatModel(paint = 0xd8342a) {
  const g = new THREE.Group(), { l: L, w: W } = SIZE.speedboat;
  box(g, W, 0.9, L - 1.4, 0, -0.15, -0.7, paint);
  wedge(g, W, 0.9, 1.4, 0, -0.15, L / 2 - 0.7, paint);
  box(g, W * 0.96, 0.1, L * 0.75, 0, 0.32, -L * 0.1, 0xeeeeee);
  box(g, W * 0.8, 0.45, 0.06, 0, 0.6, L * 0.08, 0x1b2733);
  box(g, 0.6, 0.5, 0.6, 0, 0.6, -L * 0.42, 0x222222);
  return g;
}

function cabinBoat(size, hull, cabin, kind) {
  const g = new THREE.Group(), L = size.l, W = size.w;
  box(g, W, 1.1, L - 1.6, 0, -0.2, -0.8, hull);
  wedge(g, W, 1.1, 1.6, 0, -0.2, L / 2 - 0.8, hull);
  box(g, W * 0.98, 0.12, L * 0.95, 0, 0.4, 0, 0xd8d1bf);
  box(g, W * 0.72, 1.3, L * 0.32, 0, 1.1, -0.4, cabin);
  box(g, W * 0.74, 0.12, L * 0.34, 0, 1.8, -0.4, 0x2b2f33);
  box(g, W * 0.7, 0.5, 0.05, 0, 1.25, L * 0.16 - 0.38, 0x1b2733);
  if (kind === 'police') {
    for (let i = 0; i < 8; i++) {
      const z = -L * 0.42 + i * (L * 0.84 / 8) + 0.4, col = i % 2 ? 0xf2d21b : 0x1f5bd6;
      for (const s of [-1, 1]) box(g, 0.04, 0.32, L * 0.84 / 8, s * W * 0.47, 0.05, z, col);
    }
  }
  if (kind) {
    for (const x of kind === 'police' ? [-0.35, 0.35] : [-0.4, 0.4]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 0.3), new THREE.MeshBasicMaterial({ color: 0x1f5bff }));
      lamp.name = 'beacon-blue';
      lamp.position.set(x, 1.97, -0.4);
      g.add(lamp);
    }
  }
  if (kind === 'fire') {
    const mount = new THREE.Object3D();
    mount.name = 'monitorMount';
    mount.position.set(0, 0.46, 1.9);
    g.add(mount);
  }
  return g;
}

function box(g, w, h, l, x, y, z, color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
  m.position.set(x, y, z);
  m.castShadow = true;
  g.add(m);
  return m;
}

/** A bow: a box whose front end narrows to a point and lifts. */
function wedge(g, w, h, l, x, y, z, color) {
  const geo = new THREE.BoxGeometry(w, h, l);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getZ(i) > 0) { p.setX(i, p.getX(i) * 0.15); if (p.getY(i) < 0) p.setY(i, p.getY(i) * 0.3); }
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
  m.position.set(x, y, z);
  m.castShadow = true;
  g.add(m);
  return m;
}
