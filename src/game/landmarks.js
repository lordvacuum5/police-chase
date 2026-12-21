// The hospital, the fire station and the police station: one of each on every map, on the minimap, off a road you can drive in from.
//
// "On every map, I want you to put a hospital ... build a hospital. So make it look good, like a nice large one. And make
// sure it's all connected up and everything ... can you have it marked on the map as a hospital? Because I kind of want the
// map to be a little bit more informative." And: "I want you to add a fire station as well. Detailed fire station with that
// also displayed on the map, a bit like the repair station. Maybe have a fire helmet hat as the symbol." And: "a police station on
// every map".
//
// Measured from the middle of the map, or from where the map says its town is (Saltmouth's middle is a mountain: world/seaside.js
// `landmarkCentre`).
//
// Placed as the garage is (game/garage.js searchLot): a lot beside a straight road, clear ground, level on the hills, with
// the road running past its front. Not in the road graph, so the daily routes stay where they are; you drive in off the road
// as you do onto the garage's forecourt. After the garages, so they keep their places; from the middle of the map, not from
// where you start, so the daily challenge has them where every other day does.
import * as THREE from 'three';
import { MeshBuilder, vertexColorMaterial } from '../util/meshbuild.js';
import { GROUP, addStaticBox } from '../physics/world.js';
import { WORLD_HALF, CELL, GRID_N, KERB_H, SURF_PAVED } from '../world/common.js';
import { groundDetail } from '../world/groundtex.js';
import { buildingDetail } from '../world/buildtex.js';
import { searchLot, helipadCanvas } from './garage.js';

/** Footway between the road and a lot, m: the garage's. */
const GAP = 3;
/** Kept at least this far from a garage, m; the fire station this far from the hospital. */
const FROM_GARAGE = 300;
const FROM_HOSPITAL = 350;
/** The hospital's ground-level helipad, in the lot's frame, and its radius: where Air Rescue lands (game/airrescue.js). */
const H_PAD = { u: -15, v: -10, r: 7 };
/** The police station's roof pad, in its frame: on the main block (u -16..8, v 2..14), its top 8.1 m up. */
const P_PAD = { u: -4, v: 8, y: 8.1, r: 5.2 };

/** Where the landmarks are measured from: the map's middle, or its town's (Saltmouth). */
function centre(game) {
  return (game.world && game.world.__map && game.world.__map.landmarkCentre) || { x: 0, z: 0 };
}

/**
 * The fire station's six bays, where each stands along its front, m, yours first (game/emergency.js): "make the actual fire station just have
 * 6 fire engines ... make it the actual fire station bigger and just add 6, not another one." On the lot it has always had (40 by 30 m), so
 * nothing else on any map moves: a wider engine house, its offices upstairs, the doors 5.2 m apart (6 before; an engine is 2.5 wide).
 */
export const ENGINE_BAYS = [-6, -11.2, -0.8, -16.4, 4.4, 9.6];
const BAY_W = 5.2;

const TARMAC = 0x5f6268;
const LINE_WHITE = 0xd8dadd;

class Landmark {
  constructor(game, kind, L, D, score, fixed = null) {
    this.game = game;
    this.kind = kind;
    this.L = L;
    this.D = D;
    this.site = fixed ? Landmark._fixed(game, fixed) : searchLot(game, { L, D, score, hedges: true, dense: true })
      || searchLot(game, { L, D, score, anyFall: true, hedges: true, dense: true });
    if (this.site) this.site.heading = Math.atan2(-this.site.az, this.site.ax);
  }

  /** A site given (maps.js hospitalAt): its middle and the way along its road; the road's name from the nearest one. */
  static _fixed(game, f) {
    const e = game.graph.edgesNear(f.x - f.az * 30, f.z + f.ax * 30 * -1, 20).find((x) => x.name) || game.graph.edgesNear(f.x, f.z, 60).find((x) => x.name);
    return { cx: f.x, cz: f.z, ax: f.ax, az: f.az, nx: -f.az, nz: f.ax, roadName: e ? e.name : '' };
  }

  toWorld(u, v) {
    const s = this.site;
    return { x: s.cx + s.ax * u + s.nx * v, z: s.cz + s.az * u + s.nz * v };
  }

  toLocal(x, z) {
    const s = this.site, dx = x - s.cx, dz = z - s.cz;
    return { u: dx * s.ax + dz * s.az, v: dx * s.nx + dz * s.nz };
  }

  /** On the lot or across its way in: street furniture and verges keep off (game/streetprops.js, game/verges.js). */
  covers(x, z, margin = 0) {
    if (!this.site) return false;
    const { u, v } = this.toLocal(x, z);
    return Math.abs(u) <= this.L * 0.5 + margin && v >= -(this.D * 0.5 + GAP + 2) - margin && v <= this.D * 0.5 + margin;
  }

  get marker() { return this.site ? { ...this.toWorld(0, 0), kind: this.kind } : null; }

  /** The lot paved, its slab following the ground on the hills, and a group in the lot's frame to build on. */
  _begin(name) {
    const game = this.game, site = this.site, L2 = this.L * 0.5, D2 = this.D * 0.5;
    const surface = game.world.__map && game.world.__map.surface;
    if (surface) {
      const r = Math.hypot(this.L, this.D + GAP * 2) * 0.5 + 2;
      const i0 = Math.max(0, Math.floor((site.cx - r + WORLD_HALF) / CELL)), i1 = Math.min(GRID_N - 1, Math.ceil((site.cx + r + WORLD_HALF) / CELL));
      const j0 = Math.max(0, Math.floor((site.cz - r + WORLD_HALF) / CELL)), j1 = Math.min(GRID_N - 1, Math.ceil((site.cz + r + WORLD_HALF) / CELL));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const { u, v } = this.toLocal(i * CELL - WORLD_HALF + CELL * 0.5, j * CELL - WORLD_HALF + CELL * 0.5);
          if (Math.abs(u) <= L2 && v >= -(D2 + GAP) && v <= D2) surface[j * GRID_N + i] = SURF_PAVED;
        }
      }
    }
    const group = new THREE.Group();
    group.name = name;
    this.gy = game.groundAt ? game.groundAt(site.cx, site.cz) : 0;
    group.position.set(site.cx, this.gy, site.cz);
    group.rotation.y = site.heading;
    this.hills = !!game.sim.terrainAt;
    this.SINK = this.hills ? 1.2 : 0;
    const flat = new MeshBuilder(), edge = new MeshBuilder();
    const y0 = KERB_H, F0 = -D2 - GAP + 0.3;
    for (let u = -L2; u < L2 - 1e-6; u += 2) {
      for (let v = F0; v < D2 - 1e-6; v += 2) {
        const u1 = Math.min(L2, u + 2), v1 = Math.min(D2, v + 2);
        flat.addQuadY(u, v, u1, v, u1, v1, u, v1, y0 + 0.006, TARMAC);
      }
    }
    const rim = [], corners = [[-L2, F0], [-L2, D2], [L2, D2], [L2, F0]];
    for (let k = 0; k < 3; k++) {
      const [a0, b0] = corners[k], [a1, b1] = corners[k + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(a1 - a0, b1 - b0) / 2));
      for (let i = 0; i < n; i++) rim.push({ x: a0 + (a1 - a0) * i / n, z: b0 + (b1 - b0) * i / n });
    }
    rim.push({ x: L2, z: F0 });
    edge.addWall(rim, -this.SINK - 0.3, y0 + 0.006, 0x4a4d52);
    return { group, flat, edge, b: new MeshBuilder(), glass: new MeshBuilder(), y0 };
  }

  /** A box standing on the lot: its foot taken SINK down on the hills, so nothing floats where the ground falls away. */
  _block(b, w, h, d, u, v, colour, y = KERB_H) {
    b.addBox(w, h + this.SINK, d, u, y + h * 0.5 - this.SINK * 0.5, v, colour);
  }

  _solid(u, v, y, w, h, d, kind = GROUP.BUILDING) {
    const p = this.toWorld(u, v);
    addStaticBox(this.game.world, p.x, y + this.gy, p.z, w * 0.5, h * 0.5, d * 0.5, kind, this.site.heading);
  }

  /** Meshes into the group, the ground onto the hills, the group into the scene. */
  _finish(parts) {
    const { group, flat, edge, b, glass } = parts;
    const solid = new THREE.Mesh(b.build(), vertexColorMaterial());
    buildingDetail(solid, 'panel');
    solid.castShadow = true;
    solid.receiveShadow = true;
    group.add(solid);
    const win = new THREE.Mesh(glass.build(), vertexColorMaterial());
    win.castShadow = false;
    win.receiveShadow = true;
    group.add(win);
    const rimMesh = new THREE.Mesh(edge.build(), vertexColorMaterial());
    rimMesh.receiveShadow = true;
    group.add(rimMesh);
    const ground = new THREE.Mesh(flat.build(), vertexColorMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    ground.receiveShadow = true;
    groundDetail(ground, 'tarmac');
    group.add(ground);
    if (this.hills) {
      for (const m of [ground, rimMesh, ...(parts.onGround || [])]) {
        const pa = m.geometry.attributes.position;
        for (let i = 0; i < pa.count; i++) {
          const w = this.toWorld(pa.getX(i), pa.getZ(i));
          pa.setY(i, pa.getY(i) + this.game.groundAt(w.x, w.z) - this.gy);
        }
        pa.needsUpdate = true;
        m.geometry.computeBoundingSphere();
      }
    }
    this.game.scene.add(group);
    this.group = group;
  }

  /** A flat picture on a face: a sign, `w` by `h`, its middle at (u, y, v), facing the road (-v) unless turned. */
  _sign(group, canvas, w, h, u, y, v, rotY = Math.PI) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    m.position.set(u, y, v);
    m.rotation.y = rotY;
    group.add(m);
    return m;
  }

  /** Rows of windows along a face that looks along -v (front) or +v (back), or -u / +u (the ends). */
  _windows(glass, face, along0, along1, at, floors, y0, storey, colour = 0x3d5f7a) {
    for (let f = 0; f < floors; f++) {
      const y = y0 + storey * f + storey * 0.55;
      const len = along1 - along0;
      if (face === 'front' || face === 'back') glass.addBox(len - 1, storey * 0.42, 0.12, (along0 + along1) / 2, y, at + (face === 'front' ? -0.06 : 0.06), colour);
      else glass.addBox(0.12, storey * 0.42, len - 1, at + (face === 'left' ? -0.06 : 0.06), y, (along0 + along1) / 2, colour);
    }
  }
}

/**
 * The hospital: a white seven-storey main block with bands of glass, a taller middle tower with a red cross on it, the
 * emergency department to one side with its own canopy over the ambulance bay, a car park at the front, and a helipad on
 * the ground for Air Rescue.
 */
export class Hospital extends Landmark {
  constructor(game, avoid) {
    const at = (game.mapDef && game.mapDef.hospitalAt) || null, C = centre(game);
    super(game, 'hospital', 54, 40, (cx, cz) => {
      for (const a of avoid) if (Math.hypot(cx - a.x, cz - a.z) < FROM_GARAGE) return null;
      if (Math.abs(cx) > WORLD_HALF * 0.7 || Math.abs(cz) > WORLD_HALF * 0.7) return null;
      return Math.abs(Math.hypot(cx - C.x, cz - C.z) - 250);
    }, at && at.ax !== undefined ? at : null);
    if (this.site) this._build();
  }

  _build() {
    const parts = this._begin('hospital');
    const { group, flat, b, glass, y0 } = parts;
    const WHITE = 0xe9e7e1, TRIM = 0xb9c2c9, RED = 0xc8202b, ROOF = 0x7b8086;
    const ST = 3.6, MF = 7, TF = 10;
    // The main block, at the back of the lot: u -25..9, v 4..18.
    this._block(b, 34, ST * MF, 14, -8, 11, WHITE);
    b.addBox(34.4, 0.5, 14.4, -8, y0 + ST * MF + 0.25, 11, TRIM);
    this._windows(glass, 'front', -25, 9, 3.94, MF, y0, ST);
    this._windows(glass, 'back', -25, 9, 18.06, MF, y0, ST);
    this._windows(glass, 'left', 4, 18, -25.06, MF, y0, ST);
    this._windows(glass, 'right', 4, 18, 9.06, MF - 2, y0 + ST * 2, ST);
    // The tower in the middle, two floors more.
    this._block(b, 12, ST * TF, 10, -8, 12, WHITE);
    b.addBox(12.4, 0.5, 10.4, -8, y0 + ST * TF + 0.25, 12, TRIM);
    b.addBox(4, 2.4, 4, -8, y0 + ST * TF + 1.4, 13, ROOF);                // plant room
    this._windows(glass, 'front', -14, -2, 6.94, TF - MF, y0 + ST * MF, ST);
    // Entrance: a glass lobby and a canopy over the doors.
    glass.addBox(8, 3.2, 0.2, -8, y0 + 1.6, 3.9, 0x6f9fbf);
    b.addBox(12, 0.4, 4, -8, y0 + 3.6, 2, TRIM);
    for (const du of [-5.5, 5.5]) this._block(b, 0.35, 3.4, 0.35, -8 + du, 0.3, TRIM);
    // The emergency department: single storey, u 11..26, its canopy over the ambulance bay in front.
    this._block(b, 15, 5, 14, 18.5, 11, WHITE);
    b.addBox(15.2, 0.9, 14.2, 18.5, y0 + 4.6, 11, RED);
    glass.addBox(6, 2.6, 0.2, 18.5, y0 + 1.3, 3.9, 0x6f9fbf);
    // Wide enough that its posts stand clear of all three bays (game/emergency.js AMB_BAYS, u 14, 18.5, 23): "the two side ones
    // actually can't very easily get out of where they're parked because of struts either side". 12 m wide, its posts at u 12.9 and
    // 24.1 were a metre from the side ambulances. Now 18 m, the posts at u 9.9 and 27.1 (`window.__oldCanopy`).
    const CW = window.__oldCanopy ? 12 : 18, PU = CW * 0.5 - 0.4;
    b.addBox(CW, 0.45, 9, 18.5, y0 + 4.2, -0.5, 0xd7d9dc);
    b.addBox(CW + 0.1, 0.5, 0.3, 18.5, y0 + 3.85, -5, RED);
    for (const du of [-PU, PU]) this._block(b, 0.4, 4.2, 0.4, 18.5 + du, -4.6, TRIM);
    // Bay markings under the canopy: either side of each bay.
    for (const du of window.__oldCanopy ? [-3, 3] : [-6.75, -2.25, 2.25, 6.75]) flat.addQuadY(18.5 + du - 0.08, -4, 18.5 + du + 0.08, -4, 18.5 + du + 0.08, 3, 18.5 + du - 0.08, 3, y0 + 0.012, 0xe0b43a);
    // Parking at the front, left of the entrance (the pad is further left).
    for (let u = -4; u <= 8; u += 2.6) flat.addQuadY(u - 0.06, -14, u + 0.06, -14, u + 0.06, -9, u - 0.06, -9, y0 + 0.012, LINE_WHITE);
    // A drop-off loop line along the front of the building.
    flat.addQuadY(-24, 2.2, 10, 2.2, 10, 2.35, -24, 2.35, y0 + 0.012, LINE_WHITE);

    // The cross and the name, on the tower facing the road, and HOSPITAL / EMERGENCY over the doors.
    this._sign(group, crossCanvas(), 6, 6, -8, y0 + ST * (MF + 1.5), 6.85);
    this._sign(group, wordCanvas('HOSPITAL', '#1d4fa0', '#ffffff'), 14, 2.2, -8, y0 + ST * MF - 1.4, 3.85);
    this._sign(group, wordCanvas('EMERGENCY', '#ffffff', '#c8202b'), 10, 1.4, 18.5, y0 + 4.6, 3.85);
    // A blue H sign by the road, as American hospitals have.
    const SU = -this.L * 0.5 + 1.5, SV = -this.D * 0.5 - GAP + 1.2;
    this._block(b, 0.3, 4.2, 0.3, SU, SV, 0x6d7278);
    const hs = this._sign(group, hCanvas(), 2.4, 2.4, SU, y0 + 4.4, SV - 0.18);
    const hs2 = this._sign(group, hCanvas(), 2.4, 2.4, SU, y0 + 4.4, SV + 0.18, 0);
    void hs; void hs2;

    // The helipad on the ground, for Air Rescue's last landing.
    const padTex = new THREE.CanvasTexture(padCanvas());
    padTex.colorSpace = THREE.SRGBColorSpace;
    const pad = new THREE.Mesh(new THREE.CircleGeometry(H_PAD.r, 40),
      new THREE.MeshBasicMaterial({ map: padTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    pad.geometry.rotateX(-Math.PI / 2);
    pad.geometry.translate(H_PAD.u, y0 + 0.02, H_PAD.v);
    group.add(pad);
    parts.onGround = [pad];

    this._finish(parts);
    // Solid where it looks solid.
    this._solid(-8, 11, y0 + ST * MF / 2, 34, ST * MF, 14);
    this._solid(-8, 12, y0 + ST * TF / 2, 12, ST * TF, 10);
    this._solid(18.5, 11, y0 + 2.5, 15, 5, 14);
    for (const du of [-PU, PU]) this._solid(18.5 + du, -4.6, y0 + 2.1, 0.4, 4.2, 0.4, GROUP.PROP);
    for (const du of [-5.5, 5.5]) this._solid(-8 + du, 0.3, y0 + 1.7, 0.35, 3.4, 0.35, GROUP.PROP);
    this._solid(SU, SV, y0 + 2.1, 0.3, 4.2, 0.3, GROUP.PROP);
  }

  /** The pad, in the world: Air Rescue's last landing. */
  get helipad() {
    if (!this.site) return null;
    const p = this.toWorld(H_PAD.u, H_PAD.v);
    return { x: p.x, z: p.z, r: H_PAD.r };
  }
}

/**
 * The fire station, American: red brick, six apparatus bays with their roll-up doors facing the road and a concrete apron
 * in front, the hose tower at the back corner, a flagpole.
 */
export class FireStation extends Landmark {
  constructor(game, avoid, hospital) {
    const C = centre(game);
    super(game, 'fire', 40, 30, (cx, cz) => {
      for (const a of avoid) if (Math.hypot(cx - a.x, cz - a.z) < FROM_GARAGE * 0.8) return null;
      if (hospital && Math.hypot(cx - hospital.x, cz - hospital.z) < FROM_HOSPITAL) return null;
      if (Math.abs(cx) > WORLD_HALF * 0.7 || Math.abs(cz) > WORLD_HALF * 0.7) return null;
      return Math.abs(Math.hypot(cx - C.x, cz - C.z) - 450);
    }, (game.mapDef && game.mapDef.fireAt) || null);
    if (this.site) this._build();
  }

  _build() {
    const parts = this._begin('firestation');
    const { group, flat, b, glass, y0 } = parts;
    const BRICK = 0x9a3a2c, STONE = 0xd8d2c4, DOOR = 0xe8e6e0, RED = 0xc4161c, ROOF = 0x55585e;
    // The engine house: u -19.2..12.4, v 0..14, two storeys high.
    this._block(b, 31.6, 8.5, 14, -3.4, 7, BRICK);
    b.addBox(32, 0.6, 14.4, -3.4, y0 + 8.8, 7, STONE);
    b.addBox(32.2, 0.5, 0.4, -3.4, y0 + 5.3, -0.1, STONE);               // the band over the doors
    // The six bays: doors in white panels, red frames.
    for (const du of ENGINE_BAYS) {
      b.addBox(4.5, 5, 0.25, du, y0 + 2.5, -0.08, RED);
      b.addBox(3.9, 4.6, 0.3, du, y0 + 2.3, -0.12, DOOR);
      for (let k = 1; k < 5; k++) glass.addBox(3.7, 0.06, 0.32, du, y0 + 0.9 * k, -0.14, 0xb9bcc0);
      glass.addBox(3.2, 0.5, 0.33, du, y0 + 3.7, -0.15, 0x3d5f7a);
      // The apron's lines out to the road.
      for (const s of [-BAY_W / 2 + 0.12, BAY_W / 2 - 0.12]) flat.addQuadY(du + s - 0.07, -this.D * 0.5, du + s + 0.07, -this.D * 0.5, du + s + 0.07, -0.2, du + s - 0.07, -0.2, y0 + 0.012, 0xe0b43a);
    }
    // The offices upstairs, windows either side of the name; their door at the foot of the tower.
    for (const u of [-17.4, -15.2, 8.4, 10.6]) glass.addBox(1.4, 1.5, 0.2, u, y0 + 6.9, -0.06, 0x3d5f7a);
    glass.addBox(1.4, 2.4, 0.2, 14.7, y0 + 1.2, 7.7, 0x39434d);
    this._windows(glass, 'back', -19, 12, 14.06, 2, y0, 4.2);
    // The hose tower.
    this._block(b, 4.5, 16, 4.5, 14.7, 10, BRICK);
    b.addBox(5, 0.6, 5, 14.7, y0 + 16.3, 10, STONE);
    b.addBox(4.7, 1.6, 4.7, 14.7, y0 + 15, 10, ROOF);
    for (let f = 1; f < 4; f++) glass.addBox(1.2, 1.4, 0.15, 14.7, y0 + f * 4, 7.7, 0x3d5f7a);
    // The flagpole and its flag.
    const FU = this.L * 0.5 - 2, FV = -2;
    this._block(b, 0.18, 10, 0.18, FU, FV, 0xcfd2d6);
    b.addBox(0.05, 1.3, 2.2, FU, y0 + 9.2, FV + 1.2, 0x2b3f8c);
    // The name over the doors, and the badge.
    this._sign(group, wordCanvas('FIRE STATION', '#f3efe4', '#9a3a2c'), 15, 1.6, -3.4, y0 + 6.9, -0.35);
    this._sign(group, badgeCanvas(), 2.6, 2.6, 6.2, y0 + 6.9, -0.35);

    this._finish(parts);
    this._solid(-3.4, 7, y0 + 4.25, 31.6, 8.5, 14);
    this._solid(14.7, 10, y0 + 8, 4.5, 16, 4.5);
    this._solid(FU, FV, y0 + 5, 0.2, 10, 0.2, GROUP.PROP);
  }
}

/**
 * The police station: "a police station on every map". Two storeys of grey and blue panels, POLICE across the front and a blue
 * lamp over the door, a car park in front with two bays marked POLICE, a flagpole. Placed last, so the hospital and the fire
 * station keep the places they have always had (the daily challenges' routes go past them).
 */
export class PoliceStation extends Landmark {
  constructor(game, avoid, others) {
    const C = centre(game);
    super(game, 'police', 36, 28, (cx, cz) => {
      for (const a of avoid) if (Math.hypot(cx - a.x, cz - a.z) < FROM_GARAGE * 0.7) return null;
      for (const o of others) if (Math.hypot(cx - o.x, cz - o.z) < 240) return null;
      if (Math.abs(cx) > WORLD_HALF * 0.7 || Math.abs(cz) > WORLD_HALF * 0.7) return null;
      return Math.abs(Math.hypot(cx - C.x, cz - C.z) - 330);
    }, (game.mapDef && game.mapDef.policeAt) || null);
    if (this.site) this._build();
  }

  _build() {
    const parts = this._begin('policestation');
    const { group, flat, b, glass, y0 } = parts;
    const PANEL = 0xc9ccd0, BLUE = 0x1d3f8a, TRIM = 0x8d939a, ROOF = 0x5b6066;
    // The block: u -16..8, v 2..14, two storeys; a lower wing to the right for the cells.
    this._block(b, 24, 7.6, 12, -4, 8, PANEL);
    b.addBox(24.4, 0.5, 12.4, -4, y0 + 7.85, 8, TRIM);
    b.addBox(24.2, 0.9, 0.3, -4, y0 + 3.9, 1.9, BLUE);                     // the blue band between the floors
    this._block(b, 9, 4, 10, 12.5, 9, 0xb4b8bd);
    b.addBox(9.3, 0.4, 10.3, 12.5, y0 + 4.2, 9, ROOF);
    this._windows(glass, 'front', -16, -6, 2, 2, y0, 3.8);
    this._windows(glass, 'front', -2, 8, 2, 2, y0, 3.8);
    this._windows(glass, 'back', -16, 8, 14.06, 2, y0, 3.8);
    for (let k = 0; k < 4; k++) glass.addBox(0.8, 0.5, 0.12, 9.5 + k * 2, y0 + 2.8, 3.94, 0x39434d);  // the cells' slits
    // The door, its canopy, and the blue lamp over it.
    glass.addBox(2.6, 2.6, 0.2, -4, y0 + 1.3, 1.9, 0x6f9fbf);
    b.addBox(5, 0.3, 2.2, -4, y0 + 3.0, 0.9, TRIM);
    b.addBox(0.12, 0.5, 0.12, -4, y0 + 3.4, 0.4, 0x222222);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.55), new THREE.MeshBasicMaterial({ color: 0x3d7bff }));
    lamp.position.set(-4, y0 + 3.95, 0.4);
    group.add(lamp);
    // The car park: two bays marked for the police, the rest plain.
    for (let u = -16; u <= 8; u += 3) flat.addQuadY(u - 0.06, -this.D * 0.5 + 1, u + 0.06, -this.D * 0.5 + 1, u + 0.06, -this.D * 0.5 + 6, u - 0.06, -this.D * 0.5 + 6, y0 + 0.012, LINE_WHITE);
    for (const u of [-14.5, -11.5]) flat.addQuadY(u - 1.2, -this.D * 0.5 + 1.5, u + 1.2, -this.D * 0.5 + 1.5, u + 1.2, -this.D * 0.5 + 2.1, u - 1.2, -this.D * 0.5 + 2.1, y0 + 0.013, 0xe0b43a);
    // The flagpole.
    const FU = this.L * 0.5 - 2, FV = -3;
    this._block(b, 0.18, 9, 0.18, FU, FV, 0xcfd2d6);
    b.addBox(0.05, 1.2, 2, FU, y0 + 8.3, FV + 1.1, BLUE);
    this._sign(group, wordCanvas('POLICE', '#1d3f8a', '#ffffff'), 9, 1.5, -4, y0 + 6.2, 1.85);
    this._sign(group, badgeShieldCanvas(), 2.4, 2.4, -13, y0 + 6.1, 1.85);
    // The helipad on its roof: "put a helipad on top of the police station ... and remove the helipad on the repair station, and make
    // the helicopter spawn on top of the police station." Where air support starts and refuels (game/garage.js Garages.helipad).
    const padTex = new THREE.CanvasTexture(helipadCanvas());
    padTex.colorSpace = THREE.SRGBColorSpace;
    const pad = new THREE.Mesh(new THREE.CircleGeometry(P_PAD.r, 40), new THREE.MeshBasicMaterial({ map: padTex, transparent: true, depthWrite: false }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(P_PAD.u, y0 + P_PAD.y + 0.02, P_PAD.v);
    group.add(pad);

    this._finish(parts);
    // A box a storey high for each floor: the fires' list of buildings (game/emergency.js _buildingList) takes boxes over 6 m tall
    // and picks the day's fire by its place in that list, so one more there would have moved the daily challenge's fire.
    this._solid(-4, 8, y0 + 1.9, 24, 3.8, 12);
    // To the roof as drawn (its trim, 8.1 up): the helicopter lands on it, off the pad as well.
    this._solid(-4, 8, y0 + 5.95, 24, 4.3, 12);
    this._solid(12.5, 9, y0 + 2, 9, 4, 10);
    this._solid(FU, FV, y0 + 4.5, 0.2, 9, 0.2, GROUP.PROP);
    this.lamp = lamp;
  }

  /** The pad on the roof: a height and a radius, as the garage's was (FlyingHelicopter lands by asking the height under it). */
  get helipad() {
    if (!this.site) return null;
    const p = this.toWorld(P_PAD.u, P_PAD.v);
    return { x: p.x, z: p.z, y: (this.gy || 0) + KERB_H + P_PAD.y, r: P_PAD.r };
  }
}

/** All three, for everything that asks: the minimap, the props and verges keeping off, Air Rescue. */
export class Landmarks {
  constructor(game) {
    const garages = (game.garage && game.garage.markers) || [];
    this.hospital = new Hospital(game, garages);
    const h = this.hospital.site ? this.hospital.toWorld(0, 0) : null;
    this.fire = new FireStation(game, garages, h);
    const f = this.fire.site ? this.fire.toWorld(0, 0) : null;
    // `window.__noPoliceStation` for the maps as they were (tests: the daily's fire in the same place with it as without).
    this.police = window.__noPoliceStation ? { site: null } : new PoliceStation(game, garages, [h, f].filter(Boolean));
    this.list = [this.hospital, this.fire, this.police].filter((l) => l.site);
  }

  covers(x, z, margin = 0) { return this.list.some((l) => l.covers(x, z, margin)); }

  get markers() { return this.list.map((l) => l.marker); }
}

// ---------------------------------------------------------------- pictures

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function crossCanvas() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#c8202b';
  g.fillRect(92, 24, 72, 208);
  g.fillRect(24, 92, 208, 72);
  return c;
}

function hCanvas() {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#1d4fa0';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 5;
  g.strokeRect(6, 6, 116, 116);
  g.fillStyle = '#ffffff';
  g.font = '700 92px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('H', 64, 70);
  return c;
}

function wordCanvas(text, bg, fg) {
  const [c, g] = canvas(512, 80);
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 80);
  g.fillStyle = fg;
  g.font = `700 ${text.length > 9 ? 46 : 54}px Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 43);
  return c;
}

function badgeCanvas() {
  const [c, g] = canvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = '#c4161c';
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4 + Math.PI / 8, r = k % 2 ? 50 : 62;
    g[k ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  g.fillStyle = '#f3c623';
  g.beginPath();
  g.arc(64, 64, 34, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#c4161c';
  g.font = '700 40px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('FD', 64, 67);
  return c;
}

/** The police station's badge: a white shield with a blue star on it. */
function badgeShieldCanvas() {
  const [c, g] = canvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = '#f4f4f4';
  g.beginPath();
  g.moveTo(64, 6); g.lineTo(116, 24); g.quadraticCurveTo(114, 92, 64, 122); g.quadraticCurveTo(14, 92, 12, 24); g.closePath();
  g.fill();
  g.fillStyle = '#1d3f8a';
  g.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 16 : 36;
    g[k ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * r, 62 + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  return c;
}

function padCanvas() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = 'rgba(40,44,50,0.95)';
  g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#f2f2f2'; g.lineWidth = 10;
  g.beginPath(); g.arc(128, 128, 104, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#c8202b';
  g.fillRect(104, 54, 48, 148);
  g.fillRect(54, 104, 148, 48);
  g.fillStyle = '#ffffff';
  g.font = '700 70px Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('H', 128, 132);
  return c;
}
