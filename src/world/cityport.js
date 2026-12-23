// Ashfield's port: the quay on the river, a landing stage with the boats to take, a container ship alongside, and the container yard.
//
// "I almost think there should be almost like a container ship ... On the American map, there's a river. Make it so with the bridges over
// the river, make it so you can drive a boat underneath them ... because I can imagine a fire is at a container yard. That'd be super
// cool." The yard was rows of single boxes on grass with no road to it, and three cranes over an empty river.
//
// Everything along the river is placed by (zc, d): a place down the river and how far east of its middle (point). From the water: the
// ship or the landing stage, the quay (QUAY_D), the road (ROAD_D, citygen.js buildDockRoads), the yard. The quay and the landing stage
// are ground, as a bridge's deck is (citygen.js `deckAt`): `decks`. To a boat they are land, and so is the ship: `solidAt`.

import * as THREE from 'three';
import { MeshBuilder, vertexColorMaterial } from '../util/meshbuild.js';
import { buildingDetail } from './buildtex.js';
import { chunkMesh } from './chunks.js';
import { GROUP, groups, RAPIER, addStaticBox } from '../physics/world.js';
import { makeRng, randInt, clamp, lerp } from '../util/math.js';

/** The quay along the river, from here to here; its edge and its back, m from the river's middle; its top, m. */
export const PORT = { z0: -1080, z1: -782 };
const QUAY_D = [33, 46], QUAY_Y = 6.08;
/** The road along it. */
export const ROAD_D = 58;
/** The landing stage, out in the water in front of the quay: its width; its top; the level head you turn on to, the ramp, the stage. */
const STAGE_D = [24.6, 33], STAGE_UP = 0.75;
const HEAD_Z = [-798, -812], RAMP_Z = [-812, -846], STAGE_Z = [-846, -922];
/** The boats along it (game/boats.js), this far apart, the first here. */
const BOATS = ['launch', 'speedboat', 'launch', 'speedboat', 'police', 'fire'], BOAT_Z0 = -853, BOAT_GAP = 12.4;
/** The ship: its middle, length, beam, the deck over the water amidships, how far off the quay. */
const SHIP = { z: -1012, len: 92, beam: 14, deck: 4.6, off: 1.2 };
/** The cranes. */
const CRANES = [-850, -988, -1036];
const COLOURS = [0xb8432f, 0x2f6aa8, 0x3f8a4a, 0xd9a03a, 0x8b8f95, 0x9b3e7a, 0xd9d6cd, 0x256f6f, 0xc8622a];
/** A container, m. */
const CL = 12.2, CW = 2.44, CH = 2.6;
/** The ship's bays of containers: how far along her from her middle, and how many high. */
const SHIP_HIGH = [3, 4, 4, 3], SHIP_BAYS = SHIP_HIGH.map((_, i) => -SHIP.len / 2 + 20 + CL / 2 + i * (CL + 1.1));

/** Where everything goes. `R`: the river, { x(z), slope(z), water }. */
export function planPort(R) {
  const point = (zc, d) => {
    const k = R.slope(zc), l = Math.sqrt(1 + k * k);
    return { x: R.x(zc) + d / l, z: zc - d * k / l, tx: k / l, tz: 1 / l, nx: 1 / l, nz: -k / l };
  };
  const decks = [];
  const strip = (kind, d0, d1, z0, z1, y0, y1, step = 8) => {
    const n = Math.max(1, Math.round(Math.abs(z1 - z0) / step)), dm = (d0 + d1) / 2, hw = (d1 - d0) / 2;
    for (let i = 0; i < n; i++) {
      const a = point(lerp(z0, z1, i / n), dm), b = point(lerp(z0, z1, (i + 1) / n), dm);
      const len = Math.hypot(b.x - a.x, b.z - a.z), r = hw + len;
      decks.push({
        kind, ax: a.x, az: a.z, bx: b.x, bz: b.z, len, ux: (b.x - a.x) / len, uz: (b.z - a.z) / len, hw, pad: 0.05,
        ha: lerp(y0, y1, i / n), hb: lerp(y0, y1, (i + 1) / n),
        minX: Math.min(a.x, b.x) - r, maxX: Math.max(a.x, b.x) + r, minZ: Math.min(a.z, b.z) - r, maxZ: Math.max(a.z, b.z) + r,
      });
    }
  };
  const stageY = R.water + STAGE_UP;
  strip('quay', QUAY_D[0], QUAY_D[1], PORT.z1, PORT.z0, QUAY_Y, QUAY_Y);
  strip('quay', STAGE_D[0], STAGE_D[1], HEAD_Z[0], HEAD_Z[1], QUAY_Y, QUAY_Y);
  strip('ramp', STAGE_D[0], STAGE_D[1], RAMP_Z[0], RAMP_Z[1], QUAY_Y, stageY);
  strip('stage', STAGE_D[0], STAGE_D[1], STAGE_Z[0], STAGE_Z[1], stageY, stageY);
  const s = point(SHIP.z, QUAY_D[0] - SHIP.off - SHIP.beam / 2);
  const ship = { x: s.x, z: s.z, heading: Math.atan2(s.tx, s.tz), tx: s.tx, tz: s.tz, nx: s.nx, nz: s.nz, ...SHIP, y: R.water };
  // Her hatches' stacks of containers, four bays of them (buildShip), as boxes for a fire to be in.
  const stacks = SHIP_BAYS.map((lz, i) => ({
    x: s.x + s.tx * lz, z: s.z + s.tz * lz, hx: CW * 2.5, hz: CL / 2, yaw: ship.heading, nx: s.nx, nz: s.nz, ship: true,
    base: R.water + SHIP.deck + 0.9, top: R.water + SHIP.deck + 0.9 + SHIP_HIGH[i] * CH,
  }));
  const onShip = (x, z, m = 0) => {
    const dx = x - s.x, dz = z - s.z;
    return Math.abs(dx * s.tx + dz * s.tz) < SHIP.len / 2 + m && Math.abs(dx * s.nx + dz * s.nz) < SHIP.beam / 2 + m;
  };
  const moorings = BOATS.map((kind, i) => {
    const p = point(BOAT_Z0 - i * BOAT_GAP, STAGE_D[0] - 0.9 - (kind === 'speedboat' ? 1.15 : 1.25));
    return { x: p.x, z: p.z, heading: Math.atan2(-p.tx, -p.tz), kind, station: kind === 'police' || kind === 'fire' };
  });
  // Where the fire crew who start afloat leave their engine: on the quay over the ramp.
  const e = point(-822, 41), park = { x: e.x, z: e.z, heading: Math.atan2(-e.tx, -e.tz) };
  // Where a boat is lifted out and mended (game/slipway.js): by the quay past the end of the stage, `out` m off its edge.
  const hp = point(-938, QUAY_D[0] - 3.4);
  const hoist = { x: hp.x, z: hp.z, tx: hp.tx, tz: hp.tz, nx: hp.nx, nz: hp.nz, heading: Math.atan2(-hp.tx, -hp.tz), out: 4.3, quay: QUAY_Y, level: R.water };
  /** The top of whatever of the port stands in the water at (x, z): the quay, the stage, the ship. -Infinity where there is none. */
  const solidAt = (x, z) => {
    if (z < PORT.z0 - 12 || z > PORT.z1 + 12) return -Infinity;
    const d = (x - R.x(z)) / Math.hypot(1, R.slope(z));
    if (d < 12 || d > QUAY_D[1] + 4) return -Infinity;
    if (onShip(x, z)) return ship.y + ship.deck;
    let best = -Infinity;
    for (const p of decks) {
      const px = x - p.ax, pz = z - p.az, t = (px * p.ux + pz * p.uz) / p.len;
      if (t < -0.03 || t > 1.03 || Math.abs(-px * p.uz + pz * p.ux) > p.hw) continue;
      best = Math.max(best, lerp(p.ha, p.hb, clamp(t, 0, 1)));
    }
    return best;
  };
  /** On the port's ground: from the river's middle to the yard. */
  const covers = (x, z) => {
    if (z < PORT.z0 - 14 || z > PORT.z1 + 14) return false;
    const d = (x - R.x(z)) / Math.hypot(1, R.slope(z));
    return d > 0 && d < ROAD_D + 12;
  };
  return { point, decks, ship, stacks, moorings, park, hoist, solidAt, onShip, covers };
}

/** Frame at a place on the river: local x out from the river, z down it. */
function frame(p) {
  const rot = Math.atan2(p.tx, p.tz);
  return {
    rot,
    box(b, w, h, d, lx, y, lz, col) { b.addBox(w, h, d, p.x + p.nx * lx + p.tx * lz, y, p.z + p.nz * lx + p.tz * lz, col, rot); },
    solid(W, w, h, d, lx, y, lz) { addStaticBox(W, p.x + p.nx * lx + p.tx * lz, y, p.z + p.nz * lx + p.tz * lz, w / 2, h / 2, d / 2, GROUP.BUILDING, rot); },
  };
}

/** Draws it and makes it solid. `graph`, `at` the city's; `yard`, the docks' box. Returns meshes. */
export function buildPort(ctx, port, yard) {
  const W = ctx.sim.world, b = new MeshBuilder(), boxes = new MeshBuilder(), rng = makeRng(7319);
  buildQuay(W, b, port);
  for (const z of CRANES) buildCrane(W, b, boxes, port, z);
  buildYard(ctx, W, boxes, b, yard, rng);
  const out = [];
  const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
  buildingDetail(mesh, 'panel');
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'docks';
  out.push(chunkMesh(mesh, 200));
  const hull = new MeshBuilder();
  buildShip(W, hull, boxes, port.ship, rng);
  const hm = new THREE.Mesh(hull.build(), vertexColorMaterial());
  hm.castShadow = hm.receiveShadow = true;
  hm.name = 'ship';
  out.push(hm, ...shipNames(port.ship));
  const cm = new THREE.Mesh(boxes.build(), new THREE.MeshLambertMaterial({ vertexColors: true, map: containerTexture() }));
  cm.castShadow = cm.receiveShadow = true;
  cm.name = 'docks';
  out.push(chunkMesh(cm, 200));
  return out;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qx = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0);
let _unit = null;
/**
 * A slab from A to B, its top `down` under the heights given, sloped as they are. (Level boxes at each piece's middle height, as the
 * bridges were drawn, are a flight of steps on a slope.)
 */
export function addSlab(b, p, width, thick, down, col, off = 0, over = 0.15) {
  if (!_unit) _unit = new THREE.BoxGeometry(1, 1, 1);
  const pitch = Math.atan2(p.hb - p.ha, p.len), L = Math.hypot(p.len, p.hb - p.ha) + over * 2;
  _q.setFromAxisAngle(UP, Math.atan2(p.ux, p.uz)).multiply(_qx.setFromAxisAngle(SIDE, -pitch));
  _p.set((p.ax + p.bx) / 2 + p.uz * off, (p.ha + p.hb) / 2 - down - thick / 2, (p.az + p.bz) / 2 - p.ux * off);
  b.addGeometry(_unit, _m.compose(_p, _q, _s.set(width, thick, L)), col);
  return { x: _p.x, y: _p.y, z: _p.z, q: _q, hx: width / 2, hy: thick / 2, hz: L / 2 };
}
/** And the same, solid. */
export function solidSlab(W, s, group, friction = 0.9) {
  const body = W.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(s.x, s.y, s.z).setRotation({ x: s.q.x, y: s.q.y, z: s.q.z, w: s.q.w }));
  return W.createCollider(RAPIER.ColliderDesc.cuboid(s.hx, s.hy, s.hz).setFriction(friction).setCollisionGroups(groups(group, 0xFFFF)), body);
}

function buildQuay(W, b, port) {
  const conc = 0x9a9890, dark = 0x55534d, weed = 0x2f3a2c;
  for (const p of port.decks) {
    const low = Math.min(p.ha, p.hb), rot = Math.atan2(p.ux, p.uz), mx = (p.ax + p.bx) / 2, mz = (p.az + p.bz) / 2;
    if (p.kind === 'quay') {
      // Down to the river bed, the weed at the water. The wall's face a little proud of where the ground steps up (`pad`).
      b.addBox(p.hw * 2, low, p.len + 0.3, mx, low / 2, mz, conc, rot);
      b.addBox(p.hw * 2 + 0.06, 0.7, p.len + 0.34, mx, port.ship.y - 0.1, mz, weed, rot);
      addStaticBox(W, mx, (low - 0.12) / 2, mz, p.hw + 0.2, (low - 0.12) / 2, p.len / 2 + 0.15, GROUP.TERRAIN, rot);
    } else {
      const s = addSlab(b, p, p.hw * 2, 0.9, 0, p.kind === 'stage' ? 0x8d7a5e : conc);
      s.y -= 0.12;
      solidSlab(W, s, GROUP.TERRAIN);
      // On piles.
      for (const sd of [-1, 1]) b.addBox(0.7, low, 0.7, p.ax + p.uz * sd * (p.hw - 0.6), low / 2 - 0.4, p.az - p.ux * sd * (p.hw - 0.6), dark, rot);
    }
  }
  // A kerb along the landing stage's and the ramp's outer edge, high enough to stop a car, and round the stage's end.
  const kerb = (z0, z1, d, h0, h1) => {
    const a = port.point(z0, d), c = port.point(z1, d), len = Math.hypot(c.x - a.x, c.z - a.z);
    const p = { ax: a.x, az: a.z, bx: c.x, bz: c.z, len, ux: (c.x - a.x) / len, uz: (c.z - a.z) / len, ha: h0, hb: h1 };
    solidSlab(W, addSlab(b, p, 0.35, 0.5, -0.5, 0x6b5a42), GROUP.BUILDING, 0.4);
  };
  const stage = port.ship.y + STAGE_UP, o = STAGE_D[0] + 0.2;
  kerb(HEAD_Z[0], HEAD_Z[1], o, QUAY_Y, QUAY_Y);
  kerb(RAMP_Z[0], (RAMP_Z[0] + RAMP_Z[1]) / 2, o, QUAY_Y, (QUAY_Y + stage) / 2);
  kerb((RAMP_Z[0] + RAMP_Z[1]) / 2, RAMP_Z[1], o, (QUAY_Y + stage) / 2, stage);
  for (let k = 0; k < 4; k++) kerb(lerp(STAGE_Z[0], STAGE_Z[1], k / 4), lerp(STAGE_Z[0], STAGE_Z[1], (k + 1) / 4), o, stage, stage);
  const end = (z, y) => {
    const f = frame(port.point(z, (STAGE_D[0] + STAGE_D[1]) / 2)), w = STAGE_D[1] - STAGE_D[0];
    f.box(b, w, 0.5, 0.35, 0, y + 0.25, 0, 0x6b5a42);
    f.solid(W, w, 0.5, 0.35, 0, y + 0.25, 0);
  };
  end(STAGE_Z[1] + 0.2, stage);
  end(HEAD_Z[0] - 0.2, QUAY_Y);
  // Along the quay: a yellow line, bollards, tyres down its face.
  for (let z = PORT.z1 - 4; z > PORT.z0 + 4; z -= 8) {
    const f = frame(port.point(z, QUAY_D[0])), bare = z > STAGE_Z[1] && z < HEAD_Z[0] + 2;
    f.box(b, 0.25, 0.03, 8.05, 1.4, QUAY_Y + 0.012, 0, 0xd9b520);
    if (bare) continue;
    f.box(b, 0.45, 0.6, 0.45, 0.6, QUAY_Y + 0.3, 0, 0x26282b);
    f.box(b, 0.35, 1.5, 1.5, -0.12, QUAY_Y - 1.4, 0, 0x1b1b1b);
  }
  // The boats' office at the head of the ramp, blue-banded, its door on the quay.
  const f = frame(port.point(PORT.z1 - 8, 41));
  f.box(b, 7, 3.6, 9, 0, QUAY_Y + 1.8, 0, 0xe6e2d6);
  f.box(b, 7.08, 0.5, 9.08, 0, QUAY_Y + 2.9, 0, 0x1f4f9e);
  f.box(b, 7.8, 0.35, 9.8, 0, QUAY_Y + 3.75, 0, 0x3b3f45);
  f.box(b, 0.1, 2.1, 1.1, -3.52, QUAY_Y + 1.05, 2.4, 0x24384f);
  for (const lz of [-2.8, -0.4]) f.box(b, 0.1, 1.1, 1.6, -3.52, QUAY_Y + 1.6, lz, 0x1c2630);
  f.solid(W, 7, 3.6, 9, 0, QUAY_Y + 1.8, 0);
}

/** A crane on the quay, astride the cars, its boom out over the river, a container on its way. */
function buildCrane(W, b, boxes, port, zc) {
  const p = port.point(zc, 41), f = frame(p), H = 34, Y = QUAY_Y, yellow = 0xd9a520, dark = 0x3a3d42;
  for (const lx of [-6, 6]) for (const lz of [-7, 7]) {
    f.box(b, 1.2, H, 1.2, lx, Y + H / 2, lz, yellow);
    f.box(b, 1.8, 0.9, 2.6, lx, Y + 0.45, lz, dark);
    f.solid(W, 1.3, H, 1.3, lx, Y + H / 2, lz);
  }
  for (const lx of [-6, 6]) for (const y of [13, 24]) f.box(b, 0.7, 0.7, 14, lx, Y + y, 0, yellow);
  for (const lz of [-7, 7]) f.box(b, 12, 0.9, 0.7, 0, Y + 24, lz, yellow);
  f.box(b, 14, 3, 16, 0, Y + H + 1.5, 0, yellow);
  for (const lz of [-1.6, 1.6]) f.box(b, 68, 1.6, 0.9, -21, Y + H + 4, lz, 0xc99414);
  for (let lx = -52; lx <= 12; lx += 8) f.box(b, 0.5, 0.5, 3.4, lx, Y + H + 4, 0, yellow);
  f.box(b, 6, 5, 8, 5, Y + H + 5.5, 0, dark);
  f.box(b, 1, 9, 1, -4, Y + H + 7, 0, yellow);
  // The trolley, its cables and what it is carrying.
  const lx = zc === CRANES[0] ? -30 : -15, hang = zc === CRANES[1] ? 14 : 23;
  f.box(b, 4, 1, 4.4, lx, Y + H + 2.7, 0, dark);
  for (const [ox, oz] of [[-1, -4], [1, -4], [-1, 4], [1, 4]]) f.box(b, 0.08, H + 2.4 - hang, 0.08, lx + ox, Y + (H + 2.4 + hang) / 2, oz, 0x222222);
  f.box(b, 2.2, 0.35, 11.6, lx, Y + hang, 0, yellow);
  if (zc !== CRANES[0]) {
    container(boxes, p.x + p.nx * lx, Y + hang - 0.3 - CH / 2, p.z + p.nz * lx, p.tx, p.tz, COLOURS[zc === CRANES[1] ? 1 : 0]);
  }
}

/**
 * The yard: blocks of containers four across, in pairs end to end, lanes between that a fire engine fits down. One box for each
 * block three high is what a fire can be in (game/emergency.js _buildingList wants 6 m of height).
 */
function buildYard(ctx, W, boxes, b, yard, rng) {
  const { graph, at } = ctx, across = 4, pitch = CW, deep = across * pitch;
  for (let z = yard.z0 + 22; z < yard.z1 - 8; z += deep + 9) {
    for (let x = yard.x0 - 40, n = 0; x < yard.x1 - 54; x += CL + (n++ % 2 ? 9 : 0.5)) {
      if (rng() < 0.14) continue;
      if (x - CL / 2 < ctx.port.point(z, ROAD_D + 7).x || graph.overlapsRoad(x, z, CL, deep, 0, 3.2)) continue;
      const g = at(x, z), full = rng() < 0.62 ? 3 : 2, top = [];
      for (let k = 0; k < across; k++) top.push(full + (full === 2 && rng() < 0.4 ? 1 : 0));
      for (let k = 0; k < across; k++) {
        const cz = z + (k - (across - 1) / 2) * pitch;
        for (let l = 0; l < top[k]; l++) {
          container(boxes, x, g + CH / 2 + l * CH, cz, 1, 0, COLOURS[randInt(rng, 0, COLOURS.length - 1)],
            { top: l === top[k] - 1, plus: k === across - 1 || top[k + 1] <= l, minus: k === 0 || top[k - 1] <= l });
        }
      }
      const h = full * CH;
      addStaticBox(W, x, g + h / 2, z, CL / 2, h / 2, deep / 2, GROUP.BUILDING);
    }
  }
  // Warehouses at the back.
  for (let k = 0; k < 4; k++) {
    const x = yard.x1 - 30, z = lerp(yard.z0 + 40, yard.z1 - 40, k / 3);
    if (graph.overlapsRoad(x, z, 40, 30, 0, 3)) continue;
    const g = at(x, z);
    b.addBox(40, 12, 30, x, g + 6, z, 0x8c8f93);
    b.addTaperedBox(41, 3, 31, x, g + 13.5, z, 0x5d6166, 1, 0.2);
    for (const lz of [-8, 0, 8]) b.addBox(0.2, 5, 5.5, x - 20.05, g + 2.5, z + lz, 0x4a5560);
    addStaticBox(W, x, g + 6, z, 20, 6, 15, GROUP.BUILDING);
  }
}

/** One container, its length along (ux, uz), centred. Only the faces that can be seen: both ends always. */
function container(b, x, y, z, ux, uz, col, show = { top: true, plus: true, minus: true }) {
  const nx = -uz, nz = ux, L = CL / 2, H = CH / 2, w = CW / 2;
  const c = (a, h, s) => ({ x: x + ux * a * L + nx * s * w, y: y + h * H, z: z + uz * a * L + nz * s * w });
  const E = 0.004;
  for (const s of [1, -1]) {
    if (s > 0 ? show.plus : show.minus) b.addDecalQuad([c(-1, -1, s), c(1, -1, s), c(1, 1, s), c(-1, 1, s)], { x: nx * s, y: 0, z: nz * s }, [E, E, 0.5 - E, 1 - E], col);
  }
  for (const a of [1, -1]) b.addDecalQuad([c(a, -1, -1), c(a, -1, 1), c(a, 1, 1), c(a, 1, -1)], { x: ux * a, y: 0, z: uz * a }, [0.5 + E, E, 0.75 - E, 1 - E], col);
  if (show.top) b.addDecalQuad([c(-1, 1, -1), c(1, 1, -1), c(1, 1, 1), c(-1, 1, 1)], { x: 0, y: 1, z: 0 }, [0.75 + E, E, 1 - E, 1 - E], col);
}

/** A container's side (ribs), its doors, its roof, in greys: the paint is the vertices' colour. */
let _tex = null;
function containerTexture() {
  if (_tex) return _tex;
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d'), rng = makeRng(41);
  g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, 1024, 256);
  // The side: a rib every 28 cm, lit on one edge.
  for (let i = 0; i < 44; i++) {
    const x = (i / 44) * 512, w = 512 / 44;
    const s = g.createLinearGradient(x, 0, x + w, 0);
    s.addColorStop(0, '#8e8e8e'); s.addColorStop(0.2, '#f4f4f4'); s.addColorStop(0.5, '#e2e2e2'); s.addColorStop(0.75, '#a4a4a4'); s.addColorStop(1, '#8e8e8e');
    g.fillStyle = s; g.fillRect(x, 14, w + 1, 228);
  }
  // The doors: four panels, the locking bars.
  g.fillStyle = '#dedede'; g.fillRect(512, 0, 256, 256);
  for (const x of [518, 644]) { g.fillStyle = '#c4c4c4'; g.fillRect(x, 16, 118, 224); g.fillStyle = '#d8d8d8'; for (const y of [24, 98, 172]) g.fillRect(x + 8, y, 102, 60); }
  g.fillStyle = '#6f6f6f';
  for (const x of [546, 604, 672, 730]) { g.fillRect(x, 12, 6, 232); g.fillRect(x - 10, 138, 26, 7); }
  g.fillStyle = '#3a3a3a'; g.fillRect(638, 12, 4, 232);
  // The roof.
  for (let i = 0; i < 30; i++) { g.fillStyle = i % 2 ? '#c9c9c9' : '#dcdcdc'; g.fillRect(768 + i * 256 / 30, 0, 256 / 30 + 1, 256); }
  // The frame round each, and rust running down from it.
  g.fillStyle = '#9c9c9c';
  for (const [x, w] of [[0, 512], [512, 256], [768, 256]]) {
    g.fillRect(x, 0, w, 13); g.fillRect(x, 243, w, 13); g.fillRect(x, 0, 8, 256); g.fillRect(x + w - 8, 0, 8, 256);
    for (let k = 0; k < w / 22; k++) {
      const rx = x + rng() * w, h = 12 + rng() * 60;
      g.fillStyle = `rgba(96,58,34,${0.12 + rng() * 0.22})`;
      g.fillRect(rx, rng() < 0.7 ? 10 : 180, 1.5 + rng() * 4, h);
    }
    g.fillStyle = '#9c9c9c';
  }
  _tex = new THREE.CanvasTexture(c);
  _tex.colorSpace = THREE.SRGBColorSpace;
  _tex.anisotropy = 4;
  return _tex;
}

/** The ship, bow down the river: hull, deckhouse aft, hatches and their containers. Its own frame, +z the bow, turned into the city's. */
function buildShip(W, b, boxes, S, rng) {
  const hb = S.beam / 2, D = S.deck, L = S.len / 2;
  const local = new MeshBuilder();
  // Across at each station: keel, bilge, the boot top's two edges, the deck edge, a bulwark, and in to the middle of the deck.
  const st = (z, k, up, rake = 0) => ({
    z, pts: [[0, -2.4], [hb * k * 0.82, -2.4], [hb * k * 0.97, -1.2], [hb * k, 0.35], [hb * k, 0.5], [hb * k, D + up - 0.5], [hb * k + 0.06, D + up], [hb * k + 0.06, D + up + 1 + rake],
      [Math.max(0, hb * k - 0.2), D + up + 1 + rake], [Math.max(0, hb * k - 0.2), D + up], [0, D + up]],
  });
  const secs = [st(-L, 0.72, 0.3), st(-L + 3, 0.92, 0.2), st(-L + 9, 1, 0), st(L - 22, 1, 0), st(L - 14, 0.86, 0.5), st(L - 7, 0.58, 1.2), st(L - 2.2, 0.24, 1.8), st(L, 0.02, 2.2)];
  const paint = [0x7a2a22, 0x7a2a22, 0x7a2a22, 0xe8e6de, 0x1d3557, 0xe8e6de, 0x1d3557, 0xe8e6de, 0x1d3557, 0x6d4a3a];
  local.addLoft(secs, (j) => (j < 0 ? 0x1d3557 : paint[j]));
  // The deckhouse: five floors of windows, the wheelhouse with its wings, the funnel, masts, lifeboats.
  const hz = -L + 12, house = 0xeeebe2, glass = 0x1c2a38;
  local.addBox(11, 13, 10, 0, D + 6.5, hz, house);
  for (let k = 0; k < 4; k++) for (const s of [1, -1]) {
    local.addBox(9.4, 0.9, 0.1, 0, D + 2.2 + k * 2.6, hz + 5.02 * s, glass);
    local.addBox(0.1, 0.9, 8.4, 5.52 * s, D + 2.2 + k * 2.6, hz, glass);
  }
  local.addBox(S.beam + 0.6, 2.8, 6.4, 0, D + 14.4, hz + 1.4, house);
  local.addBox(S.beam - 0.6, 1.2, 0.1, 0, D + 14.8, hz + 4.64, glass);
  local.addBox(S.beam + 1, 0.3, 7, 0, D + 15.95, hz + 1.4, 0x9a3b2a);
  local.addTaperedBox(3.4, 6.5, 4, 0, D + 16, hz - 4, 0x1d3557, 0.86, 0.86);
  local.addBox(3.36, 1.2, 3.9, 0, D + 17, hz - 4, 0xe8e6de);
  local.addBox(0.3, 7, 0.3, 0, D + 19, hz + 1.5, 0xd8d8d8);
  local.addBox(3.6, 0.2, 0.3, 0, D + 21, hz + 1.5, 0xd8d8d8);
  for (const s of [1, -1]) local.addTaperedBox(2.2, 1.5, 5.4, 6.3 * s, D + 8, hz - 1, 0xe0622a, 0.6, 0.8);
  // The foremast, the winches and the anchors' hawse.
  local.addBox(0.4, 9, 0.4, 0, D + 5.4, L - 9, 0xd8d8d8);
  local.addBox(2.6, 1.2, 1.6, 0, D + 1.4, L - 12.5, 0x50585e);
  for (const s of [1, -1]) local.addBox(0.3, 1.1, 1.4, hb * 0.66 * s, D - 0.6, L - 9, 0x2a2d31);
  // The hatches, and the containers on them: five across, four bays.
  const bays = SHIP_BAYS;
  for (const z of bays) local.addBox(CW * 5 + 0.2, 0.9, CL + 0.3, 0, D + 0.45, z, 0x5a6066);
  const m = new THREE.Matrix4().makeRotationY(S.heading).setPosition(S.x, S.y, S.z);
  const g = local.build();
  addColoured(b, g, m);
  const world = (lx, lz) => ({ x: S.x + S.nx * lx + S.tx * lz, z: S.z + S.nz * lx + S.tz * lz });
  bays.forEach((z, i) => {
    const high = SHIP_HIGH[i], top = [];
    for (let k = 0; k < 5; k++) top.push(high - (rng() < 0.35 ? 1 : 0));
    for (let k = 0; k < 5; k++) {
      const p = world((k - 2) * CW, z);
      for (let l = 0; l < top[k]; l++) {
        // Their +n side: (-uz, ux) of the ship's own line, which is away from the quay.
        container(boxes, p.x, S.y + D + 0.9 + CH / 2 + l * CH, p.z, S.tx, S.tz, COLOURS[randInt(rng, 0, COLOURS.length - 1)],
          { top: l === top[k] - 1, plus: k === 0 || top[k - 1] <= l, minus: k === 4 || top[k + 1] <= l });
      }
    }
  });
  // Solid: the hull to a little short of the bow, the bow in two narrower pieces, the deckhouse and the stacks.
  const solid = (w, h, d, y, lz) => { const p = world(0, lz); addStaticBox(W, p.x, S.y + y, p.z, w / 2, h / 2, d / 2, GROUP.BUILDING, S.heading); };
  solid(S.beam, D + 3.4, S.len - 14, (D - 1.4) / 2, -7);
  solid(S.beam * 0.72, D + 3.4, 8, (D - 1.4) / 2, L - 11);
  solid(S.beam * 0.36, D + 3.4, 7, (D - 1.4) / 2, L - 4.5);
  solid(11, 16, 10, D + 8, hz);
  solid(CW * 5, 8.7, bays[3] - bays[0] + CL, D + 0.9 + 4.3, (bays[0] + bays[3]) / 2);
}

/** A built geometry, its own colours kept, moved into another builder. */
function addColoured(b, g, m) {
  const n = g.attributes.position.count, at = b.col.length;
  b.addGeometry(g, m, 0xffffff);
  const c = g.attributes.color.array;
  for (let i = 0; i < n * 3; i++) b.col[at + i] = c[i];
  g.dispose();
}

/** Her name, on both bows and across the stern. */
function shipNames(S) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#f2efe6';
  g.font = '700 46px Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('ASHFIELD TRADER', 256, 34);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mat = new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const out = [];
  for (const s of [1, -1]) {
    const lz = S.len / 2 - 31, lx = (S.beam / 2 + 0.05) * s;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(14, 1.75), mat);
    m.position.set(S.x + S.nx * lx + S.tx * lz, S.y + S.deck - 1.7, S.z + S.nz * lx + S.tz * lz);
    m.rotation.y = Math.atan2(S.nx * s, S.nz * s);
    m.name = 'ship-name';
    out.push(m);
  }
  const st = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 1.05), mat), lz = -S.len / 2 - 0.05;
  st.position.set(S.x + S.tx * lz, S.y + S.deck - 1.2, S.z + S.tz * lz);
  st.rotation.y = Math.atan2(-S.tx, -S.tz);
  st.name = 'ship-name';
  out.push(st);
  return out;
}
