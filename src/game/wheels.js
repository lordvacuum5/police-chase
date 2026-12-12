// The wheels every car is drawn on, by style.
//
// One shape for every car's wheels made them all the same, and in the end it still read as a toy: "I didn't see any difference on
// the wheels of the interceptors. They kind of still look kind of bad, and also the fire engines should not have that type of wheels.
// ... You're gonna have custom wheels for each one." So a few styles, each one instanced mesh (the physics spins and steers every
// wheel, and two hundred of them still want to be a handful of draws):
//
//   alloy      everybody else: a silver five-spoke, split spokes dished in towards the hub, a brake disc behind them, five nuts
//   sport      the Interceptor: gloss black, ten thin spokes in pairs, low-profile tyre, drilled disc, chrome lip
//   steel      the ambulance: a painted steel van wheel, tall tyre, eight vents round a raised hub, six nuts and a chrome dome
//   truck      the fire engine's front: polished aluminium, deep dish, ten hand holes, a big hub with ten nuts and a pointed cover
//   truckDual  its back: two tyres side by side, the outer one's dish outward
//
// Every shape is made at the old wheel's size, 0.34 m by 0.26 m, so a car's own wheelRadius and width still scale it the same way.
// One material, which reads how metal and how rough each part is from the shape itself (rubber; bright metal, with the sky's
// reflection on it: game/sky.js sets scene.environment; paint), so a style is one draw. Three materials were three draws a style.

import * as THREE from 'three';

const R = 0.34, W = 0.13;               // radius and half the width the shape is built at
const RUBBER = 0, METAL = 1, PAINT = 2;

/** What each style is made of. `bead`: where the tyre meets the rim, a share of the radius. */
export const WHEEL_STYLES = {
  alloy: { bead: 0.72, tread: 18, depth: 0.012, spokes: 5, twin: false, spokeCol: 0xc9ced4, dish: 0.35, disc: 0x8a8d90, nuts: 5, cap: 0x9aa1a8, lip: 0xdfe3e8 },
  sport: { bead: 0.83, tread: 22, depth: 0.010, spokes: 5, twin: true, spokeCol: 0x15171a, dish: 0.25, disc: 0x8e9195, nuts: 5, cap: 0x202326, lip: 0xe6e9ec, caliper: 0xb3121b },
  steel: { bead: 0.66, tread: 16, depth: 0.016, steel: true, face: 0xd9dcdf, disc: 0x6f7275, nuts: 6, cap: 0xd5d9de, lip: 0xc4c8cc },
  truck: { bead: 0.6, tread: 14, depth: 0.02, truck: true, face: 0xd2d6db, nuts: 10, cap: 0xe4e7ea, lip: 0xe4e7ea },
  // Yours to fit, in the customization menu (game/cosmetics.js, the WHEELS slot): "make it so you can change the wheel, change it
  // how the wheels look." Built like the alloy, in other colours, counts and depths.
  chrome: { bead: 0.74, tread: 18, depth: 0.012, spokes: 5, twin: false, spokeCol: 0xf2f5f8, dish: 0.4, disc: 0x8a8d90, nuts: 5, cap: 0xf2f5f8, lip: 0xf4f6f8 },
  gold: { bead: 0.78, tread: 20, depth: 0.011, spokes: 6, twin: false, spokeCol: 0xc99a2e, dish: 0.3, disc: 0x8a8d90, nuts: 5, cap: 0xd9ad45, lip: 0xe9c56a },
  mesh: { bead: 0.8, tread: 20, depth: 0.011, spokes: 10, twin: true, spokeCol: 0xc4cad1, dish: 0.18, disc: 0x8a8d90, nuts: 5, cap: 0xc4cad1, lip: 0xe6e9ec },
  deepdish: { bead: 0.8, tread: 22, depth: 0.010, spokes: 8, twin: false, spokeCol: 0x1b1d20, dish: 0.6, disc: 0x8e9195, nuts: 5, cap: 0x202326, lip: 0xf4f6f8 },
  truckDual: { bead: 0.6, tread: 14, depth: 0.02, truck: true, dual: true, face: 0xd2d6db, nuts: 10, cap: 0xe4e7ea, lip: 0xe4e7ea },
};

/** Which style a car's front and back wheels are (its spec: wheelStyle, wheelStyleRear), alloy if it does not say. */
export function wheelStyleOf(spec, front) {
  const s = (!front && spec.wheelStyleRear) || spec.wheelStyle;
  return s && WHEEL_STYLES[s] ? s : 'alloy';
}

/** How metal and how rough each part is: [metalness, roughness]. */
const FINISH = [[0, 0.9], [0.7, 0.32], [0.25, 0.4]];

let mat = null;
/** The one material every style is drawn with: a standard material taking its metalness and roughness per vertex (`finish`). */
export function wheelMaterials() {
  if (mat) return mat;
  mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 finish;\nvarying vec2 vFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = finish;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFinish;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vFinish.x;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vFinish.y;');
  };
  mat.customProgramCacheKey = () => 'wheel-finish';
  return mat;
}

const cache = new Map();
/** One style's shape, made once. */
export function wheelGeometry(style = 'alloy') {
  if (!cache.has(style)) cache.set(style, build(WHEEL_STYLES[style] || WHEEL_STYLES.alloy));
  return cache.get(style);
}

// ------------------------------------------------------------------ building

function build(st) {
  const parts = [[], [], []];
  const col = (hex, k = 1) => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };
  /** Coloured per vertex by fn(x, y, z), or per face by fn of its middle with `faces`. */
  const add = (geo, group, fn, faces = false) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv1) g.deleteAttribute('uv1');
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position, c = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (faces) {
        const b = i - (i % 3);
        x = (pos.getX(b) + pos.getX(b + 1) + pos.getX(b + 2)) / 3;
        y = (pos.getY(b) + pos.getY(b + 1) + pos.getY(b + 2)) / 3;
        z = (pos.getZ(b) + pos.getZ(b + 1) + pos.getZ(b + 2)) / 3;
      }
      const v = typeof fn === 'function' ? fn(x, y, z) : fn;
      c[i * 3] = v[0]; c[i * 3 + 1] = v[1]; c[i * 3 + 2] = v[2];
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts[group].push(g);
  };
  /** A shape facing along +X at `x`, `side` +1 or -1 (the wheel is drawn the same from either side of the car). */
  const onFace = (geo, side, x) => { geo.rotateY(side * Math.PI / 2); geo.translate(side * x, 0, 0); return geo; };
  /** Turned to run round the axle (X). */
  const axial = (geo) => { geo.rotateZ(Math.PI / 2); return geo; };

  const bead = st.bead * R;
  const halves = st.dual ? [[-W * 0.5, W * 0.48], [W * 0.5, W * 0.48]] : [[0, W]];
  // ---- the tyre(s): a turned profile, the tread cut into its face
  for (const [cx, hw] of halves) {
    const sw = 1 - st.bead;
    const prof = [
      [st.bead - 0.01, -hw * 0.9], [st.bead + sw * 0.3, -hw * 1.0], [st.bead + sw * 0.72, -hw * 1.02], [0.965, -hw * 0.95],
      [1.0, -hw * 0.78], [1.0, -hw * 0.3], [1.0, hw * 0.3], [1.0, hw * 0.78], [0.965, hw * 0.95],
      [st.bead + sw * 0.72, hw * 1.02], [st.bead + sw * 0.3, hw * 1.0], [st.bead - 0.01, hw * 0.9],
    ].map(([r, y]) => new THREE.Vector2(r * R, y));
    const SEG = st.tread * (st.truck ? 3 : 2);
    const tyre = new THREE.LatheGeometry(prof, SEG);
    // The tread: blocks round the face, a groove down the middle of it.
    const p = tyre.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z);
      if (r < R * 0.995) continue;
      const a = Math.atan2(x, z);
      const block = Math.cos(a * st.tread + (y > 0 ? 0.9 : 0)) > -0.2;
      const groove = Math.abs(y) < hw * 0.12;
      const k = block && !groove ? 1 : 1 - st.depth / R;
      p.setX(i, x * k); p.setZ(i, z * k);
    }
    tyre.computeVertexNormals();
    axial(tyre);
    tyre.translate(cx, 0, 0);
    add(tyre, RUBBER, (x, y, z) => {
      const r = Math.hypot(y, z);
      if (r > R * 0.985) return [0.07, 0.07, 0.075];
      // The sidewall: rubber, a faint lighter band where the lettering would be.
      const k = r > R * (st.bead + (1 - st.bead) * 0.45) && r < R * (st.bead + (1 - st.bead) * 0.6) ? 0.085 : 0.05;
      return [k, k, k * 1.06];
    });
  }
  if (st.dual) {
    // Between the two: the inner rim, dark.
    const gap = axial(new THREE.CylinderGeometry(bead * 0.97, bead * 0.97, W * 0.2, 28, 1, true));
    add(gap, PAINT, col(0x2a2c2f));
  }

  // ---- the faces
  for (const side of [1, -1]) {
    const lipX = W * (st.dual ? 0.97 : 0.97);
    // The rim's lip at the bead, bright.
    const lip = new THREE.TorusGeometry(bead * 0.985, R * 0.022, 3, 32);
    lip.rotateY(Math.PI / 2);
    lip.translate(side * lipX, 0, 0);
    add(lip, METAL, col(st.lip));
    // The barrel inside the rim, and the back of the wheel, dark: what is seen through the spokes.
    const barrel = axial(new THREE.CylinderGeometry(bead * 0.97, bead * 0.97, W * 0.9, 24, 1, true));
    barrel.translate(side * W * 0.5, 0, 0);
    add(barrel, PAINT, col(0x3a3d41));
    add(onFace(new THREE.CircleGeometry(bead * 0.97, 24), side, W * 0.02), PAINT, col(0x1c1e21));

    if (st.truck) truckFace(side);
    else if (st.steel) steelFace(side);
    else alloyFace(side);
  }

  function disc(side, x, drilled) {
    // The brake disc behind the spokes, and its hat. Round, so it may turn with the wheel.
    // Painted, not polished: polished, it took the sky's colour and the whole wheel read as olive.
    const d = drilled ? new THREE.RingGeometry(R * 0.2, bead * 0.78, 48, 3) : new THREE.RingGeometry(R * 0.2, bead * 0.78, 28, 1);
    onFace(d, side, x);
    add(d, PAINT, (px, py, pz) => {
      const r = Math.hypot(py, pz), a = Math.atan2(py, pz);
      if (drilled && r > bead * 0.45 && r < bead * 0.74 && Math.cos(a * 24) > 0.55 && Math.cos(r / bead * 40) > 0.2) return col(0x1a1b1d);
      return col(st.disc, r < bead * 0.4 ? 0.55 : 0.8);
    }, true);
  }

  function nuts(side, x, n, pcd, size, colour) {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const nut = axial(new THREE.CylinderGeometry(size, size, size * 1.4, 6, 1, false));
      nut.translate(side * x, Math.sin(a) * pcd, Math.cos(a) * pcd);
      add(nut, METAL, col(colour));
    }
  }

  function alloyFace(side) {
    disc(side, W * 0.32, st.drilled);
    if (st.caliper && window.__wheelCaliper) {
      // A caliper. It turns with the wheel (one shape for the lot), so it is small and dark-edged; it reads as a flash of red.
      const cal = new THREE.BoxGeometry(W * 0.3, R * 0.16, R * 0.3);
      cal.translate(side * W * 0.42, bead * 0.66, 0);
      add(cal, PAINT, col(st.caliper));
    }
    // The spokes: from the hub out to the lip, narrowing, dished in towards the hub. Twin: two thin ones a little apart.
    const n = st.spokes, twin = st.twin;
    const r0 = R * 0.17, r1 = bead * 0.96;
    for (let k = 0; k < n; k++) {
      for (const off of twin ? [-1, 1] : [0]) {
        const w0 = twin ? R * 0.075 : R * 0.13, w1 = twin ? R * 0.05 : R * 0.075;
        const sh = new THREE.Shape();
        sh.moveTo(-w0 / 2, r0); sh.lineTo(w0 / 2, r0); sh.lineTo(w1 / 2, r1); sh.lineTo(-w1 / 2, r1); sh.closePath();
        const t = W * 0.16;
        const sp = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
        // Extruded along +Z; turned so it stands out along X, in the wheel's plane.
        sp.rotateY(Math.PI / 2);
        // Dished: the hub end further out than the lip end.
        const p = sp.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const r = p.getY(i);
          const dish = (1 - (r - r0) / (r1 - r0)) * W * st.dish;
          p.setX(i, p.getX(i) + W * 0.62 + dish);
          if (twin) p.setZ(i, p.getZ(i) + off * R * 0.055 * (0.5 + 0.5 * (r - r0) / (r1 - r0)));
        }
        sp.computeVertexNormals();
        if (side < 0) sp.scale(-1, 1, 1);
        sp.rotateX((k / n) * Math.PI * 2);
        add(sp, twin ? PAINT : METAL, (x, y, z) => {
          const outer = Math.abs(x) > W * 0.8;
          return col(st.spokeCol, outer ? 1 : 0.78);
        });
      }
    }
    // The centre: a ring for the nuts, the nuts, the cap.
    const hub = axial(new THREE.CylinderGeometry(R * 0.19, R * 0.2, W * 0.2, 24));
    hub.translate(side * W * (0.66 + st.dish), 0, 0);
    add(hub, twin ? PAINT : METAL, col(st.spokeCol, 0.9));
    nuts(side, W * (0.78 + st.dish), st.nuts, R * 0.12, R * 0.022, 0xd0d4d8);
    const cap = axial(new THREE.CylinderGeometry(R * 0.07, R * 0.08, W * 0.14, 20));
    cap.translate(side * W * (0.8 + st.dish), 0, 0);
    add(cap, METAL, col(st.cap === 0x202326 ? 0xd8dce0 : st.cap));
  }

  function steelFace(side) {
    disc(side, W * 0.2, false);
    // The pressed disc, painted, with a raised ring and eight vents.
    const face = new THREE.RingGeometry(R * 0.16, bead * 0.97, 48, 4);
    onFace(face, side, W * 0.64);
    // Pressed: the ring between the vents and the hub stands out.
    const p = face.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getY(i), p.getZ(i)) / bead;
      const raise = r < 0.5 ? W * 0.12 : r < 0.62 ? W * 0.12 * (0.62 - r) / 0.12 : 0;
      p.setX(i, p.getX(i) + side * raise);
    }
    face.computeVertexNormals();
    add(face, PAINT, col(st.face));
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      const hole = new THREE.CircleGeometry(R * 0.055, 14);
      hole.scale(1, 1.5, 1);
      hole.rotateZ(-a);
      onFace(hole, side, W * 0.655);
      hole.translate(0, Math.sin(a) * bead * 0.76, Math.cos(a) * bead * 0.76);
      add(hole, PAINT, col(0x15171a));
    }
    nuts(side, W * 0.8, st.nuts, R * 0.13, R * 0.024, 0xbfc4c9);
    // The chrome dome.
    const dome = new THREE.SphereGeometry(R * 0.1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.rotateZ(-side * Math.PI / 2);
    dome.translate(side * W * 0.78, 0, 0);
    add(dome, METAL, col(st.cap));
  }

  function truckFace(side) {
    // The dish: polished, from the lip in to the hub face, deep.
    const x0 = W * 0.95, x1 = W * 0.18;
    const prof = [[bead * 0.97, x0], [bead * 0.9, x0 - W * 0.06], [bead * 0.58, x1 + W * 0.05], [bead * 0.52, x1]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const dish = new THREE.LatheGeometry(prof, 40);
    // Lathe runs round Y with the profile's y along it: turned to the axle, and mirrored for the other side.
    dish.rotateZ(-Math.PI / 2);
    if (side < 0) dish.scale(-1, 1, 1);
    add(dish, METAL, col(st.face));
    // The hub face, with ten hand holes round it.
    const face = new THREE.RingGeometry(R * 0.2, bead * 0.53, 40, 2);
    onFace(face, side, x1);
    add(face, METAL, col(st.face, 0.92));
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      const hole = new THREE.CircleGeometry(R * 0.045, 12);
      hole.scale(1, 1.6, 1);
      hole.rotateZ(-a);
      onFace(hole, side, x1 + W * 0.01);
      hole.translate(0, Math.sin(a) * bead * 0.42, Math.cos(a) * bead * 0.42);
      add(hole, PAINT, col(0x121416));
    }
    // The hub, its ten nuts, and the cover over the end of the axle.
    const hub = axial(new THREE.CylinderGeometry(R * 0.19, R * 0.21, W * 0.4, 24));
    hub.translate(side * (x1 + W * 0.2), 0, 0);
    add(hub, PAINT, col(0x2b2e32));
    nuts(side, x1 + W * 0.12, st.nuts, R * 0.155, R * 0.022, 0xe0e3e6);
    const cover = new THREE.ConeGeometry(R * 0.13, W * 0.55, 20);
    cover.rotateZ(-side * Math.PI / 2);
    cover.translate(side * (x1 + W * 0.62), 0, 0);
    add(cover, METAL, col(st.cap));
  }

  // ---- one geometry, each part's finish on its vertices
  const out = new THREE.BufferGeometry();
  const arrays = { position: [], normal: [], color: [], finish: [] };
  for (let gi = 0; gi < 3; gi++) {
    for (const g of parts[gi]) {
      for (const name of ['position', 'normal', 'color']) arrays[name].push(g.attributes[name].array);
      const f = new Float32Array(g.attributes.position.count * 2);
      for (let i = 0; i < f.length; i += 2) { f[i] = FINISH[gi][0]; f[i + 1] = FINISH[gi][1]; }
      arrays.finish.push(f);
    }
  }
  for (const name of ['position', 'normal', 'color', 'finish']) {
    const n = arrays[name].reduce((s, a) => s + a.length, 0);
    const arr = new Float32Array(n);
    let o = 0;
    for (const a of arrays[name]) { arr.set(a, o); o += a.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, name === 'finish' ? 2 : 3));
  }
  out.computeBoundingSphere();
  return out;
}

/**
 * The wheels of every car, one instanced mesh a style, `cap` wheels each. begin() every frame, add() each wheel, end(). The alloy
 * mesh is `main`, which the parked cars, the far-off cars and the garage borrow the shape of.
 */
export class WheelPool {
  constructor(scene, cap) {
    this.scene = scene;
    this.meshes = new Map();
    this.counts = new Map();
    this.grow(cap);
  }

  grow(cap) {
    this.cap = cap;
    for (const style of Object.keys(WHEEL_STYLES)) {
      const old = this.meshes.get(style);
      if (old) { this.scene.remove(old); old.dispose(); }
      const m = new THREE.InstancedMesh(wheelGeometry(style), wheelMaterials(), cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      this.scene.add(m);
      this.meshes.set(style, m);
    }
    this.main = this.meshes.get('alloy');
  }

  begin() { for (const s of this.meshes.keys()) this.counts.set(s, 0); }

  add(style, matrix) {
    const n = this.counts.get(style) || 0;
    if (n >= this.cap) return;
    this.meshes.get(style).setMatrixAt(n, matrix);
    this.counts.set(style, n + 1);
  }

  end() {
    for (const [s, m] of this.meshes) {
      m.count = this.counts.get(s) || 0;
      // None of a style about (no fire engine near): not drawn at all. An instanced mesh of none is still a draw.
      m.visible = m.count > 0;
      if (m.count) m.instanceMatrix.needsUpdate = true;
    }
  }
}
