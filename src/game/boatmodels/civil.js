// The two boats anybody may take: the harbour launch and the speedboat, as models: drawn in code, no model files.
//
// THIS FILE IS A PLACEHOLDER, to be replaced whole by the brief in docs/boat-prompts.md (prompt 2). The rules every model here keeps
// (game/boats.js depends on them):
//
//   * A THREE.Group. Bow towards +Z. The origin is the middle of the hull seen from above; y = 0 is the waterline.
//   * Footprint (SIZE below): the physics body is this box, so the hull fills it and does not overhang it by more than a few cm.
//   * Below the waterline to about -0.7 m; nothing higher than 3.2 m above it: it goes under bridges.
//   * `paint`: the hull colour, a number (0xRRGGBB); several of each are moored at once, in different colours.
//   * castShadow on its meshes. Under 8000 triangles. Textures only from canvases drawn in code.

import * as THREE from 'three';
import { MeshBuilder, shinyVertexMaterial } from '../../util/meshbuild.js';

/** Length (z) and beam (x) of each, m. game/vehicles.js boatSpec reads these for the physics. */
export const SIZE = { launch: { l: 7.2, w: 2.5 }, speedboat: { l: 6.2, w: 2.3 } };

export function launchModel(paint = 0xf1efe8) {
  const b = new MeshBuilder();
  const L = SIZE.launch.l, W = SIZE.launch.w;
  b.addBox(W, 1.1, L - 1.6, 0, -0.2, -0.8, paint, 0);
  b.addTaperedBox(W, 1.1, 1.6, 0, -0.2, L * 0.5 - 0.8, paint, 0.15, 0.6, 0);
  b.addBox(W * 0.98, 0.12, L * 0.95, 0, 0.4, 0, 0xd8d1bf, 0);
  b.addBox(W * 0.72, 1.3, L * 0.32, 0, 1.1, -0.4, 0x2a6f9e, 0);
  b.addBox(W * 0.74, 0.12, L * 0.34, 0, 1.8, -0.4, 0x2b2f33, 0);
  b.addBox(W * 0.7, 0.5, 0.05, 0, 1.25, L * 0.16 - 0.4 + 0.02, 0x1b2733, 0);
  return wrap(b);
}

export function speedboatModel(paint = 0xd8342a) {
  const b = new MeshBuilder();
  const L = SIZE.speedboat.l, W = SIZE.speedboat.w;
  b.addBox(W, 0.9, L * 0.8, 0, -0.15, -L * 0.1, paint, 0);
  b.addTaperedBox(W, 0.9, L * 0.2, 0, -0.15, L * 0.4, paint, 0.2, 0.5, 0);
  b.addBox(W * 0.96, 0.1, L * 0.75, 0, 0.32, -L * 0.1, 0xeeeeee, 0);
  b.addBox(W * 0.8, 0.45, 0.06, 0, 0.6, L * 0.08, 0x1b2733, 0);
  b.addBox(0.6, 0.5, 0.6, 0, 0.6, -L * 0.42, 0x222222, 0);
  return wrap(b);
}

function wrap(b) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(b.build(), shinyVertexMaterial());
  mesh.castShadow = true;
  group.add(mesh);
  return group;
}
