// The police boat and the fire boat, as models: drawn in code, no model files.
//
// THIS FILE IS A PLACEHOLDER, to be replaced whole by the brief in docs/boat-prompts.md (prompt 1). The rules every model here keeps
// (game/boats.js depends on them):
//
//   * A THREE.Group. Bow towards +Z. The origin is the middle of the hull seen from above; y = 0 is the waterline.
//   * Footprint (SIZE below): the physics body is this box, so the hull fills it and does not overhang it by more than a few cm.
//   * Below the waterline to about -0.7 m; nothing higher than 3.2 m above it (masts and lamps included): it goes under bridges.
//   * Lamps that flash: meshes named 'beacon-blue', each with its own material (the game turns them on and off).
//   * The fire boat: an empty Object3D named 'monitorMount' on the deck where the water monitor's base should sit (the game puts the
//     monitor there and aims it; do not model one).
//   * castShadow on its meshes. Under 8000 triangles. Textures only from canvases drawn in code.

import * as THREE from 'three';
import { MeshBuilder, shinyVertexMaterial } from '../../util/meshbuild.js';

/** Length (z) and beam (x) of each, m. game/vehicles.js boatSpec reads these for the physics. */
export const SIZE = { police: { l: 7.2, w: 2.5 }, fire: { l: 7.2, w: 2.5 } };

export function policeBoatModel() { return simpleBoat('police'); }
export function fireBoatModel() { return simpleBoat('fire'); }

function simpleBoat(kind) {
  const b = new MeshBuilder();
  const hull = kind === 'police' ? 0x1d2f5c : 0xb3221b;
  const L = SIZE[kind].l, W = SIZE[kind].w;
  b.addBox(W, 1.1, L - 1.6, 0, -0.2, -0.8, hull, 0);
  b.addTaperedBox(W, 1.1, 1.6, 0, -0.2, L * 0.5 - 0.8, hull, 0.15, 0.6, 0);
  b.addBox(W * 0.98, 0.12, L * 0.95, 0, 0.4, 0, 0xd8d1bf, 0);
  b.addBox(W * 0.72, 1.3, L * 0.32, 0, 1.1, -0.4, 0xf4f2ec, 0);
  b.addBox(W * 0.74, 0.12, L * 0.34, 0, 1.8, -0.4, 0x2b2f33, 0);
  b.addBox(W * 0.7, 0.5, 0.05, 0, 1.25, L * 0.16 - 0.4 + 0.02, 0x1b2733, 0);
  b.addBox(W * 0.9, 0.14, 0.14, 0, 0.55, -L * 0.5 + 0.1, 0x3a3a3a, 0);
  if (kind === 'police') {
    for (let i = 0; i < 8; i++) {
      const z = -L * 0.42 + i * (L * 0.84 / 8) + 0.4, col = i % 2 ? 0xf2d21b : 0x1f5bd6;
      for (const s of [-1, 1]) b.addBox(0.04, 0.32, L * 0.84 / 8, s * W * 0.47, 0.05, z, col, 0);
    }
  }
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(b.build(), shinyVertexMaterial());
  mesh.castShadow = true;
  group.add(mesh);
  const xs = kind === 'police' ? [-0.35, 0.35] : [0];
  for (const x of xs) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(kind === 'police' ? 0.6 : 0.8, 0.2, 0.3), new THREE.MeshBasicMaterial({ color: 0x1f5bff }));
    lamp.name = 'beacon-blue';
    lamp.position.set(x, 1.97, -0.4);
    group.add(lamp);
  }
  if (kind === 'fire') {
    const mount = new THREE.Object3D();
    mount.name = 'monitorMount';
    mount.position.set(0, 0.46, 1.9);
    group.add(mount);
  }
  return group;
}
