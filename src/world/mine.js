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
// The mouths at the foot, on the ground as it is there, and everything from them downhill: a shaft that goes down.
const N = {
  a: [-262, -560, 59], b: [-262, -745, 66], c: [531, -545, 82],
  a1: [-175, -566, 54], b1: [-172, -738, 59], c1: [430, -545, 74],
  h: [-60, -630, 49], k: [170, -660, 52],
  n1: [30, -575, 50], n2: [105, -630, 51],
  s1: [-20, -715, 49], s2: [85, -735, 50],
  e1: [265, -640, 58], e2: [350, -565, 66],
  d1: [200, -765, 49], d2: [165, -835, 47],
  a2: [-110, -600, 51], b2: [-108, -685, 54],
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
    const rockG = { pos: [], col: [], uv: [] }, woodG = { pos: [], col: [], uv: [] }, lampG = { pos: [], col: [], uv: [] };
    const c = new THREE.Color(), [a] = this.pts, { x: dx, z: dz } = this.d;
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
      // The texture laid flat on whichever way it faces, by metres: along and up a wall, along and across a floor.
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const flat = Math.abs(ny) > Math.hypot(nx, nz), endOn = Math.abs(nx * dx + nz * dz) > Math.hypot(nx, nz) * 0.7;
      // (Brighter than asked: the rock's own picture takes about a third of it off.)
      c.setHex(hex).multiplyScalar(k * 1.45);
      for (const p of [p0, p1, p2, p2, p1, p3]) {
        const s = (p[0] - a.x) * dx + (p[2] - a.z) * dz, o = -(p[0] - a.x) * dz + (p[2] - a.z) * dx;
        rockG.pos.push(...p); rockG.col.push(c.r, c.g, c.b);
        if (flat) rockG.uv.push(s / 3.5, o / 3.5); else rockG.uv.push((endOn ? o : s) / 3.5, p[1] / 3.5);
      }
    };
    const box = (s, o, h, w, hh, d, hex, k, into = woodG) => {
      const g = new THREE.BoxGeometry(w, hh, d).toNonIndexed();
      g.rotateY(Math.atan2(dx, dz));
      const p = at(s, o, h);
      g.translate(p[0], p[1], p[2]);
      const v = g.attributes.position.array, t = g.attributes.uv.array;
      c.setHex(hex).multiplyScalar(into === woodG ? k * 1.4 : k);
      for (let i = 0; i < v.length; i += 3) {
        into.pos.push(v[i], v[i + 1], v[i + 2]); into.col.push(c.r, c.g, c.b);
        into.uv.push(t[(i / 3) * 2], t[(i / 3) * 2 + 1] * Math.max(1, Math.max(w, hh) / 1.2));
      }
    };
    const W = this.half, R = this.roof, rot = Math.atan2(dx, dz);
    // A cavern's and a run's roofs and floors a whisker apart, or they flicker where they cross.
    const lift = (this.index % 9) * 0.006;
    const start = this.mouth ? this.covered : -Infinity;
    // Rough rock: the walls in and out a little, the same every time.
    const rough = (s, side) => Math.sin(s * 1.7 + side * 2 + this.index) * 0.12 + Math.sin(s * 0.63 + this.index * 3) * 0.1;
    // Once round its edge: along one side, round the far end, back along the other, round the near one (not a mouth's). Each point:
    // where along the line it is off (s), and which way out from it (u along the line, v across). The whole mine is these shapes
    // laid over each other, a wall standing only where it is in no other run: so it closes, whatever way they meet.
    const edge = [];
    const sides = (from, to, v) => {
      const n = Math.max(1, Math.ceil(Math.abs(to - from) / PIECE));
      for (let k = 0; k <= n; k++) edge.push({ s: from + ((to - from) * k) / n, u: 0, v });
    };
    const cap = (s, a0, a1) => {
      const n = Math.max(4, Math.ceil((Math.PI * W) / PIECE));
      for (let k = 0; k <= n; k++) { const t = a0 + ((a1 - a0) * k) / n; edge.push({ s, u: Math.cos(t), v: Math.sin(t) }); }
    };
    sides(0, this.len, 1);
    cap(this.len, Math.PI / 2, -Math.PI / 2);
    sides(this.len, 0, -1);
    if (!this.mouth) cap(0, -Math.PI / 2, -Math.PI * 1.5);
    const out1 = (e, r, h) => at(e.s + e.u * r, e.v * r, h);
    const walk = [];
    for (let k = 0; k < edge.length - 1; k++) {
      const p = edge[k], q = edge[k + 1];
      if (Math.abs(p.s - q.s) + Math.hypot(p.u - q.u, p.v - q.v) < 1e-6) continue;
      // Where another run comes through, in short bits, so that the opening is its shape.
      const test = (e) => { const m = out1(e, W, 0); return Run.inside(runs, this, m[0], m[2], 0.25); };
      const mid = (t) => {
        const u = lerp(p.u, q.u, t), v = lerp(p.v, q.v, t), n = Math.hypot(u, v) || 1;
        return { s: lerp(p.s, q.s, t), u: u / n, v: v / n };
      };
      const bits = test(p) || test(q) || test(mid(0.5)) ? 8 : 1;
      for (let n = 0; n < bits; n++) walk.push([mid(n / bits), mid((n + 1) / bits), mid((n + 0.5) / bits)]);
    }
    for (const [p, q, m] of walk) {
      const along = (m.s + m.u * W), k = light(clamp(along, 0, this.len));
      const spine = (e, h) => at(e.s, 0, h);
      const c0 = out1(m, W, 0), other = Run.inside(runs, this, c0[0], c0[2], 0.25);
      // Square in section -- upright walls, a flat roof -- so that shapes laid over each other leave no corner open. Floor and roof
      // from the line out to a little past the wall.
      const floorAndRoof = (top) => {
        quad(spine(p, 0.04 + lift), spine(q, 0.04 + lift), out1(p, W + 0.35, 0.04 + lift), out1(q, W + 0.35, 0.04 + lift), 0x4a3c2e, k);
        if (top) quad(spine(p, R + lift), spine(q, R + lift), out1(p, W + 0.35, R + lift), out1(q, W + 0.35, R + lift), 0x40362d, k);
      };
      // Under a cavern's roof there is none of the run's own.
      const half = out1(m, W * 0.5, 0), big = Run.inside(runs, this, half[0], half[2], 0.3), c1 = at(m.s, 0, 0);
      const under = big && big.roof > R + 0.5 && Run.inside(runs, this, c1[0], c1[2], 0.3) === big;
      floorAndRoof(!under && along >= start);
      if (along < start) continue;
      if (other) {
        // Open into the other: rock down to its roof where that is lower than this one.
        const h = other.roof - 0.05;
        if (h < R - 0.3) quad(out1(p, W, h), out1(q, W, h), out1(p, W, R + lift), out1(q, W, R + lift), 0x54463a, k);
        continue;
      }
      const r0 = W + rough(p.s + p.u * 3, p.v), r1 = W + rough(q.s + q.u * 3, q.v);
      quad(out1(p, r0, -0.6), out1(q, r1, -0.6), out1(p, r0, R * 0.6), out1(q, r1, R * 0.6), 0x6b5846, k);
      quad(out1(p, r0, R * 0.6), out1(q, r1, R * 0.6), out1(p, r0, R + 0.25), out1(q, r1, R + 0.25), 0x54463a, k);
      const a0 = out1(p, W + 0.45, 0), a1 = out1(q, W + 0.45, 0), len = Math.hypot(a1[0] - a0[0], a1[2] - a0[2]);
      if (len > 0.01) addStaticBox(world, (a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2 + R / 2, (a0[2] + a1[2]) / 2, 0.35, R / 2 + 0.6, len / 2 + 0.08,
        GROUP.BUILDING, Math.atan2(a1[0] - a0[0], a1[2] - a0[2]));
    }
    // Timber props and a lintel every 9 m, against the walls; the bulbs.
    for (let s = Math.max(start + 1, 5); s < this.len - 3; s += 9) {
      const mid = at(s, 0, 0);
      if (Run.inside(runs, this, mid[0], mid[2], -1)) continue;
      for (const side of [-1, 1]) box(s, side * (W - 0.16), R * 0.36, 0.22, R * 0.72, 0.26, 0x7a5530, light(s));
      box(s, 0, R * 0.76, W * 2 - 0.2, 0.24, 0.28, 0x7a5530, light(s));
    }
    for (let s = (LAMPS - ((this.index * 11) % LAMPS)) % LAMPS; s < this.len; s += LAMPS) if (s > start) box(s, 0, R * 0.7, 0.16, 0.22, 0.16, 0xffc25a, 1, lampG);
    const out = [];
    for (const [g, map] of [[rockG, rockTexture()], [woodG, woodTexture()], [lampG, null]]) {
      if (!g.pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, map }));
      mesh.name = 'tunnel';
      out.push(mesh);
    }
    if (this.mouth) out.push(this._mouth(world, visual));
    return out;
  }

  /** The way in: a rock face with a timber frame where the hill closes over, and a danger sign each side. */
  _mouth(world, visual) {
    const [a] = this.pts, { x: dx, z: dz } = this.d, s = this.covered, W = this.half, R = this.roof;
    const y = this.floorAt(s), rot = Math.atan2(dx, dz);
    const group = new THREE.Group();
    group.name = 'tunnel';
    const rock = new THREE.MeshLambertMaterial({ color: 0x9a9287, map: rockTexture(), flatShading: true });
    const wood = new THREE.MeshLambertMaterial({ color: 0xa06c3a, map: woodTexture() });
    const put = (mat, w, h, d, o, up, along, solid) => {
      const x = a.x + dx * (s + along) - dz * o, z = a.z + dz * (s + along) + dx * o;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y + up, z);
      m.rotation.y = rot;
      m.castShadow = true;
      group.add(m);
      if (solid) addStaticBox(world, x, y + up, z, w / 2, h / 2, d / 2, GROUP.BUILDING, rot);
    };
    // The face, in columns, each up to the hillside there, either side of the opening and over it, and on past the cutting's edge into
    // the hill. One flat slab no wider than the cutting left daylight past its corners: "there was just a gap ... a bit of sky almost".
    const span = this.slot + 9, COL = 1.7;
    const topAt = (o) => {
      // (Past the cutting, only up out of the ground there, or it stood on the hill like a wall.)
      let t = -Infinity;
      const far = Math.abs(o) > this.slot - 1 ? 2 : 6;
      for (const w of [-1.5, 0, 1.5]) for (let b = 0; b <= far; b += 2) t = Math.max(t, visual.at(a.x + dx * (s + b) - dz * (o + w), a.z + dz * (s + b) + dx * (o + w)));
      return clamp(t + 0.5 - y, Math.abs(o) < W + 1.5 ? R + 1.6 : 1, R + 9);
    };
    const tops = [];
    for (let o = W + 0.3 + COL / 2; o < span; o += COL) for (const sd of [-1, 1]) {
      const t = topAt(o * sd);
      tops.push([o * sd, t]);
      put(rock, COL + 0.02, t + 3, 5, o * sd, t / 2 - 1.5, 2, true);
    }
    const mid = topAt(0);
    put(rock, W * 2 + 0.7, mid - R, 5, 0, R + (mid - R) / 2, 2, true);
    const top = Math.max(mid, ...tops.map((q) => q[1]));
    const upTo = (o) => { let b = mid, bd = Math.abs(o); for (const [q, t] of tops) if (Math.abs(q - o) < bd) { bd = Math.abs(q - o); b = t; } return b; };
    for (const o of [-1, 1]) put(wood, 0.4, R + 0.2, 0.5, o * (W + 0.12), R / 2, -0.55, false);
    put(wood, W * 2 + 1.2, 0.5, 0.55, 0, R + 0.1, -0.55, false);
    // Broken rock heaped over the face, so that it is a hillside and not a wall: clear of the opening.
    const lump = new THREE.DodecahedronGeometry(1, 0);
    const tones = [0x6d675e, 0x5d574f, 0x7b746a].map((c) => new THREE.MeshLambertMaterial({ color: c, map: rockTexture(), flatShading: true }));
    const rnd = (k) => { const v = Math.sin(k * 127.1 + this.index * 311.7) * 43758.5453; return v - Math.floor(v); };
    let k = 0;
    for (let h = 0.3; h < top + 1; h += 1.5) {
      for (let o = -span; o <= span; o += 1.7) {
        k++;
        const r = 0.7 + rnd(k) * 0.9, oo = o + (rnd(k + 0.3) - 0.5), hh = h + (rnd(k + 0.6) - 0.5);
        if (Math.abs(oo) < W + 0.5 + r && hh < R + 0.4 + r) continue;
        if (hh > upTo(oo) + 0.1) continue;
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

/** A canvas that tiles, painted once: `paint(g, size, rnd)`. */
function tiled(paint) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  let seed = 12345;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  paint(cv.getContext('2d'), 256, rnd);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** Draws at (x, y) and again over each edge, so that the tile has no seam. */
const wrapped = (S, x, y, draw) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) draw(x + ox, y + oy); };

let ROCK = null, WOOD = null;
/** Hewn rock: blotches, facets, cracks and grit. */
function rockTexture() {
  if (ROCK) return ROCK;
  ROCK = tiled((g, S, rnd) => {
    g.fillStyle = '#b4ada4'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 130; i++) {
      const x = rnd() * S, y = rnd() * S, r = 8 + rnd() * 30, v = Math.round(115 + rnd() * 125), n = 5 + Math.floor(rnd() * 3), turn = rnd() * 6;
      const radii = Array.from({ length: n }, () => r * (0.6 + rnd() * 0.7));
      g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.5)`;
      wrapped(S, x, y, (cx, cy) => {
        g.beginPath();
        radii.forEach((q, k) => g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(turn + (k / n) * 6.283) * q, cy + Math.sin(turn + (k / n) * 6.283) * q * 0.7));
        g.closePath(); g.fill();
      });
    }
    g.strokeStyle = 'rgba(30,24,20,0.75)';
    for (let i = 0; i < 26; i++) {
      let x = rnd() * S, y = rnd() * S;
      const steps = Array.from({ length: 6 }, () => [(rnd() - 0.3) * 18, (rnd() - 0.5) * 16]);
      g.lineWidth = 0.8 + rnd() * 1.8;
      wrapped(S, x, y, (cx, cy) => { g.beginPath(); g.moveTo(cx, cy); for (const [a, b] of steps) { cx += a; cy += b; g.lineTo(cx, cy); } g.stroke(); });
    }
    for (let i = 0; i < 3200; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(40,32,26,0.45)' : 'rgba(240,232,220,0.35)';
      g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  });
  return ROCK;
}
/** Old timber: the grain running up it, splits and knots. */
function woodTexture() {
  if (WOOD) return WOOD;
  WOOD = tiled((g, S, rnd) => {
    g.fillStyle = '#c09a6c'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 220; i++) {
      const x = rnd() * S, w = 1 + rnd() * 4, v = rnd();
      g.fillStyle = v < 0.6 ? `rgba(70,42,20,${0.15 + rnd() * 0.4})` : `rgba(235,205,160,${0.15 + rnd() * 0.3})`;
      g.fillRect(x, 0, w, S);
      g.fillRect(x - S, 0, w, S);
    }
    for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(30,16,6,0.8)'; g.fillRect(rnd() * S, rnd() * S, 1.5, 10 + rnd() * 60); }
    for (let i = 0; i < 7; i++) {
      const x = 20 + rnd() * (S - 40), y = 20 + rnd() * (S - 40);
      g.fillStyle = 'rgba(52,28,12,0.9)'; g.beginPath(); g.ellipse(x, y, 4 + rnd() * 5, 8 + rnd() * 8, 0, 0, 6.3); g.fill();
    }
  });
  return WOOD;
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

/**
 * The ways about it for the police (ai/minerun.js): its nodes and runs; out of each mouth a gate, 24 m off; and over the open ground from there
 * to a road, `open` (found with a search over the slopes, none steeper than 1 in 3).
 */
export function mineWays() {
  const nodes = [], links = [], at = {}, mouths = [];
  const add = (x, z, o = {}) => nodes.push({ x, z, ...o }) - 1;
  for (const [k, [x, z, y]] of Object.entries(N)) at[k] = add(x, z, { y });
  for (const [a, b] of RUNS) links.push([at[a], at[b]]);
  const OUT = {
    a: [[-286, -558], [-294, -480], [-326, -448], [-350, -416], [-358, -352], [-358, -224], [-356, -123]],
    b: [[-286, -746], [-342, -665], [-406, -601], [-470, -545], [-534, -513], [-598, -505], [-667, -490]],
    c: [[555, -545], [540, -481], [531, -449], [539, -417], [563, -353], [579, -321], [589, -251]],
  };
  for (const k of MOUTHS) {
    let was = at[k];
    const m = { node: at[k] };
    OUT[k].forEach(([x, z], i) => { const q = add(x, z, { open: true }); links.push([was, q]); if (!i) m.gate = q; m.road = was = q; });
    // (Its level is the ground's there, not the plan's.)
    nodes[at[k]].y = undefined;
    mouths.push(m);
  }
  return { nodes, links, mouths };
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
