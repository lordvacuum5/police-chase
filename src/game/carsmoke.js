// Smoke off badly damaged cars: "just add smoke when cars are damaged, my car, etc. Add smoke, but just make sure it doesn't affect
// performance too much. Just have 2 smoking cars ... maybe not on fire or whatever. Well, maybe not on fire, but 2 smoking cars."
//
// The two worst-hurt cars near the camera, never more: one Points object, SMOKE_PUFFS puffs in all, out of the engine bay. Grey and thin
// from SMOKE_FROM of a car's damage, darker and thicker towards wrecked. A car can ask for it whatever its damage (`v.smoking`: the crash
// scenes in the ambulance's mode, game/servicemode.js).

import * as THREE from 'three';

/** From this much damage a car smokes, 0..1. */
export const SMOKE_FROM = 0.55;
/** At most this many cars at once; puffs in all; only within this of the camera, m. */
const SMOKE_CARS = 2;
const SMOKE_PUFFS = 90;
const SMOKE_NEAR = 170;

export class CarSmoke {
  constructor(game) {
    this.game = game;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SMOKE_PUFFS * 3), 3));
    // With how solid each puff is (the fourth).
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SMOKE_PUFFS * 4), 4));
    geo.setDrawRange(0, 0);
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      map: puffTexture(), size: 2.6, sizeAttenuation: true, transparent: true, opacity: 0.55, depthWrite: false, vertexColors: true,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    game.scene.add(this.points);
    this.puffs = Array.from({ length: SMOKE_PUFFS }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, dark: 0 }));
    this.cars = [];
    this._pick = 0;
  }

  /** The cars that smoke: the worst SMOKE_CARS within SMOKE_NEAR of the camera, chosen again twice a second. */
  _choose() {
    const g = this.game, cam = g.camera;
    if (!cam) { this.cars = []; return; }
    const list = [];
    for (const v of g.vehicles) {
      if (!v || v.removed || v.isAircraft || v.dormant) continue;
      const hurt = v.smoking ? Math.max(0.8, v.damage || 0) : v.disabled ? 1 : v.damage || 0;
      if (hurt < SMOKE_FROM) continue;
      const d = Math.hypot(v.position.x - cam.position.x, v.position.z - cam.position.z);
      if (d > SMOKE_NEAR) continue;
      list.push({ v, hurt, d });
    }
    list.sort((a, b) => b.hurt - a.hurt || a.d - b.d);
    this.cars = list.slice(0, SMOKE_CARS);
  }

  update(dt) {
    if (window.__noCarSmoke) { this.points.geometry.setDrawRange(0, 0); return; }
    this._pick -= dt;
    if (this._pick <= 0) { this._pick = 0.5; this._choose(); }
    // No car smoking and no puff left in the air (most of the time): nothing to do, nothing sent to the graphics card, no draw.
    if (!this.cars.length && !this._alive) { this.points.visible = false; return; }
    // Each car's share of new puffs this frame, thicker the worse it is.
    // Yours less than anybody's: you are looking through it.
    const emit = this.cars.map((c) => ({ c, n: (6 + 16 * Math.min(1, (c.hurt - SMOKE_FROM) / (1 - SMOKE_FROM))) * dt * (c.v === this.game.player ? 0.45 : 1) }));
    const pos = this.points.geometry.attributes.position, col = this.points.geometry.attributes.color;
    let n = 0;
    for (const o of this.puffs) {
      if (o.life > 0) {
        o.life -= dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.vx *= 1 - 0.5 * dt; o.vz *= 1 - 0.5 * dt;
      } else {
        const e = emit.find((x) => x.n > Math.random());
        if (!e) continue;
        e.n -= 1;
        const v = e.c.v, l = v.spec && v.spec.dims ? v.spec.dims.l : 4.4;
        // Out of the bonnet: the front third, a little above the body.
        o.x = v.position.x + v.forward.x * l * 0.32 + (Math.random() - 0.5) * 0.6;
        o.z = v.position.z + v.forward.z * l * 0.32 + (Math.random() - 0.5) * 0.6;
        o.y = v.position.y + 0.7;
        o.vx = (v.linvel ? v.linvel.x * 0.3 : 0) + (Math.random() - 0.5) * 0.5;
        o.vz = (v.linvel ? v.linvel.z * 0.3 : 0) + (Math.random() - 0.5) * 0.5;
        o.vy = 1.4 + Math.random() * 0.9;
        o.max = o.life = 1.8 + Math.random() * 1.4;
        o.dark = Math.min(1, (e.c.hurt - SMOKE_FROM) / (1 - SMOKE_FROM));
        // "Smoke, it seems to obscure my view a bit too much when I'm driving": yours thin, and off to one side of the windscreen.
        o.thin = v === this.game.player && !window.__oldSmoke ? 0.45 : 1;
        if (o.thin < 1) {
          const side = Math.random() < 0.5 ? -1 : 1;
          o.vx += -v.forward.z * side * 1.5;
          o.vz += v.forward.x * side * 1.5;
          o.vy *= 0.75;
        }
      }
      if (o.life <= 0) continue;
      pos.setXYZ(n, o.x, o.y, o.z);
      // Grey to near black with the damage, paler as it thins out.
      const age = 1 - o.life / o.max, k = 0.42 - 0.3 * o.dark + 0.35 * age;
      // Thinned as it comes by the camera: nothing sits across the lens.
      const cam = this.game.camera.position, near = Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z);
      const clear = window.__oldSmoke ? 1 : Math.min(1, Math.max(0.08, (near - 4) / 14));
      col.setXYZW(n, k, k, k * 1.02, (o.thin || 1) * clear);
      n++;
    }
    this._alive = n;
    this.points.visible = n > 0;
    this.points.geometry.setDrawRange(0, n);
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }
}

function puffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
