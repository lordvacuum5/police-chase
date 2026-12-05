// Time of day and weather: night, rain, and snow.
//
// Chosen on the menu and fixed for the drive. Neither is decoration only.
//
//   night   dark sky and short fog; moonlight instead of sun; a real headlight
//           beam from your car, and every car's lamps and every street lamp
//           glowing; the police lights much brighter, and so much easier to
//           see coming -- as they are for real
//   rain    falling rain round the camera, a grey sky and closer fog, darker
//           wet roads, the sound of it, and 20% less grip for every car on
//           every surface, which the police drivers plan for as well
//   snow    "the entire ground is white, some of the trees are kind of covered, and it's snowing with snowflakes.
//           Also make the ground a bit more slippery." Everything facing up whitened (the ground nearly all of it;
//           the tops of trees, hedges, roofs and walls some), flakes drifting down round the camera, an overcast sky,
//           and 35% less grip (rain's is 20%). Roads stay clear. Not in multiplayer: the server knows only rain, so
//           a snowy game is a rainy one there, the same grip for everybody (net/session.js)
//
// Everything that glows is additive points or instanced quads: one draw per
// kind of light however many there are, because a real light per street lamp
// would be hundreds of lights and no phone would draw it.

import * as THREE from 'three';
import { Sky } from './sky.js';

const KEY = 'pc.conditions';

export function chosenConditions() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { night: !!c.night, rain: !!c.rain && !c.snow, snow: !!c.snow };
  } catch (e) {
    return { night: false, rain: false, snow: false };
  }
}

export function setConditions(c) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ night: !!c.night, rain: !!c.rain && !c.snow, snow: !!c.snow }));
  } catch (e) { /* blocked */ }
}

/** Grip in the wet, as a fraction of dry. */
const WET_GRIP = 0.8;
/** And on snow. */
const SNOW_GRIP = 0.65;
const SNOW_FLAKES = 3200;
const SNOW_BOX = { x: 60, y: 30, z: 60 };
/** Lambert surfaces not snowed on: the roads are cleared, and windows and markings are lights or paint. */
const NO_SNOW = new Set(['roads', 'markings', 'road-wear', 'windows', 'sky', 'shortcuts']);
/** How white, and from how flat: the ground (by name), and everything else facing up. */
const SNOW_GROUND = { amount: 0.9, from: 0.45, to: 0.8 };
const SNOW_TOPS = { amount: 0.8, from: 0.55, to: 0.9 };
const SNOW_GROUNDS = new Set(['terrain', 'terrain-edge', 'yards', 'verges', 'grass', 'ground', 'fields']);
/** Trees and hedges: their leaves are steep, so a gentler cut and less of it -- "some of the trees are kind of covered". */
const SNOW_LEAVES = { amount: 0.55, from: 0.2, to: 0.8 };
const SNOW_PLANTS = new Set(['trees', 'hedges', 'woods', 'forest']);

const RAIN_DROPS = 2600;
/** Cars given head and tail lamps at night, nearest the camera first. */
const CAR_LAMPS = 120;
/** Street lamps' wide faint bloom at night, m across. */
const BLOOM_SIZE = 12;
const RAIN_BOX = { x: 70, y: 36, z: 70 };

export class Weather {
  constructor(game, conditions = chosenConditions()) {
    this.game = game;
    this.night = conditions.night;
    this.snow = !!conditions.snow;
    this.rain = !!conditions.rain && !this.snow;
    this.lampGlows = null;
    this.carGlows = null;
    this.rainMesh = null;
    this.headlight = null;
    this._apply();
  }

  _apply() {
    const g = this.game;
    const { scene } = g;
    const hemi = scene.children.find((o) => o.isHemisphereLight);

    let sky = 0x8ea6bf, near = 200, far = 880, hemiI = 1.25, sunI = 1.75, sunCol = 0xfff4e2;
    if (this.rain) { sky = 0x6d7782; near = 70; far = 520; hemiI = 0.95; sunI = 0.55; }
    if (this.snow) { sky = 0xb9c2cc; near = 60; far = 460; hemiI = 1.15; sunI = 0.6; }
    if (this.night) {
      sky = this.rain ? 0x070a10 : 0x0a1222;
      near = this.rain ? 30 : 60; far = this.rain ? 360 : 520;
      hemiI = 0.42; sunI = 0.32; sunCol = 0x9fb6ff;
    }
    // The sky (game/sky.js), and the light and haze to match what it draws: the fog is the colour of its
    // horizon, the sun and the fill from the sky its colours. Without it (window.__flatSky), as before.
    // Snow's sky is rain's overcast.
    this.sky = new Sky(scene, { night: this.night, rain: this.rain || this.snow });
    const lit = window.__flatSky ? null : this.sky.lighting;
    if (lit) sky = lit.fog;
    scene.background = new THREE.Color(sky);
    scene.fog.color.setHex(sky);
    scene.fog.near = near;
    scene.fog.far = far;
    if (hemi) {
      hemi.intensity = hemiI;
      if (this.night) { hemi.color.setHex(0x7d8fb8); hemi.groundColor.setHex(0x1c2230); }
      if (lit) { hemi.intensity = lit.hemiI; hemi.color.setHex(lit.sky); hemi.groundColor.setHex(lit.ground); }
    }
    g.sun.intensity = lit ? lit.sunI : sunI;
    g.sun.color.setHex(lit ? lit.sun : sunCol);

    // Lit windows (world/windows.js), on at night.
    scene.traverse((o) => { if (o.userData && o.userData.setNight) o.userData.setNight(this.night); });

    // Wet: less grip for everyone, and darker, glossier-looking roads.
    g.sim.wetGrip = this.rain ? WET_GRIP : this.snow ? SNOW_GRIP : 1;
    if (this.snow) {
      this._snowOver(scene);
      this._buildSnow();
      // The ground lit from below by the snow, as it is.
      if (hemi) hemi.groundColor.lerp(new THREE.Color(this.night ? 0x5a6274 : 0xdfe6ee), 0.6);
    }
    if (this.rain) {
      const roads = scene.getObjectByName('roads');
      if (roads && roads.material && roads.material.color) roads.material.color.setScalar(0.72);
      const kerbs = scene.getObjectByName('pavements');
      if (kerbs && kerbs.material && kerbs.material.color) kerbs.material.color.setScalar(0.82);
      this._buildRain();
    }

    if (this.night) {
      g.lights.setGlow(1.0, 5.5);
      this._buildHeadlight();
      this._buildCarGlows();
    } else {
      g.lights.setGlow(this.rain || this.snow ? 0.85 : 0.6, this.rain || this.snow ? 3.2 : 2.4);
    }
  }

  /** Street lamps come on. Called once the props exist. */
  lightStreets(props) {
    if (!this.night || !props) return;
    const entry = props.byKind.get('lamp');
    if (!entry) return;
    const lamps = entry.list;
    this._lamps = lamps;
    const n = lamps.length;

    // A halo at each lantern...
    const pos = new Float32Array(n * 3);
    lamps.forEach((p, i) => this._lanternOf(p, pos, i));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const glow = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xffd59a, map: softSpot(), size: 3.4, sizeAttenuation: true, transparent: true,
      opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    glow.frustumCulled = false;
    this.game.scene.add(glow);
    // And a wide faint bloom round it, the glow a lamp has in damp night air: "night glow". The same
    // points, drawn again bigger and fainter -- a bloom without the full-screen pass a real one needs.
    const bloom = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xffc98a, map: softSpot(), size: BLOOM_SIZE, sizeAttenuation: true, transparent: true,
      opacity: this.rain ? 0.34 : 0.22, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    bloom.frustumCulled = false;
    bloom.name = 'lamp-bloom';
    this.game.scene.add(bloom);

    // ...and a pool of light on the ground under it.
    const pool = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xffc98a, map: softSpot(), transparent: true, opacity: 0.32,
        depthWrite: false, blending: THREE.AdditiveBlending,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      }),
      n,
    );
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(14, 1, 14);
    const v = new THREE.Vector3();
    lamps.forEach((p, i) => {
      v.set(pos[i * 3], (p.base || 0) + 0.05, pos[i * 3 + 2]);
      m.compose(v, q, s);
      pool.setMatrixAt(i, m);
    });
    pool.frustumCulled = false;
    this.game.scene.add(pool);
    this.lampGlows = { glow, pool, pos, down: new Uint8Array(n) };
  }

  _lanternOf(p, out, i) {
    const h = p.def.height;
    out[i * 3] = p.x + Math.sin(p.rot) * 0.86;
    out[i * 3 + 1] = (p.base || 0) + h - 0.34;
    out[i * 3 + 2] = p.z + Math.cos(p.rot) * 0.86;
  }

  _buildHeadlight() {
    const g = this.game;
    const spot = new THREE.SpotLight(0xfff2d8, 70, 120, 0.5, 0.55, 1);
    spot.castShadow = false;
    const target = new THREE.Object3D();
    g.scene.add(spot);
    g.scene.add(target);
    spot.target = target;
    this.headlight = { spot, target };
  }

  /** Head and tail lamp halos for every car on the road. */
  _buildCarGlows() {
    const mk = (colour, size, cap) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cap * 3), 3));
      geo.setDrawRange(0, 0);
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({
        color: colour, map: softSpot(), size, sizeAttenuation: true, transparent: true,
        opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      pts.frustumCulled = false;
      this.game.scene.add(pts);
      return pts;
    };
    this.carGlows = { head: mk(0xfff0cf, 1.6, CAR_LAMPS * 2), tail: mk(0xff2a1a, 0.9, CAR_LAMPS * 2) };
  }

  _buildRain() {
    const pos = new Float32Array(RAIN_DROPS * 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({
      color: this.night ? 0x7c8aa0 : 0xc4ced8, transparent: true, opacity: this.night ? 0.35 : 0.42,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    this.game.scene.add(lines);
    this.drops = new Float32Array(RAIN_DROPS * 3);
    for (let i = 0; i < RAIN_DROPS; i++) {
      this.drops[i * 3] = (Math.random() - 0.5) * RAIN_BOX.x;
      this.drops[i * 3 + 1] = Math.random() * RAIN_BOX.y;
      this.drops[i * 3 + 2] = (Math.random() - 0.5) * RAIN_BOX.z;
    }
    this.rainMesh = lines;
  }

  /**
   * White on everything that faces up: a change to each Lambert material's shader, by how much its surface points at
   * the sky (the world normal's y, instancing included), so the ground goes white, the tops of trees and hedges and
   * roofs go white, and the sides stay as they were. One recompile per material, at load.
   */
  _snowOver(scene) {
    const done = new Set();
    const night = this.night;
    scene.traverse((o) => {
      if (!o.isMesh) return;
      let ground = false, plant = false, skip = false;
      for (let x = o, k = 0; x && k < 4; x = x.parent, k++) {
        if (NO_SNOW.has(x.name)) skip = true;
        if (SNOW_GROUNDS.has(x.name)) ground = true;
        if (SNOW_PLANTS.has(x.name)) plant = true;
      }
      if (skip) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m || m.type !== 'MeshLambertMaterial' || done.has(m)) continue;
        done.add(m);
        const c = ground ? SNOW_GROUND : plant ? SNOW_LEAVES : SNOW_TOPS;
        const prev = m.onBeforeCompile;
        m.onBeforeCompile = (sh, r) => {
          if (prev) prev.call(m, sh, r);
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nvarying float vSnowUp;')
            .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
              vec3 snowN = objectNormal;
              #ifdef USE_INSTANCING
                snowN = mat3(instanceMatrix) * snowN;
              #endif
              vSnowUp = normalize(mat3(modelMatrix) * snowN).y;`);
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying float vSnowUp;')
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
              {
                float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
                vec3 snowC = vec3(${night ? '0.62, 0.66, 0.74' : '0.9, 0.93, 0.97'}) * (0.93 + 0.14 * lum);
                diffuseColor.rgb = mix(diffuseColor.rgb, snowC,
                  ${c.amount.toFixed(2)} * smoothstep(${c.from.toFixed(2)}, ${c.to.toFixed(2)}, vSnowUp));
              }`);
        };
        const key = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : null;
        m.customProgramCacheKey = () => `${key ? key() : ''}snow${ground ? 'g' : plant ? 'p' : 't'}${night ? 'n' : ''}`;
        m.needsUpdate = true;
      }
    });
  }

  _buildSnow() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SNOW_FLAKES * 3), 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      color: this.night ? 0xb8c2d4 : 0xffffff, map: softSpot(), size: 0.22, sizeAttenuation: true,
      transparent: true, opacity: 0.95, depthWrite: false,
    }));
    pts.frustumCulled = false;
    this.game.scene.add(pts);
    this.flakes = new Float32Array(SNOW_FLAKES * 4);
    for (let i = 0; i < SNOW_FLAKES; i++) {
      this.flakes[i * 4] = (Math.random() - 0.5) * SNOW_BOX.x;
      this.flakes[i * 4 + 1] = Math.random() * SNOW_BOX.y;
      this.flakes[i * 4 + 2] = (Math.random() - 0.5) * SNOW_BOX.z;
      this.flakes[i * 4 + 3] = Math.random() * 6.28;
    }
    this.snowMesh = pts;
    this._snowT = 0;
  }

  update(dt) {
    const g = this.game;
    const cam = g.camera;

    if (this.snowMesh) {
      // As the rain: world-fixed flakes in a box that travels with the camera, slower, and swaying as they fall.
      const d = this.flakes;
      const pos = this.snowMesh.geometry.attributes.position.array;
      this._snowT += dt;
      const t = this._snowT, fall = 1.6 * dt;
      const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
      const hx = SNOW_BOX.x * 0.5, hz = SNOW_BOX.z * 0.5;
      for (let i = 0; i < SNOW_FLAKES; i++) {
        const ph = d[i * 4 + 3];
        let x = d[i * 4] + Math.sin(t * 0.9 + ph) * 0.6 * dt + 0.4 * dt, y = d[i * 4 + 1] - fall * (0.8 + 0.4 * ((ph * 7) % 1));
        let z = d[i * 4 + 2] + Math.cos(t * 0.7 + ph) * 0.5 * dt;
        if (y < 0) y += SNOW_BOX.y;
        x = cx - hx + ((((x - (cx - hx)) % SNOW_BOX.x) + SNOW_BOX.x) % SNOW_BOX.x);
        z = cz - hz + ((((z - (cz - hz)) % SNOW_BOX.z) + SNOW_BOX.z) % SNOW_BOX.z);
        d[i * 4] = x; d[i * 4 + 1] = y; d[i * 4 + 2] = z;
        pos[i * 3] = x; pos[i * 3 + 1] = cy - SNOW_BOX.y * 0.5 + y; pos[i * 3 + 2] = z;
      }
      this.snowMesh.geometry.attributes.position.needsUpdate = true;
    }

    if (this.rainMesh) {
      // Drops live in a box that travels with the camera, wrapped at its
      // edges, so there is always rain in shot however fast you drive.
      const d = this.drops;
      const pos = this.rainMesh.geometry.attributes.position.array;
      const fall = 19 * dt, driftX = 2.5 * dt;
      const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
      const hx = RAIN_BOX.x * 0.5, hz = RAIN_BOX.z * 0.5;
      for (let i = 0; i < RAIN_DROPS; i++) {
        let x = d[i * 3] + driftX, y = d[i * 3 + 1] - fall, z = d[i * 3 + 2];
        if (y < 0) y += RAIN_BOX.y;
        // World-fixed drops, wrapped into a box round the camera: they fall
        // straight down past you rather than travelling with the car.
        x = cx - hx + ((((x - (cx - hx)) % RAIN_BOX.x) + RAIN_BOX.x) % RAIN_BOX.x);
        z = cz - hz + ((((z - (cz - hz)) % RAIN_BOX.z) + RAIN_BOX.z) % RAIN_BOX.z);
        d[i * 3] = x; d[i * 3 + 1] = y; d[i * 3 + 2] = z;
        const wy = cy - RAIN_BOX.y * 0.5 + y;
        const o = i * 6;
        pos[o] = x; pos[o + 1] = wy; pos[o + 2] = z;
        pos[o + 3] = x - 0.07; pos[o + 4] = wy + 0.75; pos[o + 5] = z;
      }
      this.rainMesh.geometry.attributes.position.needsUpdate = true;
    }

    if (this.headlight) {
      const p = g.player;
      const f = p.forward;
      const { spot, target } = this.headlight;
      spot.position.set(p.position.x + f.x * 2.0, p.position.y + 0.35, p.position.z + f.z * 2.0);
      target.position.set(p.position.x + f.x * 30, p.position.y - 1.2, p.position.z + f.z * 30);
      target.updateMatrixWorld();
    }

    if (this.carGlows) {
      const head = this.carGlows.head.geometry.attributes.position;
      const tail = this.carGlows.tail.geometry.attributes.position;
      let nh = 0, nt = 0;
      const v = new THREE.Vector3();
      // Nearest the camera first. It went down g.vehicles in order and stopped at 31 cars, and with forty police about the
      // cars passing you were the ones left dark: "the civilian cars, like when they actually come close to you, do they still
      // have their lights on? Because they need lights on in the dark". On the city at five stars, 8 of the 19 cars within
      // 150 m had none.
      const cam = g.camera.position, near = this._near || (this._near = []);
      near.length = 0;
      for (const car of g.vehicles) if (!car.disabled) near.push(car);
      near.sort((a, b) => a.position.distanceToSquared(cam) - b.position.distanceToSquared(cam));
      if (near.length > CAR_LAMPS) near.length = CAR_LAMPS;
      for (const car of near) {
        const lamps = lampsOf(car);
        for (const [x, y, z, rear] of lamps) {
          v.set(x, y, z).applyMatrix4(car.view.matrixWorld);
          if (rear) tail.setXYZ(nt++, v.x, v.y, v.z);
          else head.setXYZ(nh++, v.x, v.y, v.z);
        }
      }
      this.carGlows.head.geometry.setDrawRange(0, nh);
      this.carGlows.tail.geometry.setDrawRange(0, nt);
      head.needsUpdate = true;
      tail.needsUpdate = true;
    }

    // A lamp post that has been knocked over goes out.
    if (this.lampGlows && this._lamps) {
      const L = this.lampGlows;
      let changed = false;
      const m = new THREE.Matrix4();
      for (let i = 0; i < this._lamps.length; i++) {
        const down = this._lamps[i].down ? 1 : 0;
        if (down === L.down[i]) continue;
        L.down[i] = down;
        changed = true;
        L.pos[i * 3 + 1] = down ? -1000 : (this._lamps[i].base || 0) + this._lamps[i].def.height - 0.34;
        m.makeScale(down ? 0 : 14, 1, down ? 0 : 14);
        m.setPosition(L.pos[i * 3], (this._lamps[i].base || 0) + 0.05, L.pos[i * 3 + 2]);
        L.pool.setMatrixAt(i, m);
      }
      if (changed) {
        L.glow.geometry.attributes.position.needsUpdate = true;
        L.pool.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** How much brighter a light should be drawn, for things that draw their own. */
  get lightBoost() { return this.night ? 2.2 : this.rain || this.snow ? 1.3 : 1; }
}

/**
 * Where a car's lamps are, in body space: two head, two tail. Worked out once
 * per body from its geometry's bounds -- the bodies are all different shapes
 * and none of them record where they put their lamps.
 */
function lampsOf(car) {
  const view = car.view;
  if (!view) return [];
  if (view.userData.lampGlow) return view.userData.lampGlow;
  // The bounds in the view's own space. The view was one mesh once; every car is an imported model in a group now, which has
  // no geometry of its own, and this returned no lamps at all -- no car had head or tail lamps at night.
  let b;
  if (view.geometry) {
    if (!view.geometry.boundingBox) view.geometry.computeBoundingBox();
    b = view.geometry.boundingBox;
  } else {
    view.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(view.matrixWorld).invert(), m = new THREE.Matrix4(), part = new THREE.Box3();
    b = new THREE.Box3();
    view.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      part.copy(o.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
      b.union(part);
    });
    if (b.isEmpty()) return [];
  }
  const h = b.max.y - b.min.y;
  const yHead = b.min.y + h * (car.spec.body === 'van' || car.spec.body === 'suv' || car.spec.body === 'offroad' ? 0.30 : 0.32);
  const xs = (b.max.x - b.min.x) * 0.5 * 0.66;
  const zf = b.max.z - 0.02, zr = b.min.z + 0.02;
  const list = [
    [xs, yHead, zf, false], [-xs, yHead, zf, false],
    [xs * 1.1, yHead + h * 0.06, zr, true], [-xs * 1.1, yHead + h * 0.06, zr, true],
  ];
  view.userData.lampGlow = list;
  return list;
}

let spotTex = null;
function softSpot() {
  if (spotTex) return spotTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  spotTex = new THREE.CanvasTexture(c);
  return spotTex;
}
