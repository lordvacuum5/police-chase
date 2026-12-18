// The end of the map, shown before you hit it.
//
// "It's hard to see, like, it's hard to know, so you could be in the middle of a pursuit, and then you ram straight into it." The
// wall round every map (world/common.js buildWorldEdge, Saltmouth's own in world/seaside.js) is invisible, and the ground is drawn on
// past it, so nothing said it was there. Now, nearer than SHOW_FROM m to it, a patch of red and white chevrons fades in on it where
// you are heading -- fainter far off, strong close to -- and nearer than SAY_FROM m going towards it, the bottom of the screen says
// so. For every vehicle you can be in, the helicopter and the boats included: the patch is centred at your height. Hitting the wall
// still costs nothing (Vehicle.takeImpact, FlyingHelicopter._moveAndHit). `window.__noEdgeWarn` turns it off.

import * as THREE from 'three';
import { EDGE_FACE } from '../physics/world.js';

/** The patch shows from this far off, m, and is at its strongest here. */
const SHOW_FROM = 110;
const FULL_AT = 12;
const MAX_OPACITY = 0.6;
/** "EDGE OF THE MAP" nearer than this, m, while going towards it faster than SAY_SPEED m/s. */
const SAY_FROM = 70;
const SAY_SPEED = 3;
/** The patch, m: wide and tall enough to read at speed and from the air. */
const PATCH_W = 260;
const PATCH_H = 140;

function chevrons() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  // Red and white bands on the slant.
  for (let k = -8; k < 24; k++) {
    x.fillStyle = k % 2 ? '#ffffff' : '#e3201b';
    x.beginPath();
    const s = k * 32;
    x.moveTo(s, 256); x.lineTo(s + 32, 256); x.lineTo(s + 32 + 128, 0); x.lineTo(s + 128, 0);
    x.closePath();
    x.fill();
  }
  // Faded to nothing at its edges, so it reads as a patch of the wall lit up, not a sheet with corners.
  x.globalCompositeOperation = 'destination-in';
  const g = x.createRadialGradient(256, 128, 30, 256, 128, 250);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.75)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.setTransform(1, 0, 0, 0.5, 0, 64);
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.x = 3;
  return t;
}

export class EdgeWarn {
  constructor(game) {
    this.game = game;
    this.mat = new THREE.MeshBasicMaterial({
      map: chevrons(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(PATCH_W, PATCH_H), this.mat);
    this.mesh.name = 'edge-warning';
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    game.scene.add(this.mesh);
    this._saidAt = 0;
  }

  update() {
    const g = this.game, p = g.player, m = this.mesh;
    if (!p || window.__noEdgeWarn) { m.visible = false; return; }
    const x = p.position.x, z = p.position.z, y = p.position.y;
    // The nearest of the four faces, and how fast you are closing on it.
    const v = p.linvel || { x: 0, z: 0 };
    let best = null;
    for (const [axis, sign] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
      const pos = axis === 'x' ? x : z, gap = EDGE_FACE - sign * pos;
      const closing = sign * (axis === 'x' ? v.x : v.z);
      if (!best || gap < best.gap) best = { axis, sign, gap, closing };
    }
    if (!best || best.gap > SHOW_FROM) { m.visible = false; return; }
    const k = Math.min(1, Math.max(0, (SHOW_FROM - best.gap) / (SHOW_FROM - FULL_AT)));
    m.visible = true;
    this.mat.opacity = MAX_OPACITY * k * k * (3 - 2 * k);
    // On the face, opposite you, at your height (a helicopter sees it where it flies).
    const f = EDGE_FACE - 0.3;
    if (best.axis === 'x') { m.position.set(best.sign * f, y + 10, z); m.rotation.set(0, Math.PI / 2, 0); }
    else { m.position.set(x, y + 10, best.sign * f); m.rotation.set(0, 0, 0); }
    // The chevrons slide along the face slowly, so it reads as a warning and not as scenery.
    this.mat.map.offset.x = (performance.now() / 4000) % 1;
    // Said again every half second while it holds; it goes by itself (Hud.centreLine) once you turn away.
    const now = performance.now();
    if (best.gap < SAY_FROM && best.closing > SAY_SPEED && g.hud && g.hud.centreLine && now - this._saidAt > 500) {
      this._saidAt = now;
      g.hud.centreLine('EDGE OF THE MAP');
    }
  }
}
