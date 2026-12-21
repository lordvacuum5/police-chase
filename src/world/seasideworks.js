// Kilnworth's works, east of the Black Carn (world/seaside.js builds the ground and the roads, world/seasidetown.js the terraces):
// the power station under the dam, its cooling towers and chimney; the steelworks, its blast furnace, sheds, chimneys, gasometer
// and the conveyor up from the railway; the dam's face, parapets and valve tower; pylons marching up the mountain; steam, and red
// lights on the chimneys at night.
//
// The far side of the tunnel, "almost like a different map ... completely different". Of the ideas put for it: "Industrial valley"
// -- the reservoir, the power station, the steelworks -- and "no sea, all inland".

import * as THREE from 'three';
import { MeshBuilder, vertexColorMaterial } from './common.js';
import { chunkMesh } from './chunks.js';
import { buildingDetail } from './buildtex.js';
import { addWindows, litWindows } from './windows.js';
import { GROUP, addStaticBox, RAPIER, groups } from '../physics/world.js';
import { liftBuilder, footing } from './wexbury.js';
import { lerp, TAU } from '../util/math.js';
import { DAM, LAKE } from './seasideplan.js';

/** Where the works stand, before the ground is made: their yards levelled (flatten) and paved. */
export function planWorks() {
  const power = { x: 1075, z: -418 }, steel = { x: 1075, z: 262 };
  const estatePads = ESTATES.flatMap((e) => e.pads.map(([x, z, r]) => ({ x, z, r, fade: 40 })));
  return {
    power, steel, estates: ESTATES,
    pads: [{ x: power.x, z: power.z, r: 150, fade: 50 }, { x: steel.x, z: steel.z, r: 165, fade: 50 }, ...estatePads],
    yards: [{ x: power.x, z: power.z - 10, r: 118 }, { x: steel.x, z: steel.z, r: 138 }, ...estatePads.map((p) => ({ x: p.x, z: p.z, r: p.r - 4 }))],
  };
}

/**
 * The industrial estates: "I want more industrial buildings, like more ... less just green open space." Each a run of lots along a
 * road (`along`: the road's line, x from x0 to x1 at z, or z from z0 to z1 at x), on one side or both, its ground levelled (`pads`).
 * Gasworks Road and Brickworks Lane are their own roads (world/seasideplan.js); the others front the Kilnworth Road and the Carn Road.
 */
export const ESTATES = [
  { name: 'Gasworks Road', along: { z: -92, x0: 880, x1: 1235 }, sides: [-1, 1], pads: [[930, -94, 72], [1040, -94, 72], [1150, -94, 72], [1210, -94, 60]], rows: 2, gas: true },
  { name: 'Brickworks Lane', along: { z: 618, x0: 640, x1: 850 }, sides: [-1, 1], pads: [[800, 618, 62], [690, 616, 62]], rows: 2, bricks: true },
  { name: 'the Kilnworth Road', along: { x: 845, z0: 330, z1: 480 }, sides: [-1], pads: [[780, 405, 56]] },
  { name: 'the Carn Road', along: { z: -258, x0: 640, x1: 790 }, sides: [-1], pads: [[715, -300, 50]] },
];

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);

/** A cooling tower's skin, a hyperboloid: wide at the foot, waisted three-quarters up, flaring a little to the lip. */
function towerGeo(r0, h, inner = false) {
  const tw = 0.78, waist = r0 / 1.6, c = tw / Math.sqrt(1.6 * 1.6 - 1), pts = [];
  for (let k = 0; k <= 14; k++) {
    const t = k / 14, r = waist * Math.sqrt(1 + ((t - tw) / c) ** 2) - (inner ? 0.7 : 0);
    pts.push(new THREE.Vector2(r, t * h));
  }
  if (inner) pts.reverse();
  const g = new THREE.LatheGeometry(pts, 28);
  return g;
}

export function buildWorks(ctx) {
  const W = ctx.sim.world, at = ctx.at, wk = ctx.works, graph = ctx.graph;
  const b = new MeshBuilder(), lit = new MeshBuilder(), pieces = [], litPieces = [];
  const meshes = [], movers = [], night = [], names = [];
  const solidCyl = (x, y, z, r, h) => {
    const body = W.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
    W.createCollider(RAPIER.ColliderDesc.cylinder(h / 2, r).setFriction(0.8).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
  };
  // Everything below built from the ground at its own foot (lo) up.
  const piece = (fn, x, z, lo) => { const s = b.vertexCount; fn(); pieces.push([s, b.vertexCount, x, z, lo]); };
  const geo = (g, x, y, z, colour, rx = 0, ry = 0, rz = 0) => {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _v.set(x, y, z); _m.compose(_v, _q, _s);
    b.addGeometry(g, _m, colour);
  };
  const redLamps = [];

  // ---------------------------------------------------------------- the power station
  const P = wk.power, lo = at(P.x, P.z);
  // The turbine hall along the road, brick, long windows; the boiler house behind it, taller.
  const hall = { x: P.x - 12, z: P.z - 56, w: 112, d: 36, h: 30 };
  piece(() => {
    b.addBox(hall.w, hall.h, hall.d, hall.x, hall.h / 2, hall.z, 0x6b4636);
    b.addTaperedBox(hall.w + 1, 4, hall.d + 1, hall.x, hall.h + 2, hall.z, 0x34383c, 1, 0.15);
    b.addBox(48, 42, 30, hall.x + 30, 21, hall.z + 30, 0x5e3f31);
    b.addBox(49, 1.2, 31, hall.x + 30, 42.6, hall.z + 30, 0x2c2f33);
  }, hall.x, hall.z, lo);
  {
    const s0 = b.vertexCount, l0 = lit.vertexCount;
    addWindows(b, lit, hall.x, hall.z, hall.w, hall.h, hall.d, 0, 0, 1, 'shop');
    pieces.push([s0, b.vertexCount, hall.x, hall.z, lo + 12]);
    litPieces.push([l0, lit.vertexCount, hall.x, hall.z, lo + 12]);
  }
  addStaticBox(W, hall.x, lo + hall.h / 2, hall.z, hall.w / 2, hall.h / 2, hall.d / 2, GROUP.BUILDING);
  addStaticBox(W, hall.x + 30, lo + 21, hall.z + 30, 24, 21, 15, GROUP.BUILDING);
  // The chimney, red and white bands at its top.
  const ch = { x: hall.x + 76, z: hall.z + 14, h: 140 };
  piece(() => {
    geo(new THREE.CylinderGeometry(4.2, 6.6, ch.h, 18, 1, true), ch.x, ch.h / 2, ch.z, 0x9b968c);
    for (let k = 0; k < 4; k++) geo(new THREE.CylinderGeometry(4.3, 4.4, 4, 18, 1, true), ch.x, ch.h - 2 - k * 8, ch.z, k % 2 ? 0xf0f0ea : 0xb52a22);
  }, ch.x, ch.z, lo);
  solidCyl(ch.x, lo + ch.h / 2, ch.z, 6, ch.h);
  redLamps.push([ch.x, lo + ch.h + 0.6, ch.z]);
  // Three cooling towers in a row behind it, south of the hall.
  const towers = [];
  for (let k = 0; k < 3; k++) {
    const t = { x: P.x - 95 + k * 92, z: P.z + 52 + (k === 1 ? 14 : 0), r: 25, h: 64 };
    towers.push(t);
    piece(() => {
      geo(towerGeo(t.r, t.h), t.x, 0, t.z, 0xbdb8ad);
      geo(towerGeo(t.r, t.h, true), t.x, 0, t.z, 0x77736b);
      // The stain round the lip, and the legs it stands on.
      geo(new THREE.CylinderGeometry(t.r / 1.6 * 1.06 + 0.05, t.r / 1.6 * 1.04 + 0.05, 5, 28, 1, true), t.x, t.h - 2.5, t.z, 0x8e8a81);
      for (let a = 0; a < 16; a++) {
        const aa = (a / 16) * TAU;
        b.addBox(1.1, 5, 1.1, t.x + Math.cos(aa) * (t.r - 0.8), 2.5, t.z + Math.sin(aa) * (t.r - 0.8), 0x9a968d, aa);
      }
    }, t.x, t.z, at(t.x, t.z) - 0.5);
    solidCyl(t.x, at(t.x, t.z) + t.h / 2, t.z, t.r * 0.82, t.h);
  }
  // Coal: heaps by the railway's sidings, and a long conveyor to the boiler house.
  for (const [x, z, r, h] of [[P.x + 150, P.z + 40, 20, 10], [P.x + 158, P.z + 95, 17, 8], [P.x + 140, P.z - 10, 14, 7]]) {
    const g0 = at(x, z);
    piece(() => geo(new THREE.ConeGeometry(r, h, 12), x, h / 2 - 0.4, z, 0x1f1e1d), x, z, g0);
    const body = W.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, g0 + h - r * 1.25, z));
    W.createCollider(RAPIER.ColliderDesc.ball(r * 1.25).setFriction(0.9).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
  }
  // The switchyard: transformers behind a fence.
  for (let i = 0; i < 4; i++) {
    const x = hall.x - 40 + i * 13, z = hall.z + 34;
    piece(() => { b.addBox(5, 4.5, 4, x, 2.25, z, 0x6d7478); b.addBox(1.2, 3, 1.2, x, 6, z, 0x9aa0a3); }, x, z, at(x, z));
    addStaticBox(W, x, at(x, z) + 2.25, z, 2.5, 2.25, 2, GROUP.BUILDING);
  }
  // Steam off the towers, rising and thinning.
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  for (const t of towers) {
    const top = at(t.x, t.z) + t.h;
    for (let k = 0; k < 7; k++) {
      const mat = new THREE.MeshLambertMaterial({ color: 0xf4f4f2, transparent: true, opacity: 0.4, depthWrite: false });
      const p = new THREE.Mesh(puffGeo, mat);
      p.name = 'extras';
      const ph = k / 7, drift = 0.6 + 0.4 * Math.sin(k * 2.1);
      movers.push((time) => {
        const f = (time * 0.05 + ph) % 1;
        p.position.set(t.x + f * 30 * drift, top + 4 + f * 55, t.z - f * 12);
        p.scale.setScalar(11 + f * 20);
        mat.opacity = 0.42 * (1 - f) * Math.min(1, f * 6);
      });
      meshes.push(p);
    }
  }
  names.push('steam');

  // ---------------------------------------------------------------- the steelworks
  const S = wk.steel, slo = at(S.x, S.z);
  // The sheds south of the Works Road: the rolling mill and the melting shop, corrugated, pitched roofs.
  for (const [x, z, w, d, h] of [[S.x - 110, S.z - 82, 124, 40, 22], [S.x + 28, S.z - 86, 112, 42, 25]]) {
    piece(() => {
      b.addBox(w, h, d, x, h / 2, z, 0x56626c);
      b.addTaperedBox(w + 1.5, 6, d + 1.5, x, h + 3, z, 0x3a4046, 1, 0.08);
      b.addBox(14, 9, 0.3, x - w / 4, 4.5, z + d / 2 + 0.1, 0x2b2f33);
    }, x, z, slo);
    addStaticBox(W, x, slo + h / 2, z, w / 2, h / 2, d / 2, GROUP.BUILDING);
  }
  // The blast furnace north of the road: the stack, its hot-blast stoves beside it, the cast house at its foot, the skip incline up.
  const F = { x: S.x + 85, z: S.z + 78 };
  piece(() => {
    geo(new THREE.CylinderGeometry(7, 9.5, 34, 18), F.x, 17, F.z, 0x4b3a31);
    geo(new THREE.CylinderGeometry(4.2, 7, 12, 16), F.x, 40, F.z, 0x5a463a);
    geo(new THREE.CylinderGeometry(2.2, 4.2, 8, 12), F.x, 50, F.z, 0x3d322c);
    for (let k = 0; k < 4; k++) {
      const a = k * TAU / 4 + 0.4;
      geo(new THREE.CylinderGeometry(0.9, 0.9, 22, 8), F.x + Math.cos(a) * 4.5, 52, F.z + Math.sin(a) * 4.5, 0x4a3d35, Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
    }
    for (let k = 0; k < 3; k++) {
      const x = F.x + 26 + k * 13, z = F.z - 10;
      geo(new THREE.CylinderGeometry(5, 5, 34, 16), x, 17, z, 0x6a5143);
      geo(new THREE.SphereGeometry(5, 14, 8, 0, TAU, 0, Math.PI / 2), x, 34, z, 0x6a5143);
    }
    b.addBox(54, 16, 26, F.x - 40, 8, F.z, 0x5b4a3e);
    b.addTaperedBox(55, 4, 27, F.x - 40, 18, F.z, 0x33373b, 1, 0.12);
  }, F.x, F.z, slo);
  solidCyl(F.x, slo + 22, F.z, 9, 44);
  for (let k = 0; k < 3; k++) solidCyl(F.x + 26 + k * 13, slo + 19, F.z - 10, 5, 38);
  addStaticBox(W, F.x - 40, slo + 8, F.z, 27, 8, 13, GROUP.BUILDING);
  // The conveyor up to the stack's top from the ore bunkers by the railway: a gallery on trestles.
  {
    const ax = F.x + 120, az = F.z - 46, ay = 3, bx = F.x + 6, bz = F.z, by = 46;
    const dx = bx - ax, dz = bz - az, dy = by - ay, L = Math.hypot(dx, dy, dz), yaw = Math.atan2(dx, dz), pitch = -Math.asin(dy / L);
    piece(() => {
      geo(new THREE.BoxGeometry(2.8, 2.6, L), (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, 0x7c6a58, pitch, yaw, 0);
      b.addBox(14, 8, 10, ax, 4, az, 0x4e4a45, yaw);
      for (let k = 1; k < 6; k++) {
        const t = k / 6, x = lerp(ax, bx, t), z = lerp(az, bz, t), y = lerp(ay, by, t);
        b.addBox(1.2, y, 1.2, x, y / 2, z, 0x6a5c4e, yaw);
      }
    }, F.x, F.z, slo);
    for (let k = 1; k < 6; k++) {
      const t = k / 6, x = lerp(ax, bx, t), z = lerp(az, bz, t), y = lerp(ay, by, t);
      addStaticBox(W, x, slo + y / 2, z, 0.6, y / 2, 0.6, GROUP.PROP, yaw);
    }
    addStaticBox(W, ax, slo + 4, az, 7, 4, 5, GROUP.BUILDING, yaw);
  }
  // Two chimneys over the melting shop.
  for (const [x, z, r, h] of [[S.x + 120, S.z - 70, 4.5, 88], [S.x + 136, S.z - 46, 3.6, 72]]) {
    piece(() => {
      geo(new THREE.CylinderGeometry(r * 0.7, r, h, 14, 1, true), x, h / 2, z, 0x6e5446);
      geo(new THREE.CylinderGeometry(r * 0.72, r * 0.74, 3, 14, 1, true), x, h - 1.5, z, 0x2a2420);
    }, x, z, slo);
    solidCyl(x, slo + h / 2, z, r, h);
    redLamps.push([x, slo + h + 0.6, z]);
  }
  // The gasometer at the yard's west end: the holder inside its frame of columns, two rings round them.
  const G = { x: S.x - 140, z: S.z + 84, r: 24, h: 30 };
  piece(() => {
    geo(new THREE.CylinderGeometry(G.r, G.r, G.h, 30), G.x, G.h / 2, G.z, 0x46594b);
    geo(new THREE.CylinderGeometry(G.r * 0.9, G.r, 2.5, 30), G.x, G.h + 1.25, G.z, 0x3c4d41);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * TAU;
      b.addBox(0.9, G.h + 8, 0.9, G.x + Math.cos(a) * (G.r + 2), (G.h + 8) / 2, G.z + Math.sin(a) * (G.r + 2), 0x7a3a2c, a);
    }
    for (const y of [G.h * 0.55, G.h + 7.6]) geo(new THREE.TorusGeometry(G.r + 2, 0.35, 4, 40), G.x, y, G.z, 0x7a3a2c, Math.PI / 2, 0, 0);
  }, G.x, G.z, at(G.x, G.z));
  solidCyl(G.x, at(G.x, G.z) + G.h / 2, G.z, G.r + 2.4, G.h);

  // ---------------------------------------------------------------- the dam
  // Its face: concrete laid on the ground's own face (seasideplan.js shapes it), with the joints between the blocks; the upstream
  // wall down into the water; a parapet each side of the road over it, the downstream one low -- push something over it and it
  // goes a long way down -- and lamps; the valve tower out in the water.
  {
    const conc = new MeshBuilder();
    const x0 = DAM.x0 - 4, x1 = DAM.x1 + 4, STEP = 3;
    for (let x = x0; x < x1; x += STEP) {
      const xa = x, xb = Math.min(x1, x + STEP);
      const block = Math.floor((x - x0) / 15) % 2 ? 0xb2ada2 : 0xa7a297;
      for (let z = DAM.z + 6; z < DAM.z + 34; z += 2) {
        const ya0 = at(xa, z), yb0 = at(xb, z), ya1 = at(xa, z + 2), yb1 = at(xb, z + 2);
        if (Math.max(ya0, yb0) < ya1 + 0.6 && z > DAM.z + 12) break;
        const s0 = conc.vertexCount;
        conc.addQuadY(xa, z, xb, z, xb, z + 2, xa, z + 2, 0, block);
        // addQuadY lays it flat at 0: set each corner to the face, a little proud of it.
        const p = conc.pos;
        for (let k = s0; k < conc.vertexCount; k++) p[k * 3 + 1] = at(p[k * 3], p[k * 3 + 2]) + 0.22;
      }
    }
    conc.addBox(x1 - x0, 14, 1.6, (x0 + x1) / 2, DAM.top - 7, DAM.z - 6.4, 0xa29d92);
    const lampAt = [];
    for (const [z, h, side] of [[DAM.z + 4.6, 0.75, 1], [DAM.z - 4.6, 1.05, -1]]) {
      conc.addBox(x1 - x0 + 4, h, 0.6, (x0 + x1) / 2, DAM.top + h / 2, z, 0xc4bfb3);
      addStaticBox(W, (x0 + x1) / 2, DAM.top + h / 2, z, (x1 - x0) / 2 + 2, h / 2 + 0.15, 0.3, GROUP.BUILDING);
      if (side > 0) for (let x = x0 + 10; x < x1; x += 22) lampAt.push([x, z]);
    }
    for (const [x, z] of lampAt) {
      conc.addBox(0.22, 6, 0.22, x, DAM.top + 3.6, z, 0x40454a);
      conc.addBox(0.4, 0.3, 1.2, x, DAM.top + 6.5, z - 0.5, 0x40454a);
      addStaticBox(W, x, DAM.top + 3, z, 0.15, 3, 0.15, GROUP.PROP);
    }
    // The valve tower, its footbridge from the dam.
    const vx = LAKE.x + 36, vz = DAM.z - 34;
    conc.addGeometry(new THREE.CylinderGeometry(4.6, 5.2, DAM.top + 8 - (LAKE.level - 8), 20), new THREE.Matrix4().makeTranslation(vx, (DAM.top + 8 + LAKE.level - 8) / 2, vz), 0xb3ad9f);
    conc.addGeometry(new THREE.ConeGeometry(5.4, 3, 20), new THREE.Matrix4().makeTranslation(vx, DAM.top + 9.5, vz), 0x4a4f54);
    conc.addBox(1.8, 0.4, vz - (DAM.z - 6) - 4.6, vx, DAM.top + 0.6, (vz + DAM.z - 6 + 4.6) / 2 - 2.3, 0x8c877c);
    solidCyl(vx, (DAM.top + 8 + LAKE.level - 8) / 2, vz, 5, DAM.top + 8 - (LAKE.level - 8));
    const m = new THREE.Mesh(conc.build(), vertexColorMaterial());
    m.name = 'extras';
    m.castShadow = true;
    m.receiveShadow = true;
    buildingDetail(m, 'concrete');
    meshes.push(m);
  }

  // ---------------------------------------------------------------- pylons
  // Down from the power station, across the valley floor and up the Black Carn's east face to its top, carrying the power over to
  // Saltmouth.
  {
    const wire = [];
    // From the switchyard west, well south of the dam: strung north of the hall they crossed the dam's face.
    const route = [[hall.x - 60, hall.z + 40]];
    for (let x = hall.x - 180; x > 120; x -= 125) route.push([x, hall.z + 30 - (hall.x - x) * 0.1]);
    const towersAt = [];
    for (let [x, z] of route) {
      // Not on a road: nudged along the line until it is clear.
      let tries = 0;
      while (tries++ < 8 && graph.overlapsRoad(x, z, 9, 9, 0, 3)) x -= 9;
      const g0 = at(x, z), H = 38;
      const drop = g0 - footing(at, x, z, 7.6, 7.6, 0).lo + 0.6;
      towersAt.push({ x, z, top: g0 + H - 4 });
      piece(() => {
        b.addTaperedBox(7, H, 7, x, H / 2, z, 0x868c90, 0.18, 0.18);
        // Its concrete footing, down to the lowest ground under it: on the mountain one side hung in the air.
        b.addBox(7.6, drop + 0.6, 7.6, x, (0.6 - drop) / 2, z, 0x8a867d);
        for (const [y, w] of [[H - 4, 15], [H - 10, 18], [H - 16, 13]]) b.addBox(w, 0.7, 1, x, y, z, 0x868c90, Math.PI / 2);
      }, x, z, g0 - 0.3);
      addStaticBox(W, x, g0 + H / 2, z, 1.6, H / 2, 1.6, GROUP.BUILDING);
    }
    for (let k = 0; k < towersAt.length - 1; k++) {
      const a = towersAt[k], c = towersAt[k + 1];
      for (const [off, dy] of [[-7, 0], [7, 0], [-9, -6], [9, -6], [-6.5, -12], [6.5, -12]]) {
        const N = 10, L = Math.hypot(c.x - a.x, c.z - a.z) || 1;
        for (let i = 0; i < N; i++) {
          const t0 = i / N, t1 = (i + 1) / N, sag = (t) => -Math.sin(t * Math.PI) * L * 0.035;
          wire.push(lerp(a.x, c.x, t0), lerp(a.top, c.top, t0) + dy + sag(t0), lerp(a.z, c.z, t0) + off,
            lerp(a.x, c.x, t1), lerp(a.top, c.top, t1) + dy + sag(t1), lerp(a.z, c.z, t1) + off);
        }
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x2a2c2e }));
    lines.name = 'extras';
    meshes.push(lines);
  }

  // ---------------------------------------------------------------- things to find
  // A police car stuck on the lip of the middle cooling tower: nobody knows how.
  {
    const t = towers[1], y = at(t.x, t.z) + t.h + 0.2, x = t.x, z = t.z - t.r / 1.6 * 1.05;
    const car = new MeshBuilder();
    car.addTaperedBox(2, 0.8, 4.6, 0, 0.75, 0, 0xf2f2f2, 1, 1);
    car.addTaperedBox(1.8, 0.65, 2.4, 0, 1.45, -0.2, 0x1d2a44, 0.85, 0.8);
    car.addBox(1.2, 0.18, 0.4, 0, 1.86, -0.2, 0x2244ff);
    car.addBox(2.02, 0.22, 4.62, 0, 0.62, 0, 0x1a5cd6);
    for (const [ox, oz] of [[-0.9, 1.4], [0.9, 1.4], [-0.9, -1.4], [0.9, -1.4]]) car.addBox(0.3, 0.7, 0.7, ox, 0.35, oz, 0x111111);
    const m = new THREE.Mesh(car.build(), vertexColorMaterial());
    m.position.set(x, y, z);
    m.rotation.set(0.25, 0.9, 0.12);
    m.name = 'extras';
    m.castShadow = true;
    meshes.push(m);
    names.push('police car on a cooling tower');
  }
  // At night: something in the reservoir, two green eyes.
  {
    const n = new MeshBuilder();
    for (let k = 0; k < 4; k++) n.addTaperedBox(1.6 - k * 0.2, 1.8, 1.6 - k * 0.2, 0, 0.9 + k * 1.6, -k * 0.7, 0x1f3a2a, 0.85, 0.85, 0);
    n.addTaperedBox(1.4, 1, 2.4, 0, 7.4, -3.4, 0x1f3a2a, 0.8, 0.6, 0);
    const neck = new THREE.Mesh(n.build(), vertexColorMaterial());
    const eyes = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.25, 0.25), new THREE.MeshBasicMaterial({ color: 0x7dff6a }));
    eyes.position.set(0, 7.7, -4.5);
    const monster = new THREE.Group();
    monster.add(neck, eyes);
    const mx = LAKE.x - 70, mz = LAKE.z - 30;
    monster.position.set(mx, LAKE.level - 0.6, mz);
    monster.visible = false;
    monster.name = 'extras';
    night.push(monster);
    movers.push((t) => { monster.position.y = LAKE.level - 0.6 + Math.sin(t * 0.5) * 0.5; monster.rotation.y = 2.2 + Math.sin(t * 0.21) * 0.5; });
    meshes.push(monster);
    names.push('reservoir monster (night)');
  }

  // Red lights on the chimneys' tops at night, and the furnace's glow.
  {
    const red = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    const lg = new THREE.BoxGeometry(1.1, 1.1, 1.1);
    for (const [x, y, z] of redLamps) {
      const l = new THREE.Mesh(lg, red);
      l.position.set(x, y, z);
      l.visible = false;
      l.name = 'extras';
      night.push(l);
      meshes.push(l);
    }
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.6, 12), new THREE.MeshBasicMaterial({ color: 0xff8a2a }));
    glow.position.set(F.x, slo + 54.4, F.z);
    glow.visible = false;
    glow.name = 'extras';
    night.push(glow);
    meshes.push(glow);
  }

  // ---------------------------------------------------------------- the estates
  buildEstates(ctx, b, lit, piece, litPieces, geo, solidCyl, redLamps);
  names.push('industrial estates');

  liftBuilder(lit, litPieces, at);
  const litMesh = litWindows(lit);
  if (litMesh) meshes.push(litMesh);
  liftBuilder(b, pieces, at);
  const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
  mesh.name = 'town';
  buildingDetail(mesh, 'concrete');
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  meshes.push(chunkMesh(mesh, 250));
  const t0 = performance.now();
  return {
    meshes,
    names,
    towers,
    update() { const t = (performance.now() - t0) / 1000; for (const f of movers) f(t); },
    setNight(on) { for (const o of night) o.visible = !!on; },
  };
}


/** Lots along each estate's road, each something different: sheds, a saw-tooth factory, a warehouse, tanks, an office, kilns. */
function buildEstates(ctx, b, lit, piece, litPieces, geo, solidCyl, redLamps) {
  const W = ctx.sim.world, at = ctx.at, graph = ctx.graph, rng = ctx.lrng || Math.random;
  const r = (a, c) => a + (c - a) * rng();
  const SHED = [0x56626c, 0x6b6f66, 0x7a5a44, 0x4f5a52, 0x8a8478, 0x5c4b40];
  for (const E of ctx.works.estates) {
    const A = E.along, alongX = A.z !== undefined;
    const a0 = alongX ? A.x0 : A.z0, a1 = alongX ? A.x1 : A.z1;
    for (const side of E.sides) for (let row = 0; row < (E.rows || 1); row++) {
      let t = a0 + r(0, 8) + row * 14;
      let k = 0;
      while (t < a1 - 20) {
        const len = r(28, 52), dep = r(24, row ? 34 : 40), gap = r(8, 16);
        const c = t + len / 2, off = side * (11 + row * 50 + dep / 2);
        const x = alongX ? c : A.x + off, z = alongX ? A.z + off : c;
        const w = alongX ? len : dep, d = alongX ? dep : len;
        t += len + gap;
        k++;
        if (graph.overlapsRoad(x, z, w / 2 + 2, d / 2 + 2, 0, 1)) continue;
        const lo = Math.min(at(x - w / 2, z - d / 2), at(x + w / 2, z - d / 2), at(x - w / 2, z + d / 2), at(x + w / 2, z + d / 2), at(x, z));
        const col = SHED[(k * 7 + (side > 0 ? 3 : 0)) % SHED.length];
        const kind = E.bricks && k % 3 === 1 ? 'kilns' : E.gas && k === 3 && side < 0 ? 'gas' : ['shed', 'saw', 'store', 'tanks', 'shed', 'office'][Math.floor(rng() * 6)];
        // Front to the road: the side facing it, for doors.
        const fx = alongX ? 0 : -side, fz = alongX ? -side : 0;
        if (kind === 'shed' || kind === 'store') {
          const h = r(8, 15);
          piece(() => {
            b.addBox(w, h, d, x, h / 2, z, col);
            if (kind === 'shed') b.addTaperedBox(w + 1, 4, d + 1, x, h + 2, z, 0x3a4046, alongX ? 1 : 0.12, alongX ? 0.12 : 1);
            else b.addBox(w + 0.6, 0.8, d + 0.6, x, h + 0.4, z, 0x2e3236);
            // Roller doors on the front, a loading bay's worth.
            for (let i = -1; i <= 1; i += 2) {
              const dx = alongX ? i * w / 5 : fx * (w / 2 + 0.1), dz = alongX ? fz * (d / 2 + 0.1) : i * d / 5;
              b.addBox(alongX ? 6 : 0.3, 5.5, alongX ? 0.3 : 6, x + dx, 2.75, z + dz, 0x9ba1a3);
            }
          }, x, z, lo);
          addStaticBox(W, x, lo + h / 2, z, w / 2, h / 2, d / 2, GROUP.BUILDING);
        } else if (kind === 'saw') {
          // A factory with a saw-tooth roof, north lights, and its own chimney at the back.
          const h = r(7, 10), n = Math.max(3, Math.round((alongX ? d : w) / 8));
          piece(() => {
            b.addBox(w, h, d, x, h / 2, z, 0x7b4a36);
            for (let i = 0; i < n; i++) {
              const u = -0.5 + (i + 0.5) / n;
              if (alongX) b.addTaperedBox(w, 4, d / n, x, h + 2, z + u * d, 0x3c4247, 1, 0.05, 0, 0.45 * (d / n) / 2);
              else b.addTaperedBox(w / n, 4, d, x + u * w, h + 2, z, 0x3c4247, 0.05, 1);
            }
            geo(new THREE.CylinderGeometry(1.4, 2, 34, 10, 1, true), x - fx * (w / 2 - 4), 17, z - fz * (d / 2 - 4), 0x6e4a3a);
          }, x, z, lo);
          addStaticBox(W, x, lo + h / 2 + 1, z, w / 2, h / 2 + 1, d / 2, GROUP.BUILDING);
          solidCyl(x - fx * (w / 2 - 4), lo + 17, z - fz * (d / 2 - 4), 2, 34);
        } else if (kind === 'tanks') {
          // Storage tanks in a bund.
          const n = 2 + Math.floor(rng() * 3), tr = Math.min(w, d) / 4.6;
          for (let i = 0; i < n; i++) {
            const u = n === 1 ? 0 : -0.5 + i / (n - 1);
            const tx = x + (alongX ? u * (w - 2 * tr - 2) : 0), tz = z + (alongX ? 0 : u * (d - 2 * tr - 2)), th = r(8, 14);
            piece(() => {
              geo(new THREE.CylinderGeometry(tr, tr, th, 20), tx, th / 2, tz, i % 2 ? 0xd9d6cf : 0xb8bcb4);
              geo(new THREE.CylinderGeometry(tr * 0.96, tr, 1.2, 20), tx, th + 0.6, tz, 0x8f938c);
            }, tx, tz, lo);
            solidCyl(tx, lo + th / 2, tz, tr, th);
          }
          piece(() => b.addBox(w, 1, d, x, 0.5, z, 0x8d8a83), x, z, lo);
        } else if (kind === 'office') {
          // The works' offices: two storeys of brick with windows, a shed behind.
          const ow = alongX ? Math.min(w, 26) : Math.min(w, 14), od = alongX ? Math.min(d, 14) : Math.min(d, 26), h = 7.5;
          const ox = x, oz = z;
          piece(() => { b.addBox(ow, h, od, ox, h / 2, oz, 0x8a5a44); b.addBox(ow + 0.4, 0.6, od + 0.4, ox, h + 0.3, oz, 0x3a3a3a); }, ox, oz, lo);
          const l0 = lit.vertexCount;
          // Windows round it (world/windows.js: its front `fx, fz` at half `d` out, its ends at half `w`).
          piece(() => {
            if (alongX) addWindows(b, lit, ox, oz, ow, h, od, 0, 0, fz, 'shop');
            else addWindows(b, lit, ox, oz, od, h, ow, Math.PI / 2, fx, 0, 'shop');
          }, ox, oz, lo);
          litPieces.push([l0, lit.vertexCount, ox, oz, lo]);
          addStaticBox(W, ox, lo + h / 2, oz, ow / 2, h / 2, od / 2, GROUP.BUILDING);
        } else if (kind === 'gas') {
          // The gasworks' holder, the estate's name.
          const gr = Math.min(w, d) / 2 - 2, gh = 26;
          piece(() => {
            geo(new THREE.CylinderGeometry(gr, gr, gh, 28), x, gh / 2, z, 0x4b5e52);
            for (let i = 0; i < 12; i++) {
              const aa = (i / 12) * TAU;
              b.addBox(1, gh + 6, 1, x + Math.cos(aa) * (gr + 1.5), (gh + 6) / 2, z + Math.sin(aa) * (gr + 1.5), 0x5b6a72);
            }
          }, x, z, lo);
          solidCyl(x, lo + gh / 2, z, gr + 1, gh);
        } else if (kind === 'kilns') {
          // The brickworks: beehive kilns in a row and the square chimney they draw through.
          const n = 3, kr = Math.min(w, d) / 7;
          for (let i = 0; i < n; i++) {
            const u = -0.5 + (i + 0.5) / n;
            const kx = x + (alongX ? u * w : 0), kz = z + (alongX ? 0 : u * d);
            piece(() => {
              geo(new THREE.CylinderGeometry(kr, kr, 3, 16), kx, 1.5, kz, 0x9a5136);
              geo(new THREE.SphereGeometry(kr, 16, 8, 0, TAU, 0, Math.PI / 2), kx, 3, kz, 0x9a5136);
            }, kx, kz, lo);
            solidCyl(kx, lo + kr / 2 + 1.5, kz, kr, kr + 3);
          }
          const cx = x - fx * (w / 2 - 5), cz = z - fz * (d / 2 - 5);
          piece(() => { b.addTaperedBox(5, 46, 5, cx, 23, cz, 0x8a4630, 0.6, 0.6); }, cx, cz, lo);
          addStaticBox(W, cx, lo + 23, cz, 2.5, 23, 2.5, GROUP.BUILDING);
          redLamps.push([cx, lo + 46.6, cz]);
        }
        ctx.placed && ctx.placed.add(x, z, Math.max(w, d) / 2);
      }
    }
  }
}
