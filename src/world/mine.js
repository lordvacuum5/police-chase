// The old mine under the Black Carn: "a shaft mining thing ... not that near the tunnel of the train ... somewhere near the bottom of
// [the mountain]. I want there to be a shaft going down with a little danger sort of symbol, really tight, barely lit. And just have
// a massive tunnel system underneath the mountain almost ... and have multiple openings."
//
// Three mouths -- two at the west foot, one on the Kilnworth side -- runs that drop from them into the dark, a loop between two
// caverns and a dead end. Dug as the road's and the railway's tunnels are (world/seaside.js): the ground the cars are on cut down to
// the mine's floor, the mountain still drawn and solid over it (addLid). Each run is one straight piece here, so walls are left out
// wherever another run's inside is: that is all a junction is.

import * as THREE from 'three';
import { GROUP, addStaticBox } from '../physics/world.js';
import { clamp, lerp } from '../util/math.js';

/** A run's walls out from its middle and its roof over the floor, m; a cavern's. Tight: a car is 2 wide. */
const HALF = 2.7, ROOF = 4.2, CAVE = 11, CAVE_ROOF = 6;
/** The ground cut this much wider than the walls: the grid is 4 m, and a cell's diagonal keeps its slopes behind them. */
const CUT = 5.8;
/** Wall pieces and the lamps, m apart. */
const PIECE = 1.5, LAMPS = 27;

/** The nodes: [x, z, floor]. Mouths first. */
const N = {
  a: [-250, -560, 71], b: [-250, -745, 72], c: [515, -545, 86],
  a1: [-175, -566, 66], b1: [-172, -738, 66], c1: [430, -545, 79],
  h: [-60, -630, 56], k: [170, -660, 60],
  n1: [30, -575, 58], n2: [105, -630, 60],
  s1: [-20, -715, 55], s2: [85, -735, 57],
  e1: [265, -640, 66], e2: [350, -565, 73],
  d1: [200, -765, 56], d2: [165, -835, 54],
  a2: [-110, -600, 61], b2: [-108, -685, 61],
};
/** The runs: [from, to], and a cavern where it says. */
const RUNS = [
  ['a', 'a1'], ['a1', 'a2'], ['a2', 'h'], ['b', 'b1'], ['b1', 'b2'], ['b2', 'h'],
  ['h', 'n1'], ['n1', 'n2'], ['n2', 'k'], ['b2', 's1'], ['s1', 's2'], ['s2', 'k'],
  ['k', 'e1'], ['e1', 'e2'], ['e2', 'c1'], ['c1', 'c'], ['s2', 'd1'], ['d1', 'd2'],
];
const CAVES = [['h', 24], ['k', 24], ['d2', 12]];
const MOUTHS = ['a', 'b', 'c'];

class Run {
  constructor(p, q, y0, y1, { half = HALF, roof = ROOF, mouth = false, index = 0 } = {}) {
    this.kind = 'mine';
    this.pts = [p, q]; this.ys = [y0, y1]; this.half = half; this.roof = roof; this.slot = half + CUT; this.mouth = mouth; this.index = index;
    this.len = Math.hypot(q.x - p.x, q.z - p.z);
    this.d = { x: (q.x - p.x) / this.len, z: (q.z - p.z) / this.len };
    this.box = { x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), z0: Math.min(p.z, q.z), z1: Math.max(p.z, q.z) };
    this.keep = new Map();
    /** Level for this far at each end, m: every join is flat, a cavern's to its walls (planMine). */
    this.flat = [0, 0];
    /** Where the mountain closes over it, m along from the mouth (carve). */
    this.covered = 0;
  }

  near(x, z) {
    const [a] = this.pts, raw = (x - a.x) * this.d.x + (z - a.z) * this.d.z, s = clamp(raw, 0, this.len);
    const d = Math.hypot(a.x + this.d.x * s - x, a.z + this.d.z * s - z);
    return { d, y: this.floorAt(s), s, end: raw < 0 || raw > this.len };
  }

  floorAt(s) {
    const [e0, e1] = this.flat;
    return lerp(this.ys[0], this.ys[1], clamp((s - e0) / Math.max(1, this.len - e0 - e1), 0, 1));
  }

  contains(x, z, r) {
    const B = this.box;
    if (x < B.x0 - r || x > B.x1 + r || z < B.z0 - r || z > B.z1 + r) return false;
    const q = this.near(x, z);
    return !q.end && q.d <= r;
  }

  /** How dark the camera is in it (TunnelDark): all the way, but for the mouth's first few metres. */
  depth(q) { return this.mouth ? clamp((q.s - this.covered) / 16, 0, 1) : 1; }

  carve(hgrid, mark) {
    const { n, half, step, H } = hgrid, m = this.slot, B = this.box;
    const orig = hgrid.__preMine || (hgrid.__preMine = Float32Array.from(H));
    const [a] = this.pts;
    // A mouth is at the ground's own level; and where the hill is high enough over the floor to roof it.
    if (this.mouth) {
      this.ys[0] = hgrid.at(a.x, a.z);
      let s = 0;
      while (s < this.len && hgrid.at(a.x + this.d.x * s, a.z + this.d.z * s) < this.floorAt(s) + this.roof + 1.5) s += 2;
      this.covered = s;
    }
    const i0 = Math.max(0, Math.floor((B.x0 - m + half) / step)), i1 = Math.min(n - 1, Math.ceil((B.x1 + m + half) / step));
    const j0 = Math.max(0, Math.floor((B.z0 - m + half) / step)), j1 = Math.min(n - 1, Math.ceil((B.z1 + m + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = i * step - half, z = j * step - half, q = this.near(x, z), k = j * n + i;
        if (q.d > m) continue;
        const roofed = orig[k] > q.y + this.roof + 1.2 && !(this.mouth && q.s < this.covered);
        if (roofed) {
          this.keep.set(k, Math.max(orig[k], q.y + this.roof + 1.5));
          H[k] = q.y;
          mark[k] = 1;
        } else {
          // The open cutting up to the mouth: cut down, never built up.
          H[k] = Math.min(H[k], q.y);
          if (mark[k] !== 1) mark[k] = 2;
        }
      }
    }
  }

  /** Is (x, z) inside another run, by this much? */
  static inside(runs, me, x, z, by) {
    let found = null;
    for (const r of runs) if (r !== me && r.near(x, z).d < r.half - by && (!found || r.roof > found.roof)) found = r;
    return found;
  }

  build(world, visual, runs) {
    const pos = [], col = [], c = new THREE.Color(), [a] = this.pts, { x: dx, z: dz } = this.d;
    const at = (s, o, h) => {
      const y = this.floorAt(s);
      return [a.x + dx * s - dz * o, y + h, a.z + dz * s + dx * o];
    };
    // Barely lit: a bulb every LAMPS m, and near black between.
    const light = (s) => {
      const f = (((s + this.index * 11) % LAMPS) + LAMPS) % LAMPS, d = Math.min(f, LAMPS - f);
      return 0.11 + 0.8 * Math.exp(-((d / 5) ** 2));
    };
    const quad = (p0, p1, p2, p3, hex, k) => {
      c.setHex(hex).multiplyScalar(k);
      for (const p of [p0, p1, p2, p2, p1, p3]) { pos.push(...p); col.push(c.r, c.g, c.b); }
    };
    const box = (s, o, h, w, hh, d, hex, k) => {
      const g = new THREE.BoxGeometry(w, hh, d).toNonIndexed();
      g.rotateY(Math.atan2(dx, dz));
      const p = at(s, o, h);
      g.translate(p[0], p[1], p[2]);
      const v = g.attributes.position.array;
      c.setHex(hex).multiplyScalar(k);
      for (let i = 0; i < v.length; i += 3) { pos.push(v[i], v[i + 1], v[i + 2]); col.push(c.r, c.g, c.b); }
    };
    const W = this.half, R = this.roof, rot = Math.atan2(dx, dz);
    // A cavern's and a run's roofs and floors a whisker apart, or they flicker where they cross.
    const lift = (this.index % 9) * 0.006;
    const start = this.mouth ? this.covered : 0;
    // Rough rock: each ring of the walls in and out a little, the same every time.
    const rough = (s, side) => Math.sin(s * 1.7 + side * 2 + this.index) * 0.12 + Math.sin(s * 0.63 + this.index * 3) * 0.1;
    const pieces = Math.max(1, Math.ceil(this.len / PIECE)), L = this.len / pieces;
    for (let m = 0; m < pieces; m++) {
      const s0 = m * L, s1 = s0 + L, sm = (s0 + s1) / 2, k = light(sm);
      quad(at(s0, -W - 0.35, 0.04 + lift), at(s1, -W - 0.35, 0.04 + lift), at(s0, W + 0.35, 0.04 + lift), at(s1, W + 0.35, 0.04 + lift), 0x4a3c2e, k);
      if (s1 <= start) continue;
      for (const side of [-1, 1]) {
        // Half a metre at a time where another run comes through, so the opening is its shape; whole pieces elsewhere.
        const through = [s0, sm, s1].some((q) => { const p = at(q, side * W, 0); return Run.inside(runs, this, p[0], p[2], 0.05); });
        const bits = through ? 3 : 1;
        for (let n = 0; n < bits; n++) {
          const t0 = s0 + (L * n) / bits, t1 = s0 + (L * (n + 1)) / bits, tm = (t0 + t1) / 2;
          const o0 = side * (W + rough(t0, side)), o1 = side * (W + rough(t1, side));
          const mid = at(tm, side * W, 0), other = through && Run.inside(runs, this, mid[0], mid[2], 0.05);
          if (other) {
            // Over a lower run's way in: rock down to its roof.
            const h = other.roof - 0.3;
            if (h < R - 0.5) quad(at(t0, side * W, h), at(t1, side * W, h), at(t0, side * W * 0.62, R + lift), at(t1, side * W * 0.62, R + lift), 0x54463a, k);
            continue;
          }
          quad(at(t0, o0, 0), at(t1, o1, 0), at(t0, o0 * 0.98, R * 0.66), at(t1, o1 * 0.98, R * 0.66), 0x6b5846, k);
          quad(at(t0, o0 * 0.98, R * 0.66), at(t1, o1 * 0.98, R * 0.66), at(t0, side * W * 0.62, R + lift), at(t1, side * W * 0.62, R + lift), 0x54463a, k);
          const c0 = at(tm, side * (W + 0.45), 0);
          addStaticBox(world, c0[0], c0[1] + R / 2, c0[2], 0.35, R / 2 + 0.6, (t1 - t0) / 2 + 0.1, GROUP.BUILDING, rot);
        }
      }
      // Under a cavern's roof there is no roof of the run's own.
      const over = at(sm, 0, 0), big = Run.inside(runs, this, over[0], over[2], 0.5);
      if (big && big.roof > R + 0.5) continue;
      quad(at(s0, -W * 0.62, R + lift), at(s1, -W * 0.62, R + lift), at(s0, W * 0.62, R + lift), at(s1, W * 0.62, R + lift), 0x40362d, k);
    }
    // Timber props and a lintel every 9 m, against the walls; the bulbs.
    for (let s = Math.max(start + 1, 5); s < this.len - 3; s += 9) {
      const mid = at(s, 0, 0);
      if (Run.inside(runs, this, mid[0], mid[2], -1)) continue;
      for (const side of [-1, 1]) box(s, side * (W - 0.16), R * 0.36, 0.22, R * 0.72, 0.26, 0x7a5530, light(s));
      box(s, 0, R * 0.76, W * 2 - 0.2, 0.24, 0.28, 0x7a5530, light(s));
    }
    for (let s = (LAMPS - ((this.index * 11) % LAMPS)) % LAMPS; s < this.len; s += LAMPS) if (s > start) box(s, 0, R * 0.7, 0.16, 0.22, 0.16, 0xffc25a, 1);
    // A blind end: rock across it.
    for (const [s, p] of [[0, this.pts[0]], [this.len, this.pts[1]]]) {
      if (this.mouth && s === 0) continue;
      if (runs.some((r) => r !== this && r.pts.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1))) continue;
      // A metre at a time, left open where another run goes through it.
      for (let o = -W; o < W - 0.01; o += 1) {
        const o1 = Math.min(W, o + 1), m = at(s, (o + o1) / 2, 0);
        const other = Run.inside(runs, this, m[0], m[2], -0.2);
        if (other) {
          const h = other.roof - 0.3;
          if (h < R - 0.5) quad(at(s, o, h), at(s, o1, h), at(s, o, R), at(s, o1, R), 0x6b5846, light(s));
          continue;
        }
        quad(at(s, o, 0), at(s, o1, 0), at(s, o, R), at(s, o1, R), 0x6b5846, light(s));
        addStaticBox(world, m[0], m[1] + R / 2, m[2], (o1 - o) / 2, R / 2 + 0.6, 0.3, GROUP.BUILDING, rot);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    mesh.name = 'tunnel';
    const out = [mesh];
    if (this.mouth) out.push(this._mouth(world, visual));
    return out;
  }

  /** The way in: a rock face with a timber frame where the hill closes over, and a danger sign each side. */
  _mouth(world, visual) {
    const [a] = this.pts, { x: dx, z: dz } = this.d, s = this.covered, W = this.half, R = this.roof;
    const y = this.floorAt(s), rot = Math.atan2(dx, dz);
    const group = new THREE.Group();
    group.name = 'tunnel';
    const rock = new THREE.MeshLambertMaterial({ color: 0x6d675e, flatShading: true });
    const wood = new THREE.MeshLambertMaterial({ color: 0x6e4a28 });
    const put = (mat, w, h, d, o, up, along, solid) => {
      const x = a.x + dx * (s + along) - dz * o, z = a.z + dz * (s + along) + dx * o;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y + up, z);
      m.rotation.y = rot;
      m.castShadow = true;
      group.add(m);
      if (solid) addStaticBox(world, x, y + up, z, w / 2, h / 2, d / 2, GROUP.BUILDING, rot);
    };
    // The face, up to the hillside there, either side of the opening and over it.
    let top = y + R + 2;
    for (let o = -this.slot; o <= this.slot; o += 2) for (let b = 0; b <= 6; b += 2) {
      top = Math.max(top, visual.at(a.x + dx * (s + b) - dz * o, a.z + dz * (s + b) + dx * o) + 0.3);
    }
    top = Math.min(top, y + R + 9) - y;
    const side = this.slot + 2.5 - W - 0.3;
    for (const o of [-1, 1]) put(rock, side, top + 1, 5, o * (W + 0.3 + side / 2), top / 2 - 0.5, 2, true);
    put(rock, W * 2 + 0.7, top - R, 5, 0, R + (top - R) / 2, 2, true);
    for (const o of [-1, 1]) put(wood, 0.4, R + 0.2, 0.5, o * (W + 0.12), R / 2, -0.55, false);
    put(wood, W * 2 + 1.2, 0.5, 0.55, 0, R + 0.1, -0.55, false);
    // Broken rock heaped over the face, so that it is a hillside and not a wall: clear of the opening.
    const lump = new THREE.DodecahedronGeometry(1, 0);
    const tones = [0x6d675e, 0x5d574f, 0x7b746a].map((c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
    const rnd = (k) => { const v = Math.sin(k * 127.1 + this.index * 311.7) * 43758.5453; return v - Math.floor(v); };
    const span = this.slot + 2.5;
    let k = 0;
    for (let h = 0.3; h < top + 1; h += 1.5) {
      for (let o = -span; o <= span; o += 1.7) {
        k++;
        const r = 0.7 + rnd(k) * 0.9, oo = o + (rnd(k + 0.3) - 0.5), hh = h + (rnd(k + 0.6) - 0.5);
        if (Math.abs(oo) < W + 0.5 + r && hh < R + 0.4 + r) continue;
        const along = -0.3 + rnd(k + 0.9) * 0.6;
        const m = new THREE.Mesh(lump, tones[k % 3]);
        m.position.set(a.x + dx * (s + along) - dz * oo, y + hh, a.z + dz * (s + along) + dx * oo);
        m.scale.set(r * 1.2, r * 0.85, r * 0.8);
        m.rotation.set(rnd(k + 1) * 6, rnd(k + 2) * 6, rnd(k + 3) * 6);
        m.castShadow = true;
        group.add(m);
      }
    }
    // The signs, facing out.
    if (typeof document !== 'undefined') {
      const tex = dangerSign();
      for (const o of [-1, 1]) {
        const x = a.x + dx * (s - 1.2) - dz * o * (W + 1.5), z = a.z + dz * (s - 1.2) + dx * o * (W + 1.5);
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
        plate.position.set(x, y + 2.3, z);
        plate.rotation.y = rot + Math.PI;
        group.add(plate);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.6, 0.16), wood);
        post.position.set(x + dx * 0.08, y + 0.8, z + dz * 0.08);
        group.add(post);
      }
    }
    return group;
  }
}

let SIGN = null;
function dangerSign() {
  if (SIGN) return SIGN;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.beginPath(); g.moveTo(128, 10); g.lineTo(250, 222); g.lineTo(6, 222); g.closePath();
  g.fillStyle = '#f2c114'; g.fill();
  g.lineWidth = 14; g.strokeStyle = '#141414'; g.lineJoin = 'round'; g.stroke();
  g.fillStyle = '#141414';
  g.fillRect(116, 74, 24, 66); g.beginPath(); g.arc(128, 164, 14, 0, Math.PI * 2); g.fill();
  g.font = 'bold 27px Arial, sans-serif'; g.textAlign = 'center'; g.fillText('DANGER', 128, 209);
  SIGN = new THREE.CanvasTexture(cv);
  return SIGN;
}

/** The mine's runs, to be carved, lidded and built with the other tunnels (world/seaside.js). */
export function planMine() {
  const P = (k) => ({ x: N[k][0], z: N[k][1] });
  const runs = RUNS.map(([u, v], i) => new Run(P(u), P(v), N[u][2], N[v][2], { mouth: MOUTHS.includes(u) || MOUTHS.includes(v), index: i }));
  // (A mouth is measured from its own end: that run is turned to start there.)
  for (let i = 0; i < runs.length; i++) {
    const [u, v] = RUNS[i];
    if (MOUTHS.includes(v)) runs[i] = new Run(P(v), P(u), N[v][2], N[u][2], { mouth: true, index: i });
  }
  // The caverns: short wide runs through their nodes.
  CAVES.forEach(([k, len], i) => {
    const [x, z, y] = N[k];
    runs.push(new Run({ x: x - len / 2, z }, { x: x + len / 2, z }, y, y, { half: CAVE, roof: CAVE_ROOF, index: RUNS.length + i }));
  });
  // Level into each join, and out as far as a cavern's walls.
  for (const r of runs) {
    r.pts.forEach((q, end) => {
      const cave = CAVES.find(([k]) => Math.hypot(N[k][0] - q.x, N[k][1] - q.z) < 1);
      if (cave) r.flat[end] = cave[1] / 2 + 1;
      else if (runs.some((o) => o !== r && o.pts.some((p) => Math.hypot(p.x - q.x, p.z - q.z) < 1))) r.flat[end] = 3;
    });
  }
  return runs;
}
