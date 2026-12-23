// Saltmouth's towns and what is in them (world/seaside.js builds the ground, the roads and the tunnels): the cottages, the
// guesthouses on the front and the shops, the passages and arches between the rows, the harbour and the pier, the boulders along
// the mountain road, the trees, the church and the lighthouses, and a few things to find.
//
// Kilnworth's terraces too, on the far side of the Black Carn (its works are world/seasideworks.js).
//
// "Old Town on the Hill ... little lanes. Seafront Road ... A harbour ... Cliff Road." "Really hairpin bends ... with boulders, so you
// can't just like skip any kind of windy bits, and obviously make it so you can push stuff off the edge and have like a massive
// drop." And the chases: "low arches and narrow gaps".

import * as THREE from 'three';
import { addWindows, litWindows } from './windows.js';
import { chunkMesh } from './chunks.js';
import { drawTree, treeDetail, chunkTrees, lowTrees, trunkRadius } from './trees.js';
import { buildingDetail, rockDetail } from './buildtex.js';
import { GROUP, addStaticBox, addTrunk, nearBuilding, RAPIER, groups } from '../physics/world.js';
import { rand, clamp, lerp, TAU, smoothstep } from '../util/math.js';
import { WORLD_HALF, MeshBuilder, vertexColorMaterial } from './common.js';
import { HILL_SINK } from './terrain.js';
import { runsOf, footing, liftBuilder } from './wexbury.js';
import { stationTrees } from './station.js';
import { planDrive, layDrives, onDrive } from './drives.js';
import { SEA, coastZ, seaward, seaEdgeX, beachAt, TUNNEL, TUNNEL_Y, SHELF, TOWN_C, ROWS, spline, ridgeU, forestAt, FORESTS, GREEN, KILN, inKilnworth } from './seasideplan.js';

function hash(x, z, k) {
  const s = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
const P = (x, z) => ({ x, z });

/** Does a box (centre, w across, d deep, turned by rot) come within `pad` of the segment a-b? */
function boxNearSeg(bx, bz, w, d, rot, a, b, pad) {
  const c = Math.cos(rot), s = Math.sin(rot);
  // Into the box's frame: addBox turns by rot about y, its local x along (cos, -sin), its local z along (sin, cos).
  const loc = (p) => { const dx = p.x - bx, dz = p.z - bz; return [dx * c - dz * s, dx * s + dz * c]; };
  const [ax, az] = loc(a), [qx, qz] = loc(b);
  const hx = w / 2 + pad, hz = d / 2 + pad;
  // The segment clipped against the box (Liang-Barsky).
  let t0 = 0, t1 = 1;
  const dx = qx - ax, dz = qz - az;
  for (const [p, q] of [[-dx, ax + hx], [dx, hx - ax], [-dz, az + hz], [dz, hz - az]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

// =====================================================================
//  The harbour's arms and the pier: where they are, and the ground they make over the sea
// =====================================================================

export function planHarbour(ctx, hgrid) {
  const arms = [];
  const arm = (ctrl, outSide) => {
    const pts = spline(ctrl, 4);
    const S = [0];
    for (let k = 1; k < pts.length; k++) S.push(S[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
    const root = hgrid.at(pts[0].x, pts[0].z) + 0.2;
    // Rising off the beach to stand well over the water.
    const top = S.map((s) => root + Math.min(1, s / 30) * Math.max(0, SEA + 3.2 - root));
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    arms.push({ pts, S, top, hw: 3.6, outSide, box: { x0: x0 - 5, x1: x1 + 5, z0: z0 - 5, z1: z1 + 5 } });
  };
  const c = (x) => coastZ(x);
  arm([P(-770, c(-770) - 6), P(-774, c(-770) + 40), P(-752, c(-760) + 96), P(-708, c(-700) + 132)], -1);
  arm([P(-536, c(-536) - 6), P(-530, c(-536) + 46), P(-556, c(-560) + 104), P(-606, c(-600) + 136)], 1);
  // The pier, out from the promenade.
  const px = -905, pz0 = c(px) - 23;
  const pier = { x: px, z0: pz0, len: 172, hw: 4.6, y: hgrid.at(px, pz0) + 0.12, end: 34, endHw: 9 };
  const deckAt = (x, z) => {
    let best = -Infinity;
    if (z > pier.z0 && z < pier.z0 + pier.len) {
      const hw = z > pier.z0 + pier.len - pier.end ? pier.endHw : pier.hw;
      if (Math.abs(x - pier.x) < hw) best = pier.y;
    }
    for (const a of arms) {
      const B = a.box;
      if (x < B.x0 || x > B.x1 || z < B.z0 || z > B.z1) continue;
      for (let k = 0; k < a.pts.length - 1; k++) {
        const p = a.pts[k], q = a.pts[k + 1], dx = q.x - p.x, dz = q.z - p.z, L2 = dx * dx + dz * dz;
        const t = clamp(((x - p.x) * dx + (z - p.z) * dz) / L2, 0, 1);
        if (Math.hypot(p.x + dx * t - x, p.z + dz * t - z) < a.hw) best = Math.max(best, lerp(a.top[k], a.top[k + 1], t));
      }
    }
    return best;
  };
  return { arms, pier, deckAt };
}

/**
 * Where the boats lie (game/boats.js): "there should always be 3 or 4 boats ... on the not the pier but the other bit, the jetty. If you
 * make sure you can drive your car onto the jetty ... you should be able to get in those boats, like getting in another car almost."
 * Two launches and two speedboats alongside the west arm on its harbour side, a car's stop apart, so a car on the arm is beside one;
 * the police boat alongside the east arm, its station; the fire boat off the lifeboat station's slipway, as before. Each bow toward the
 * arm's end (out to sea). Only where it is MOOR_DEEP m deep or more. { x, z, heading, kind, station }.
 */
/**
 * The boat station by the east arm (buildHarbour, game/slipway.js): its door on the sea and its back to the road, the floor above the
 * ground inside it; the slip from the door down to where the sea is 1.3 m deep, no steeper than 1 in 4.5; the fire engine's place beside
 * it (`pad`), level with the road there (levelEnginePad).
 */
export function planSlipway(hgrid) {
  const x = -575, zDoor = coastZ(x) - 4.4, zBack = zDoor - 15.6, pad = { x0: -569.2, x1: -556.4, z0: zBack - 1.5, z1: zDoor - 3 };
  let top = -Infinity;
  for (let i = -5; i <= 5; i += 2.5) for (let z = zBack; z <= zDoor; z += 2) top = Math.max(top, hgrid.at(x + i, z));
  const yTop = top + 0.12, yFoot = SEA - 1.3;
  let zFoot = zDoor + (yTop - yFoot) * 4.5;
  while (zFoot < zDoor + 90 && hgrid.at(x, zFoot) > yFoot - 0.1) zFoot += 1;
  return { x, zDoor, zBack, yTop, yFoot, zFoot, zWet: zDoor + (zFoot - zDoor) * (yTop - SEA) / (yTop - yFoot), level: SEA, doorW: 6.2, doorH: 6, pad };
}

/** The engine's place level at the height of the road behind it, before the ground is made solid. */
export function levelEnginePad(hgrid, zEnd) {
  const { n, half, step, H } = hgrid, P = { x0: -569.2, x1: -556.4, z0: zEnd - 17.1, z1: zEnd - 3 }, y = hgrid.at((P.x0 + P.x1) / 2, P.z0 - 1), FADE = 6;
  for (let j = Math.floor((P.z0 - FADE + half) / step); j <= Math.ceil((P.z1 + FADE + half) / step); j++) {
    for (let i = Math.floor((P.x0 - FADE + half) / step); i <= Math.ceil((P.x1 + FADE + half) / step); i++) {
      const x = i * step - half, z = j * step - half, d = Math.hypot(Math.max(0, P.x0 - x, x - P.x1), Math.max(0, P.z0 - z, (z - P.z1) * 2));
      // On the station's side its wall stands between: nothing raised under its floor. On the road's, the road left as it is.
      if (d >= FADE || (x < P.x0 - 0.5 && z > P.z0) || z < P.z0 - 1.5) continue;
      const k = j * n + i;
      H[k] = lerp(y, H[k], smoothstep(0, FADE, Math.max(0, d - step * 0.6)));
    }
  }
  return y;
}

const MOOR_DEEP = 1.6, MOOR_GAP = 0.8, MOOR_STEP = 12;
export function planMoorings(harbour, hgrid) {
  const out = [];
  const along = (a, s, off) => {
    let k = 0;
    while (k < a.pts.length - 2 && a.S[k + 1] < s) k++;
    const p = a.pts[k], q = a.pts[k + 1], len = Math.hypot(q.x - p.x, q.z - p.z) || 1, t = clamp((s - a.S[k]) / len, 0, 1);
    const tx = (q.x - p.x) / len, tz = (q.z - p.z) / len;
    // The harbour side: as the bollards stand (buildExtras).
    const nx = -tz * a.outSide, nz = tx * a.outSide;
    return { x: p.x + (q.x - p.x) * t + nx * off, z: p.z + (q.z - p.z) * t + nz * off, heading: Math.atan2(tx, tz) };
  };
  const moor = (a, kinds, from, station = false) => {
    const end = a.S[a.S.length - 1] - 10;
    let s = from;
    for (const kind of kinds) {
      const half = kind === 'speedboat' ? 1.15 : 1.25;
      while (s < end) {
        const m = along(a, s, a.hw + MOOR_GAP + half);
        s += MOOR_STEP;
        if (hgrid.at(m.x, m.z) > SEA - MOOR_DEEP) continue;
        out.push({ x: m.x, z: m.z, heading: m.heading, kind, station });
        break;
      }
    }
  };
  moor(harbour.arms[0], ['launch', 'speedboat', 'launch', 'speedboat'], 40);
  moor(harbour.arms[1], ['police'], 62, true);
  // To one side of the slipway, not across the foot of it: a boat has to back up to it (game/slipway.js).
  const x = -589;
  let z = coastZ(x);
  while (z < coastZ(x) + 140 && hgrid.at(x, z) > SEA - 1.4) z += 1;
  out.push({ x, z: z + 2, heading: 0, kind: 'fire', station: true });
  return out;
}

// =====================================================================
//  Passages between the rows: narrow, steep, off the road map
// =====================================================================

/**
 * Ginnels: a car's width between the houses from one row up to the next, some under a low arch -- "low arches and narrow gaps"
 * for a chase. Not roads: nothing drives them but whoever dares.
 */
export function planPassages(ctx) {
  const { graph } = ctx, rng = ctx.xrng, at = ctx.at;
  const out = [];
  const onRow = (x, z) => {
    const q = graph.nearestEdge(x, z, 14);
    return q && q.edge.tag === 'town' && q.dist < 6 ? q : null;
  };
  for (let a = -0.86; a < 0.78; a += rand(rng, 0.07, 0.13)) {
    const i = Math.floor(rand(rng, 0, ROWS.length - 1));
    const dx = Math.sin(a), dz = -Math.cos(a);
    const A = onRow(TOWN_C.x + dx * ROWS[i], TOWN_C.z + dz * ROWS[i]), B = onRow(TOWN_C.x + dx * ROWS[i + 1], TOWN_C.z + dz * ROWS[i + 1]);
    if (!A || !B || A.edge === B.edge) continue;
    const L = Math.hypot(B.x - A.x, B.z - A.z);
    if (L < 30 || L > 70) continue;
    const ux = (B.x - A.x) / L, uz = (B.z - A.z) / L;
    const a0 = { x: A.x + ux * (A.edge.width / 2 + 0.5), z: A.z + uz * (A.edge.width / 2 + 0.5) };
    const b0 = { x: B.x - ux * (B.edge.width / 2 + 0.5), z: B.z - uz * (B.edge.width / 2 + 0.5) };
    // Nothing else crossing it, not too steep to drive, and not beside another.
    let clear = true;
    for (let s = A.edge.width / 2 + 7; s < L - B.edge.width / 2 - 7; s += 4) {
      const x = A.x + ux * s, z = A.z + uz * s, q = graph.nearestEdge(x, z, 16);
      if (q && q.dist < q.edge.width / 2 + 4) { clear = false; break; }
    }
    if (!clear || Math.abs(at(b0.x, b0.z) - at(a0.x, a0.z)) / L > 0.22) continue;
    if (out.some((p) => Math.hypot(p.a.x - a0.x, p.a.z - a0.z) < 30)) continue;
    out.push({ a: a0, b: b0, w: 3.3, arch: rng() < 0.55 });
    if (out.length >= 16) break;
  }
  return out;
}

// =====================================================================
//  The towns
// =====================================================================

/** Pastel fronts for Saltmouth. [h, s, l]. */
const PASTELS = [[0.97, 0.45, 0.76], [0.55, 0.38, 0.72], [0.38, 0.30, 0.72], [0.13, 0.55, 0.74], [0.10, 0.30, 0.84], [0, 0, 0.9],
  [0.75, 0.22, 0.76], [0.05, 0.5, 0.72], [0.48, 0.32, 0.66]];
const SHOP_NAMES = [
  ["Salty's Fish & Chips", '#1d4e89', '#ffffff'], ['Harbour Fish Bar', '#0e6b6b', '#fff2c4'], ['Rock & Fudge', '#d23c78', '#ffffff'],
  ['Sea Breeze Cafe', '#3a8fc2', '#ffffff'], ['The Crab Shack', '#c2412b', '#fff6e0'], ['Penny Arcade', '#5b2a86', '#ffd23f'],
  ['99 Ices', '#f2f2f2', '#d4247a'], ['Buckets & Spades', '#f2c21b', '#1b3a6b'], ['Saltmouth Bakery', '#7a4a21', '#fff2d6'],
  ['Lifeboat Gifts', '#1b2f5c', '#ffcc33'], ['The Mermaid Inn', '#24443f', '#f0d9b5'], ['Proper Pasties', '#8c5a1c', '#fff2d6'],
  ['Kites & Things', '#2c8a4c', '#ffffff'], ['Post Office', '#c8281e', '#ffd23f'], ['Smugglers Rest', '#2a2a2a', '#e8c46a'],
  ['Saltmouth Chemist', '#0a7d5a', '#ffffff'],
  // Kilnworth's (KILN_SHOPS): the town over the mountain has no use for buckets and spades.
  ['Kilnworth Co-op', '#2b5ea8', '#ffffff'], ['The Furnace Arms', '#4a1f1a', '#f0d9b5'], ['Miners Welfare', '#1f3d2b', '#ffd23f'],
  ['Pie & Mash', '#6b2d1c', '#fff2d6'],
];
/** Saltmouth's shops; Kilnworth's: the post office, the chemist's, and its own four. */
const SEA_SHOPS = 16, KILN_SHOPS = [13, 15, 16, 17, 18, 19];

function shopSigns(signs) {
  if (!signs.length || typeof document === 'undefined') return null;
  const TW = 512, TH = 96, COLS = 2, ROWS_ = Math.ceil(SHOP_NAMES.length / COLS);
  const cv = document.createElement('canvas');
  cv.width = TW * COLS; cv.height = TH * ROWS_;
  const g = cv.getContext('2d');
  SHOP_NAMES.forEach(([name, bg, fg], k) => {
    const x = (k % COLS) * TW, y = Math.floor(k / COLS) * TH;
    g.fillStyle = bg; g.fillRect(x, y, TW, TH);
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 4; g.strokeRect(x + 6, y + 6, TW - 12, TH - 12);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = 58;
    do { g.font = `bold ${size}px Georgia, serif`; size -= 2; } while (g.measureText(name).width > TW - 40 && size > 20);
    g.fillText(name, x + TW / 2, y + TH / 2 + 2);
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  const pos = [], uv = [];
  for (const sg of signs) {
    const rx = sg.fz, rz = -sg.fx, hw = sg.w * 0.5, y0 = sg.lo + 2.88, y1 = sg.lo + 3.52;
    const k = sg.tile, u0 = (k % COLS) / COLS, u1 = u0 + 1 / COLS, v1 = 1 - Math.floor(k / COLS) / ROWS_, v0 = v1 - 1 / ROWS_;
    const L = [sg.x - rx * hw, sg.z - rz * hw], R = [sg.x + rx * hw, sg.z + rz * hw];
    pos.push(L[0], y0, L[1], R[0], y0, R[1], R[0], y1, R[1], L[0], y0, L[1], R[0], y1, R[1], L[0], y1, L[1]);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, side: THREE.DoubleSide }));
  mesh.name = 'town';
  return mesh;
}

/** Windows up a building taller than windows.js does (two floors): the same again, a storey up at a time. */
function tallWindows(b, lit, bx, bz, w, h, d, rot, fx, fz, front) {
  addWindows(b, lit, bx, bz, w, h, d, rot, fx, fz, front);
  for (let up = 3.1; up + 6 < h; up += 3.1) {
    const s0 = b.vertexCount, l0 = lit.vertexCount;
    addWindows(b, lit, bx, bz, w, 6, d, rot, fx, fz, 'all');
    for (let k = s0; k < b.vertexCount; k++) b.pos[k * 3 + 1] += up + 3.1 - 1.5 - 1.5;
    for (let k = l0; k < lit.vertexCount; k++) lit.pos[k * 3 + 1] += up + 3.1 - 1.5 - 1.5;
  }
}

/**
 * Every lane lined: Saltmouth's rows and spokes with terraced cottages in seaside colours straight onto the lane; Fore Street's
 * shops; guesthouses four storeys high along the front, a few of them shops; Kilnworth's houses back from its wide roads in gardens, as
 * Wexbury's are, shops along its high street; the odd farm out in the vale. Not over a
 * passage, nor in the water.
 */
export function buildTown(ctx) {
  const { graph, sim } = ctx, rng = ctx.rng, at = ctx.at, placed = ctx.placed;
  const b = new MeshBuilder(), lit = new MeshBuilder(), pieces = [], litPieces = [], signs = [];
  const passages = ctx.passages || [];
  const drives = [];
  let count = 0;
  const STYLE = {
    town: () => ({ w: rand(rng, 4.6, 6.4), d: rand(rng, 7, 9), h: rand(rng, 6, 8.4), set: rand(rng, 0.7, 1.5), gap: rng() < 0.1 ? rand(rng, 2, 5) : rand(rng, 0, 0.2), kind: 'house', pal: 'pastel' }),
    fore: () => ({ w: rand(rng, 5, 7.5), d: rand(rng, 9, 11), h: rand(rng, 8, 10), set: 0.3, gap: rand(rng, 0, 0.2), kind: 'shop', pal: 'pastel' }),
    esplanade: () => ({ w: rand(rng, 7, 10), d: rand(rng, 11, 14), h: rand(rng, 10.5, 14), set: 1.2, gap: rand(rng, 0, 0.6), kind: rng() < 0.32 ? 'shop' : 'house', pal: 'pastel', tall: true }),
    // Back from the road, a garden in front and a drive beside, as Wexbury's estates are; the high street's shops on a wide pavement.
    kiln: () => ({ w: rand(rng, 8.2, 12.6), d: rand(rng, 8.5, 11), h: rand(rng, 5.6, 7.4), set: rand(rng, 5.5, 9.5), gap: rand(rng, 4.5, 11), kind: 'house', pal: rng() < 0.62 ? 'brick' : 'render', pad: 3 }),
    high: () => ({ w: rand(rng, 7, 10.5), d: rand(rng, 10, 13), h: rand(rng, 7.6, 10), set: rand(rng, 0.6, 1.6), gap: rng() < 0.2 ? rand(rng, 5, 9) : rand(rng, 0.2, 1.2), kind: rng() < 0.8 ? 'shop' : 'house', pal: 'brick' }),
    country: () => ({ w: rand(rng, 8, 11), d: rand(rng, 8, 10), h: rand(rng, 5.5, 7), set: rand(rng, 7, 12), gap: rand(rng, 90, 220), kind: 'house', pal: 'stone' }),
  };
  for (const e of graph.edges) {
    if (e.dead || e.station || e.tunnel || e.tag === 'carn') continue;
    const tag0 = e.tag === 'town' || e.tag === 'fore' || e.tag === 'esplanade' ? e.tag
      : e.tag === 'kiln' && e.name !== 'Station Road' ? 'kiln' : (e.tag === 'valley' || e.tag === 'light') ? 'country' : null;
    if (!tag0) continue;
    for (const s of runsOf(e)) {
      const len = s.len;
      if (len < 8) continue;
      // The Kilnworth Road through the terraces is their high street; out in the vale, the odd farm.
      const tag = tag0 === 'country' && e.tag === 'valley' && inKilnworth((s.a.x + s.b.x) / 2, (s.a.z + s.b.z) / 2) ? 'high' : tag0;
      const dx = (s.b.x - s.a.x) / len, dz = (s.b.z - s.a.z) / len, nx = -dz, nz = dx;
      for (const side of [1, -1]) {
        // The front's buildings on its land side only: the promenade and the beach are on the other.
        const mx = (s.a.x + s.b.x) / 2, mz = (s.a.z + s.b.z) / 2;
        if (tag === 'esplanade' && seaward(mx + nx * side * 12, mz + nz * side * 12) > seaward(mx, mz)) continue;
        // The town's edge: nothing up the hill from Top Road, where there is room for the hospital and the police station
        // (game/landmarks.js); with houses there they went out on to the moor, a kilometre from the town.
        if (e.name === 'Top Road' && Math.hypot(mx + nx * side * 12 - TOWN_C.x, mz + nz * side * 12 - TOWN_C.z) > Math.hypot(mx - TOWN_C.x, mz - TOWN_C.z)) continue;
        let along = rand(rng, 1, 6) + (tag === 'country' ? rand(rng, 20, 120) : 0);
        while (along < len - 3) {
          const st = STYLE[tag]();
          const { w, d, h } = st;
          const px = s.a.x + dx * along, pz = s.a.z + dz * along;
          const setback = e.width * 0.5 + (e.pave || 0) + st.set;
          const bx = px + nx * side * (setback + d * 0.5), bz = pz + nz * side * (setback + d * 0.5);
          const rot = Math.atan2(nx * side, nz * side), fx = -nx * side, fz = -nz * side;
          const bad = Math.abs(bx) > WORLD_HALF - 30 || Math.abs(bz) > WORLD_HALF - 30
            || !placed.free(bx, bz, Math.min(w, d) * 0.46)
            || graph.overlapsRoad(bx, bz, w, d, Math.atan2(dx, dz), st.pad || 0.6)
            || Math.hypot(bx - GREEN.x, bz - GREEN.z) < GREEN.r + Math.min(w, d) * 0.5
            || seaward(bx, bz) > -14 || ctx.waterAt(bx, bz) !== null || ctx.clearAt(bx, bz) || ctx.works.pads.some((p) => Math.hypot(bx - p.x, bz - p.z) < p.r)
            || passages.some((p) => boxNearSeg(bx, bz, w, d, rot, p.a, p.b, p.w / 2 + 0.3));
          if (bad) { along += w * 0.5 + 0.5; continue; }
          const { lo, fall } = footing(at, bx, bz, w, d, rot);
          if (fall > (tag === 'country' ? 3 : 4.5)) { along += w + st.gap; continue; }
          const st0 = b.vertexCount, ls = lit.vertexCount;
          const pal = st.pal === 'brick' ? [rand(rng, 0.02, 0.045), rand(rng, 0.42, 0.55), rand(rng, 0.3, 0.37)]
            : st.pal === 'render' ? [rand(rng, 0.07, 0.12), rand(rng, 0.1, 0.26), rand(rng, 0.5, 0.66)]
            : st.pal === 'stone' ? [0.09, 0.12, rand(rng, 0.46, 0.56)] : PASTELS[Math.floor(hash(bx, bz, 3) * PASTELS.length)];
          const colour = new THREE.Color().setHSL(pal[0], pal[1], pal[2] + rand(rng, -0.04, 0.03));
          const roofDark = st.pal === 'brick' ? 0x2f3338 : 0x3a3f47;
          b.addTaperedBox(w, h, d, bx, h * 0.5, bz, colour, 1, 1, rot);
          b.addTaperedBox(w * 1.04, h * 0.26, d * 1.06, bx, h + h * 0.11, bz, roofDark, 0.5, 0.92, rot);
          // A chimney on the end of some.
          if (hash(bx, bz, 5) < 0.5) {
            const ox = Math.cos(rot), oz = -Math.sin(rot), e2 = (hash(bx, bz, 6) < 0.5 ? -1 : 1) * w * 0.38;
            b.addBox(0.8, 1.6, 1.2, bx + ox * e2, h + h * 0.24, bz + oz * e2, 0x5a4a42, rot);
          }
          b.addBox(w * 1.02, fall + 1.2, d * 1.02, bx, 0.35 - (fall + 1.2) * 0.5 + 0.35, bz, 0x3a3532, rot);
          const face = d * 0.5 + 0.06;
          if (st.tall) tallWindows(b, lit, bx, bz, w, h, d, rot, fx, fz, st.kind === 'shop' ? 'shop' : 'house');
          else addWindows(b, lit, bx, bz, w, h, d, rot, fx, fz, st.kind === 'shop' ? 'shop' : 'house');
          const ox = Math.cos(rot), oz = -Math.sin(rot);
          if (st.kind === 'shop') {
            const tile = st.pal === 'brick' ? KILN_SHOPS[Math.floor(hash(bx, bz, 9) * KILN_SHOPS.length)] : Math.floor(hash(bx, bz, 9) * SEA_SHOPS);
            const tone = new THREE.Color(SHOP_NAMES[tile][1]);
            const fw = w * 0.9, door = Math.min(1.2, w * 0.16), dside = hash(bx, bz, 8) < 0.5 ? -1 : 1;
            const at2 = (al, out) => [bx + fx * (face + out) + ox * al, bz + fz * (face + out) + oz * al];
            let [qx, qz] = at2(0, 0.02);
            b.addBox(fw, 3.0, 0.1, qx, 1.5, qz, tone, rot);
            [qx, qz] = at2(-dside * door * 0.55, 0.08);
            b.addBox(fw - door - 0.5, 1.9, 0.06, qx, 1.55, qz, 0x6f8c99, rot);
            [qx, qz] = at2(dside * (fw * 0.5 - door * 0.6), 0.08);
            b.addBox(door, 2.3, 0.06, qx, 1.15, qz, 0x3a4248, rot);
            [qx, qz] = at2(0, 0.1);
            b.addBox(fw + 0.2, 0.75, 0.22, qx, 3.2, qz, 0x1f1f22, rot);
            // A striped awning over some.
            if (hash(bx, bz, 10) < 0.5) {
              [qx, qz] = at2(0, 0.9);
              b.addTaperedBox(fw, 0.3, 1.6, qx, 2.75, qz, hash(bx, bz, 11) < 0.5 ? 0xc23b31 : 0x2c6db5, 1, 0.2, rot);
            }
            signs.push({ x: bx + fx * (face + 0.22), z: bz + fz * (face + 0.22), fx, fz, w: fw, lo, tile });
          } else {
            const doorW = Math.min(1.1, w * 0.18), doorH = Math.min(2.15, h * 0.34);
            const doorCol = [0x1e3a5f, 0x8c1c1c, 0x2e5e3a, 0x222222, 0xd9b44a][Math.floor(hash(bx, bz, 12) * 5)];
            b.addBox(doorW, doorH, 0.12, bx + fx * face, doorH * 0.5, bz + fz * face, doorCol, rot);
            for (const sgn of [-1, 1]) b.addBox(w * 0.22, h * 0.17, 0.10, bx + fx * face + ox * sgn * w * 0.28, h * 0.55, bz + fz * face + oz * sgn * w * 0.28, 0x16202a, rot);
          }
          pieces.push([st0, b.vertexCount, bx, bz, lo]);
          litPieces.push([ls, lit.vertexCount, bx, bz, lo]);
          addStaticBox(sim.world, bx, lo + h * 0.5, bz, w * 0.5, h * 0.5, d * 0.5, GROUP.BUILDING, rot);
          placed.add(bx, bz, Math.min(w, d) * 0.46);
          if (tag === 'kiln') planDrive(drives, bx, bz, w, d, rot, fx, fz);
          count++;
          along += w + st.gap;
        }
      }
    }
  }
  ctx.buildingCount = count;
  const out = [];
  // Kilnworth's drives, a car on each (world/drives.js).
  const laid = layDrives(sim, graph, drives, (e) => e.pave || 0, at);
  ctx.parked = laid.parked;
  ctx.driveStrips = laid.strips;
  if (laid.mesh) out.push(laid.mesh);
  liftBuilder(lit, litPieces, at);
  const signMesh = shopSigns(signs);
  if (signMesh) out.push(signMesh);
  const litMesh = litWindows(lit);
  if (litMesh) out.push(litMesh);
  liftBuilder(b, pieces, at);
  const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
  mesh.name = 'town';
  buildingDetail(mesh, 'brick');
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  out.push(chunkMesh(mesh, 250));
  out.push(...buildPassages(ctx));
  return out;
}

/** The passages drawn, cobbled; and over some, a low arch: a room bridging the gap, too low for a van. */
function buildPassages(ctx) {
  const at = ctx.at, W = ctx.sim.world;
  const b = new MeshBuilder(), pieces = [];
  const cob = new MeshBuilder();
  for (const p of ctx.passages) {
    const L = Math.hypot(p.b.x - p.a.x, p.b.z - p.a.z), ux = (p.b.x - p.a.x) / L, uz = (p.b.z - p.a.z) / L;
    const pts = [];
    for (let s = 0; s <= L; s += 2) pts.push({ x: p.a.x + ux * s, z: p.a.z + uz * s });
    cob.addRibbon(pts, p.w, 0.08, 0x77706a);
    if (!p.arch) continue;
    // The arch, a few metres in from the lower row's end.
    const s0 = Math.min(6, L * 0.3), cx = p.a.x + ux * s0, cz = p.a.z + uz * s0, rot = Math.atan2(-uz, ux);
    const clear = 2.7, top = 7.2, deep = 6, side = 1.4, span = p.w + side * 2;
    const g = Math.min(at(cx, cz), at(cx + ux * deep * 0.5, cz + uz * deep * 0.5), at(cx - ux * deep * 0.5, cz - uz * deep * 0.5));
    const st = b.vertexCount;
    const nx = -uz, nz = ux;
    const col = new THREE.Color().setHSL(PASTELS[Math.floor(hash(cx, cz, 2) * PASTELS.length)][0], 0.3, 0.72);
    // Its piers either side, and the room over.
    for (const sd of [-1, 1]) {
      const o = (p.w / 2 + side / 2) * sd;
      b.addBox(side, top, deep, cx + nx * o, top / 2 - 0.5, cz + nz * o, col, rot);
      addStaticBox(W, cx + nx * o, g + top / 2 - 0.5, cz + nz * o, side / 2, top / 2, deep / 2, GROUP.BUILDING, rot);
    }
    b.addBox(span, top - clear, deep, cx, clear + (top - clear) / 2, cz, col, rot);
    b.addTaperedBox(span * 1.04, 1.8, deep * 1.08, cx, top + 0.9, cz, 0x3a3f47, 0.5, 0.92, rot);
    b.addBox(p.w + 0.2, 0.35, deep + 0.1, cx, clear + 0.17, cz, 0x4a443e, rot);
    addStaticBox(W, cx, g + clear + (top - clear) / 2, cz, span / 2, (top - clear) / 2, deep / 2, GROUP.BUILDING, rot);
    pieces.push([st, b.vertexCount, cx, cz, g]);
    ctx.placed.add(cx, cz, span * 0.5);
  }
  const out = [];
  if (cob.vertexCount) {
    const m = new THREE.Mesh(cob.build(), vertexColorMaterial());
    const p = m.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + at(p.getX(k), p.getZ(k)));
    m.geometry.computeBoundingSphere();
    m.name = 'extras';
    m.receiveShadow = true;
    m.material.polygonOffset = true;
    m.material.polygonOffsetFactor = -2;
    m.material.polygonOffsetUnits = -4;
    out.push(m);
  }
  if (b.vertexCount) {
    liftBuilder(b, pieces, at);
    const m = new THREE.Mesh(b.build(), vertexColorMaterial());
    m.name = 'town';
    buildingDetail(m, 'brick');
    m.castShadow = true;
    m.receiveShadow = true;
    out.push(m);
  }
  return out;
}

// =====================================================================
//  The harbour and the pier
// =====================================================================

export function buildHarbour(ctx) {
  const W = ctx.sim.world, at = ctx.at, h = ctx.harbour, rng = ctx.lrng;
  const b = new MeshBuilder();
  // The quay walls in stone, the lighthouse and the lifeboat station in brick and slate: "everything has textures ... the boat
  // building doesn't have textures". The boats stay painted (b).
  const qb = new MeshBuilder(), hb = new MeshBuilder();
  const stone = 0x8a8274, dark = 0x4d4a44;
  for (const a of h.arms) {
    for (let k = 0; k < a.pts.length - 1; k++) {
      const p = a.pts[k], q = a.pts[k + 1], len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 0.1) continue;
      const mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2, rot = Math.atan2(q.x - p.x, q.z - p.z), top = (a.top[k] + a.top[k + 1]) / 2;
      // From the sea floor up: the wall, the band of weed at the water, the top; a parapet along the sea side.
      qb.addBox(a.hw * 2, top + 1, len + 0.3, mx, (top - 1) / 2, mz, stone, rot);
      qb.addBox(a.hw * 2 + 0.05, 0.6, len + 0.35, mx, SEA - 0.1, mz, 0x2f3a2c, rot);
      const nx = (q.z - p.z) / len * a.outSide, nz = -(q.x - p.x) / len * a.outSide;
      const o = a.hw - 0.35;
      qb.addBox(0.7, 1.1, len + 0.3, mx + nx * o, top + 0.55, mz + nz * o, dark, rot);
      addStaticBox(W, mx, (top - 1 - HILL_SINK) / 2, mz, a.hw, (top + 1 - HILL_SINK) / 2, len / 2 + 0.15, GROUP.BUILDING, rot);
      addStaticBox(W, mx + nx * o, top + 0.55, mz + nz * o, 0.35, 0.55, len / 2 + 0.15, GROUP.BUILDING, rot);
    }
    // Bollards along the harbour side, for the boats' ropes.
    for (let k = 3; k < a.pts.length - 1; k += 4) {
      const p = a.pts[k], q = a.pts[k + 1], len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      const nx = -(q.z - p.z) / len * a.outSide, nz = (q.x - p.x) / len * a.outSide, o = a.hw - 0.6;
      b.addBox(0.4, 0.6, 0.4, p.x + nx * o, a.top[k] + 0.3, p.z + nz * o, 0x222222, 0);
    }
  }
  // The little lighthouse on the end of the east arm, green-topped.
  const ea = h.arms[1], tip = ea.pts[ea.pts.length - 1], ty = ea.top[ea.top.length - 1];
  hb.addTaperedBox(2.6, 6, 2.6, tip.x, ty + 3, tip.z, 0xf2f0ea, 0.75, 0.75, 0);
  hb.addBox(2.2, 1.4, 2.2, tip.x, ty + 6.7, tip.z, 0x2e7d4a, 0);
  hb.addTaperedBox(2.4, 0.8, 2.4, tip.x, ty + 7.8, tip.z, 0x222222, 0.2, 0.2, 0);
  addStaticBox(W, tip.x, ty + 3, tip.z, 1.3, 3, 1.3, GROUP.BUILDING);
  // Boats on their moorings in the harbour, for looks: where they lie only. They were boxes ("there are still some old boat models
  // around ... they're really bad, so I don't want them. Only new boat models"); game/boats.js puts the new models there.
  const cz = coastZ(-650);
  ctx.stillBoats = [];
  for (let i = 0; i < 9; i++) {
    const x = rand(rng, -720, -585), z = rand(rng, cz + 28, cz + 110), rot = rand(rng, -0.4, 0.4) + (rng() < 0.5 ? 0 : Math.PI);
    if (ctx.deckAt(x, z) > -Infinity || at(x, z) > SEA - 0.8) continue;
    // Clear of the boats you can take (planMoorings).
    if ((ctx.moorings || []).some((m) => Math.hypot(m.x - x, m.z - z) < 12)) continue;
    // Two draws the old ones took, taken still, so nothing after them on the map moves.
    rand(rng, 6, 10); rng();
    if (ctx.stillBoats.some((s) => Math.hypot(s.x - x, s.z - z) < 10)) continue;
    ctx.stillBoats.push({ x, z, heading: rot });
  }
  // The lifeboat station on the beach by the east arm, its slipway down to the sea.
  {
    // Hollow, a floor in it, its door on the sea and the winch behind (game/slipway.js): a boat backed on to the slip is hauled in and
    // mended. It was a solid box with a door painted on.
    const S = ctx.slipway, x = S.x, z = (S.zDoor + S.zBack) / 2, F = S.yTop, hw = 5.2, D = S.zDoor - S.zBack, H = 8.6, side = (hw * 2 - S.doorW) / 2;
    const low = Math.min(at(x - hw, S.zDoor), at(x + hw, S.zDoor), at(x, S.zDoor)) - 1;
    const part = (w, h, d, px, py, pz, col, solid = true) => {
      hb.addBox(w, h, d, px, py, pz, col, 0);
      if (solid) addStaticBox(W, px, py, pz, w / 2, h / 2, d / 2, GROUP.BUILDING);
    };
    for (const sd of [-1, 1]) {
      part(0.4, H, D, x + sd * (hw - 0.2), F + H / 2, z, 0xf2f0ea);
      part(side, S.doorH + 0.1, 0.4, x + sd * (hw - side / 2), F + S.doorH / 2, S.zDoor - 0.2, 0xf2f0ea);
    }
    part(hw * 2, H, 0.4, x, F + H / 2, S.zBack + 0.2, 0xf2f0ea);
    part(hw * 2, H - S.doorH, 0.4, x, F + (H + S.doorH) / 2, S.zDoor - 0.2, 0xf2f0ea);
    part(hw * 2, 0.3, D, x, F + H, z, 0x5b6068);
    hb.addTaperedBox(hw * 2 + 0.8, 2.6, D + 0.8, x, F + H + 1.4, z, 0x1f3a6b, 0.3, 1, 0);
    // What it stands on: the floor, and the stone under it down to the beach.
    qb.addBox(hw * 2 + 0.6, F - low, D + 0.4, x, (F + low) / 2, z, 0x8a8274, 0);
    addStaticBox(W, x, (F + low) / 2, z, hw + 0.3, (F - low) / 2, D / 2 + 0.2, GROUP.BUILDING);
    qb.addBox(hw * 2 - 0.9, 0.04, D - 0.5, x, F + 0.02, z, 0x6b7078, 0);
    // The engine's place beside it, level with the road, a wall along its sea side: "it's at the moment on a tilt".
    const P = S.pad, pl = Math.min(at(P.x0, P.z1 + 3), at(P.x1, P.z1 + 3), P.y) - 1;
    qb.addBox(P.x1 - P.x0, 0.06, P.z1 - P.z0, (P.x0 + P.x1) / 2, P.y + 0.02, (P.z0 + P.z1) / 2, 0x7d7f82, 0);
    for (const px of [P.x0 + 0.4, (P.x0 + P.x1) / 2, P.x1 - 0.4]) b.addBox(0.14, 0.03, 9.5, px, P.y + 0.07, P.z1 - 5.6, 0xf2c21b, 0);
    for (const [w, d, wx, wz] of [[P.x1 - P.x0 + 1, 0.6, (P.x0 + P.x1) / 2, P.z1 + 0.3], [0.6, P.z1 - P.z0 - 3, P.x1 + 0.3, (P.z0 + 3 + P.z1) / 2]]) {
      qb.addBox(w, P.y + 0.9 - pl, d, wx, (P.y + 0.9 + pl) / 2, wz, 0x8a8274, 0);
      addStaticBox(W, wx, (P.y + 0.9 + pl) / 2, wz, w / 2, (P.y + 0.9 - pl) / 2, d / 2, GROUP.BUILDING);
    }
    // The slipway: from the doors down the beach into the water, on the slope -- it was one level slab at the doors' height, out in
    // the air over the beach and the sea ("the boathouse isn't right"). Out to where the sea is 1.2 m deep, as a lifeboat needs.
    // And solid, to the sea floor: "as a boat, you can kind of go to the side of it and kind of just go through it".
    const hs = 2.6, bot = S.yFoot - 3, z0 = S.zDoor + 0.1, z1 = S.zFoot;
    const v = [[-hs, F, z0], [hs, F, z0], [hs, S.yFoot, z1], [-hs, S.yFoot, z1], [-hs, bot, z0], [hs, bot, z0], [hs, bot, z1], [-hs, bot, z1]];
    const tri = [0, 3, 2, 0, 2, 1, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4];
    const wedge = new THREE.BufferGeometry();
    wedge.setAttribute('position', new THREE.Float32BufferAttribute(tri.flatMap((i) => [x + v[i][0], v[i][1], v[i][2]]), 3));
    wedge.computeVertexNormals();
    qb.addGeometry(wedge, new THREE.Matrix4(), 0x6b665e);
    wedge.dispose();
    const slab = RAPIER.ColliderDesc.convexHull(new Float32Array(v.flatMap((p) => [x + p[0], p[1], p[2]])));
    if (slab) W.createCollider(slab.setFriction(0.5).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), W.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
    // Its rails, either side, and its kerbs.
    const len = Math.hypot(z1 - z0, F - S.yFoot), m4 = new THREE.Matrix4().makeRotationX(Math.atan2(F - S.yFoot, z1 - z0));
    m4.setPosition(x, (F + S.yFoot) / 2, (z0 + z1) / 2);
    for (const [sd, w, up, col] of [[-1.6, 0.14, 0.07, 0x3b3b3b], [1.6, 0.14, 0.07, 0x3b3b3b], [-2.45, 0.3, 0.12, 0xd8d2c2], [2.45, 0.3, 0.12, 0xd8d2c2]]) {
      const r = new THREE.BoxGeometry(w, up * 2, len);
      qb.addGeometry(r.toNonIndexed(), m4.clone().multiply(new THREE.Matrix4().makeTranslation(sd, up, 0)), col);
      r.dispose();
    }
    for (const sd of [-1.6, 1.6]) qb.addBox(0.14, 0.12, D - 2, x + sd, F + 0.06, z + 0.6, 0x3b3b3b, 0);
    // A wall down each side of it, standing out of the water where the slip is under it: a hull floats over the slip's foot, so with
    // the slip alone solid a boat still went across the end of it. Black and yellow posts at the ends, to back in between.
    const wallAt = (z) => Math.max(lerp(F, S.yFoot, (z - z0) / (z1 - z0)) + 0.3, S.level + 0.75);
    for (const sd of [-1, 1]) {
      for (let q = z0; q < z1 - 0.01;) {
        const e = Math.min(z1, q + 2.4), top = Math.max(wallAt(q), wallAt(e)), px = x + sd * (hs + 0.2);
        qb.addBox(0.4, top - bot, e - q, px, (top + bot) / 2, (q + e) / 2, 0x8a8274, 0);
        qb.addBox(0.5, 0.12, e - q, px, top + 0.06, (q + e) / 2, 0xd8d2c2, 0);
        addStaticBox(W, px, (top + bot) / 2, (q + e) / 2, 0.2, (top - bot) / 2, (e - q) / 2, GROUP.BUILDING);
        q = e;
      }
      for (let k = 0; k < 4; k++) qb.addBox(0.3, 0.45, 0.3, x + sd * (hs + 0.2), S.level + 1.1 + k * 0.45, z1 - 0.2, k % 2 ? 0x23262a : 0xf2c21b, 0);
    }
    ctx.placed.add(P.x1 - 5, (P.z0 + P.z1) / 2, 9);
    ctx.placed.add(x, z, 9);
  }
  const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
  mesh.name = 'extras';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const quay = rockDetail(new THREE.Mesh(qb.build(), vertexColorMaterial()));
  const houses = buildingDetail(new THREE.Mesh(hb.build(), vertexColorMaterial()), 'brick');
  for (const m of [quay, houses]) { m.name = 'extras'; m.castShadow = true; m.receiveShadow = true; }
  return [mesh, quay, houses, ...buildPier(ctx)];
}

/** The pier: a deck on iron legs out over the sea, railings you can go through, and the pavilion and the helter-skelter on the end. */
function buildPier(ctx) {
  const W = ctx.sim.world, pr = ctx.harbour.pier;
  const b = new MeshBuilder();
  const deck = 0x8a6a4a, iron = 0x3a3f44, rail = 0xe8e4da;
  const z1 = pr.z0 + pr.len, zEnd = z1 - pr.end;
  b.addBox(pr.hw * 2, 0.4, zEnd - pr.z0, pr.x, pr.y - 0.2, (pr.z0 + zEnd) / 2, deck, 0);
  b.addBox(pr.endHw * 2, 0.4, pr.end, pr.x, pr.y - 0.2, (zEnd + z1) / 2, deck, 0);
  addStaticBox(W, pr.x, pr.y - HILL_SINK - 0.3, (pr.z0 + zEnd) / 2, pr.hw, 0.3, (zEnd - pr.z0) / 2, GROUP.BUILDING);
  addStaticBox(W, pr.x, pr.y - HILL_SINK - 0.3, (zEnd + z1) / 2, pr.endHw, 0.3, pr.end / 2, GROUP.BUILDING);
  // Legs, in pairs, down to the sea floor.
  for (let z = pr.z0 + 16; z < z1; z += 9) {
    const hw = z > zEnd ? pr.endHw : pr.hw;
    for (const sd of [-1, 1]) {
      const g = ctx.grid.at(pr.x + sd * (hw - 0.6), z);
      b.addBox(0.5, pr.y - g, 0.5, pr.x + sd * (hw - 0.6), (pr.y + g) / 2 - 0.2, z, iron, 0);
    }
    b.addBox(hw * 2, 0.3, 0.3, pr.x, pr.y - 1.4, z, iron, 0);
  }
  // Railings: posts and a top rail. Nothing solid: a car can go through them and off.
  for (const [za, zb, hw] of [[pr.z0 + 8, zEnd, pr.hw], [zEnd, z1, pr.endHw]]) {
    for (const sd of [-1, 1]) {
      for (let z = za; z <= zb; z += 3) b.addBox(0.1, 1.0, 0.1, pr.x + sd * (hw - 0.1), pr.y + 0.5, z, rail, 0);
      b.addBox(0.12, 0.1, zb - za, pr.x + sd * (hw - 0.1), pr.y + 1.0, (za + zb) / 2, rail, 0);
    }
  }
  // The pavilion, and the helter-skelter beside it.
  const pz = z1 - 14;
  b.addBox(12, 5.5, 14, pr.x - 2, pr.y + 2.75, pz, 0xf4f0e6, 0);
  b.addTaperedBox(12.4, 3.5, 14.4, pr.x - 2, pr.y + 7.2, pz, 0x2f7d8c, 0.25, 0.3, 0);
  addStaticBox(W, pr.x - 2, pr.y + 2.75, pz, 6, 2.75, 7, GROUP.BUILDING);
  const hx = pr.x + 6, hz = z1 - 26;
  for (let k = 0; k < 6; k++) b.addTaperedBox(3.4 - k * 0.3, 1.6, 3.4 - k * 0.3, hx, pr.y + 0.8 + k * 1.6, hz, k % 2 ? 0xd8262d : 0xf4f0e6, 0.95, 0.95, 0);
  b.addTaperedBox(2.6, 2.2, 2.6, hx, pr.y + 10.7, hz, 0xd8262d, 0.05, 0.05, 0);
  addStaticBox(W, hx, pr.y + 5, hz, 1.6, 5, 1.6, GROUP.BUILDING);
  // Planks on the deck, the pavilion and the helter-skelter in boards too (buildtex.js rockDetail 'wood').
  const mesh = rockDetail(new THREE.Mesh(b.build(), vertexColorMaterial()), 'wood', 2.4);
  mesh.name = 'extras';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Lamps along it.
  for (let z = pr.z0 + 14; z < zEnd; z += 22) for (const sd of [-1, 1]) ctx.props.push({ kind: 'lamp', x: pr.x + sd * (pr.hw - 0.5), z, rot: sd > 0 ? -Math.PI / 2 : Math.PI / 2 });
  return [mesh];
}

// =====================================================================
//  The front: the promenade's sea wall, lamps and benches, beach huts
// =====================================================================

export function buildSeafront(ctx) {
  const { graph } = ctx, W = ctx.sim.world, at = ctx.at, rng = ctx.lrng;
  const b = new MeshBuilder(), pieces = [], wb = new MeshBuilder();
  let since = 0, lampSince = 0, benchSince = 0;
  for (const e of graph.edges) {
    if (e.dead || e.tag !== 'esplanade') continue;
    const pts = e.points;
    for (let k = 0; k < pts.length - 1; k++) {
      const p = pts[k], q = pts[k + 1], len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 0.5) continue;
      let nx = -(q.z - p.z) / len, nz = (q.x - p.x) / len;
      if (seaward(p.x + nx * 10, p.z + nz * 10) < seaward(p.x, p.z)) { nx = -nx; nz = -nz; }
      const o = e.width / 2 + e.pave + 0.3, mx = (p.x + q.x) / 2 + nx * o, mz = (p.z + q.z) / 2 + nz * o, rot = Math.atan2(q.x - p.x, q.z - p.z);
      since += len; lampSince += len; benchSince += len;
      // A gap down to the sand every so often (a slipway), and none by the pier or the harbour.
      // And none in line with the harbour's arms or the lifeboat station: "make sure you can drive your car onto the jetty" (the boats,
      // planMoorings). `window.__oldMoorings` as it was.
      const toArm = ctx.moorings && (ctx.harbour.arms.some((a) => Math.abs(mx - a.pts[0].x) < 9) || (mx > -584 && mx < -551));
      const nearPier = Math.abs(mx - ctx.harbour.pier.x) < 8 || Math.abs(mx + 650) < 40 || toArm;
      // (Nor down a cliff.)
      const cliff = !window.__oldPromenade && at(mx + nx * 12, mz + nz * 12) < at(mx, mz) - 3;
      const gap = (since % 95 < 9 && !cliff) || nearPier;
      // Where the road kinks, a short bit of it can come out across the road: three stood on the Esplanade.
      const on = graph.nearestEdge(mx, mz, 14);
      if (on && on.dist < on.edge.width / 2 + 0.4) continue;
      if (!gap) {
        const g = at(mx, mz), st = b.vertexCount;
        if (window.__oldPromenade) {
          b.addBox(0.6, 0.85, len + 0.1, mx, 0.42, mz, 0xcfc8b8, rot);
          b.addBox(0.75, 0.12, len + 0.12, mx, 0.9, mz, 0xe9e4d8, rot);
          pieces.push([st, b.vertexCount, mx, mz, g]);
        } else {
          // Corner to corner with the next, each end on the ground it is over: level boxes stood in steps, with gaps on the bends.
          const end = (i) => {
            const u = pts[Math.max(0, i - 1)], w = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(w.x - u.x, w.z - u.z) || 1;
            let ex = -(w.z - u.z) / l, ez = (w.x - u.x) / l;
            if (ex * nx + ez * nz < 0) { ex = -ex; ez = -ez; }
            return { x: pts[i].x + ex * o, z: pts[i].z + ez * o };
          };
          const A = end(k), B = end(k + 1), L = Math.hypot(B.x - A.x, B.z - A.z), cx = (A.x + B.x) / 2, cz = (A.z + B.z) / 2, r = Math.atan2(B.x - A.x, B.z - A.z);
          wb.addBox(0.6, 1.15, L + 0.06, cx, 0.27, cz, 0xcfc8b8, r);
          wb.addBox(0.75, 0.12, L + 0.08, cx, 0.9, cz, 0xe9e4d8, r);
        }
        addStaticBox(W, mx, g + 0.42, mz, 0.3, 0.6, len / 2 + 0.05, GROUP.BUILDING, rot);
      }
      if (lampSince > 26) {
        lampSince = 0;
        ctx.props.push({ kind: 'lamp', x: mx - nx * 0.9, z: mz - nz * 0.9, rot: Math.atan2(-nx, -nz) });
      }
      if (benchSince > 44 && !gap) {
        benchSince = 0;
        ctx.props.push({ kind: 'bench', x: mx - nx * 1.6, z: mz - nz * 1.6, rot: Math.atan2(nx, nz) });
        ctx.props.push({ kind: 'bin', x: mx - nx * 1.6 + (q.x - p.x) / len * 2, z: mz - nz * 1.6 + (q.z - p.z) / len * 2, rot: Math.atan2(nx, nz) });
      }
    }
  }
  // Beach huts in a row along the sand west of the harbour, each its own colour.
  const huts = [0xd8262d, 0x2c6db5, 0xf2c21b, 0x2f8a4c, 0xf4f0e6, 0xe0398a, 0x5ab4e6, 0xf08a24];
  let n = 0;
  const hb = new MeshBuilder(), hpieces = [];
  for (let x = -1000; x < -790; x += 3.4) {
    const z = coastZ(x) - 15, g = at(x, z);
    if (ctx.waterAt(x, z) !== null || ctx.deckAt(x, z) > -Infinity || Math.abs(x - ctx.harbour.pier.x) < 10 || rng() < 0.08) continue;
    const st = hb.vertexCount, col = huts[n++ % huts.length];
    hb.addBox(2.6, 2.4, 2.4, x, 1.2, z, col, 0);
    hb.addTaperedBox(2.8, 0.9, 2.6, x, 2.85, z, 0xf4f0e6, 0.1, 1, 0);
    hb.addBox(1.0, 1.9, 0.08, x, 0.95, z + 1.22, 0x3a3a3a, 0);
    hpieces.push([st, hb.vertexCount, x, z, g]);
    addStaticBox(W, x, g + 1.2, z, 1.3, 1.2, 1.2, GROUP.BUILDING);
  }
  liftBuilder(b, pieces, at);
  const wall = rockDetail(new THREE.Mesh(wb.build(), vertexColorMaterial()), 'rock', 1.6);
  {
    const p = wall.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + at(p.getX(i), p.getZ(i)));
    wall.geometry.computeBoundingSphere();
  }
  liftBuilder(hb, hpieces, at);
  // The sea wall in stone and the huts in boards, not flat colour (buildtex.js rockDetail).
  const mesh = rockDetail(new THREE.Mesh(b.build(), vertexColorMaterial()), 'rock', 1.6);
  const hutMesh = rockDetail(new THREE.Mesh(hb.build(), vertexColorMaterial()), 'wood', 2.2);
  const all = (window.__oldPromenade ? [mesh, hutMesh] : [wall, hutMesh]);
  for (const m of all) { m.name = 'furniture'; m.castShadow = true; m.receiveShadow = true; }
  return all;
}

// =====================================================================
//  The church, the chapel, the shelf's cafe, the lighthouse
// =====================================================================

/** Somewhere near (x, z) clear of the roads and everything placed, facing the nearest road: { x, z, rot } or null. */
function findSpot(ctx, x0, z0, w, d, r0, r1) {
  const { graph } = ctx;
  for (let r = r0; r <= r1; r += 6) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU + r * 0.03, x = x0 + Math.cos(a) * r, z = z0 + Math.sin(a) * r;
      const q = graph.nearestEdge(x, z, 60);
      const rot = q ? Math.atan2(q.x - x, q.z - z) : 0;
      if (graph.overlapsRoad(x, z, w, d, rot, 2) || !ctx.placed.free(x, z, Math.max(w, d) * 0.55) || ctx.waterAt(x, z) !== null
        || (ctx.passages || []).some((p) => boxNearSeg(x, z, w, d, rot, p.a, p.b, 2))) continue;
      const f = footing(ctx.at, x, z, w, d, rot);
      if (f.fall > 4) continue;
      return { x, z, rot, lo: f.lo };
    }
  }
  return null;
}

export function buildLandmarks(ctx) {
  const W = ctx.sim.world, at = ctx.at;
  const b = new MeshBuilder(), pieces = [];
  const out = [];
  // St Peter's, on top of the old town's hill.
  const ch = findSpot(ctx, -575, 175, 16, 30, 0, 110);
  if (ch) {
    const { x, z, rot, lo } = ch, s = b.vertexCount;
    b.addBox(14, 10, 24, x, 5 - 2, z, 0x8f887a, rot);
    b.addTaperedBox(14.6, 6, 24.6, x, 10 + 3 - 2, z, 0x3d3c3a, 0.12, 1, rot);
    const fx = Math.sin(rot), fz = Math.cos(rot), tx = x - fx * 13, tz = z - fz * 13;
    b.addBox(6.5, 24, 6.5, tx, 12 - 2, tz, 0x8a8273, rot);
    for (const [ox, oz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      const c = Math.cos(rot), sn = Math.sin(rot);
      b.addTaperedBox(0.9, 2.2, 0.9, tx + ox * c + oz * sn, 22 + 1.1 - 2 + 1, tz - ox * sn + oz * c, 0x8a8273, 0.3, 0.3, rot);
    }
    pieces.push([s, b.vertexCount, x, z, lo]);
    addStaticBox(W, x, lo + 5, z, 7, 7, 12, GROUP.BUILDING, rot);
    addStaticBox(W, tx, lo + 11, tz, 3.25, 13, 3.25, GROUP.BUILDING, rot);
    ctx.placed.add(x, z, 16);
    ctx.placed.add(tx, tz, 5);
  }
  // Kilnworth's chapel, dark stone, on a corner of the green.
  const cp = findSpot(ctx, 1000, 930, 13, 20, 0, 60);
  if (cp) {
    const { x, z, rot, lo } = cp, s = b.vertexCount;
    b.addBox(12, 9, 18, x, 4.5 - 1, z, 0x6d5a4a, rot);
    b.addTaperedBox(12.6, 5, 18.6, x, 9 + 2.5 - 1, z, 0x2f3338, 0.1, 1, rot);
    pieces.push([s, b.vertexCount, x, z, lo]);
    addStaticBox(W, x, lo + 4.5, z, 6, 6, 9, GROUP.BUILDING, rot);
    ctx.placed.add(x, z, 12);
  }
  // The shelf: a cafe by the car park, and benches at its edge, over the town and the sea.
  {
    for (const [ox, oz] of [[20, 44], [-12, 44], [38, 30], [-36, 24]]) {
      const x = SHELF.x + ox, z = SHELF.z + oz, g = at(x, z), s = b.vertexCount;
      if (ctx.graph.overlapsRoad(x, z, 10, 8, 0, 2) || Math.abs(g - TUNNEL_Y) > 1.5) continue;
      b.addBox(10, 3.6, 8, x, 1.8, z, 0x6b4a32, 0);
      b.addTaperedBox(10.6, 2, 8.6, x, 4.6, z, 0x2f3338, 0.2, 1, 0);
      pieces.push([s, b.vertexCount, x, z, g]);
      addStaticBox(W, x, g + 1.8, z, 5, 1.8, 4, GROUP.BUILDING);
      ctx.placed.add(x, z, 7);
      break;
    }
    let benches = 0;
    for (let a = 0.25; a < 0.75 && benches < 3; a += 0.04) {
      const x = SHELF.x + Math.cos(a * Math.PI) * (SHELF.r - 5), z = SHELF.z + Math.sin(a * Math.PI) * (SHELF.r - 5);
      if (ctx.graph.overlapsRoad(x, z, 2, 2, 0, 2) || !ctx.placed.free(x, z, 3)) continue;
      ctx.props.push({ kind: 'bench', x, z, rot: Math.atan2(Math.cos(a * Math.PI), Math.sin(a * Math.PI)) });
      ctx.placed.add(x, z, 2);
      benches++;
      a += 0.08;
    }
  }
  // The lighthouse on Saltmouth Head, at the end of its road: white, a black band, its lamp turning at night (buildEggs).
  {
    const x = -1372, z = coastZ(-1372) - 22, g = at(x, z);
    // Down to the lowest ground under the tower and the keeper's house: built on the middle's height alone, the house hung in the
    // air off the slope ("the lighthouse isn't seated properly"). White and black as painted, not brick: its own mesh.
    const drop = g - footing(at, x + 3, z - 1, 16, 8, 0).lo + 0.6;
    const lb = new MeshBuilder();
    lb.addBox(6.6, drop + 0.4, 6.6, x, (0.4 - drop) / 2, z, 0x8a8274, 0);
    lb.addTaperedBox(6, 18, 6, x, 9, z, 0xf4f2ec, 0.62, 0.62, 0);
    lb.addTaperedBox(4.85, 3, 4.85, x, 12, z, 0x1e1e1e, 0.92, 0.92, 0);
    lb.addBox(4.2, 2.6, 4.2, x, 19.4, z, 0x9fb6c4, 0);
    lb.addTaperedBox(4.6, 1.8, 4.6, x, 21.6, z, 0x1e1e1e, 0.1, 0.1, 0);
    lb.addBox(8, 3.5, 6, x + 6, 1.75, z - 2, 0xf4f2ec, 0);
    lb.addBox(8.4, drop, 6.4, x + 6, -drop / 2, z - 2, 0x8a8274, 0);
    lb.addTaperedBox(8.6, 1.8, 6.6, x + 6, 4.4, z - 2, 0x3d3c3a, 1, 0.1, 0);
    // A door and windows.
    lb.addBox(1.1, 2.1, 0.1, x + 6, 1.05, z + 1.05, 0x2c4a6b, 0);
    for (const wx of [3.6, 8.4]) lb.addBox(1.2, 1.1, 0.1, x + wx, 1.9, z + 1.05, 0x33475a, 0);
    for (const wy of [4.5, 8.5, 15]) lb.addBox(0.6, 0.9, 0.1, x, wy, z + 3 * (1 - 0.38 * wy / 18) + 0.04, 0x33475a, 0);
    liftBuilder(lb, [[0, lb.vertexCount, x, z, g]], at);
    const tower = new THREE.Mesh(lb.build(), vertexColorMaterial());
    tower.name = 'town';
    tower.castShadow = true;
    tower.receiveShadow = true;
    out.push(tower);
    addStaticBox(W, x, g + 10, z, 2.6, 10, 2.6, GROUP.BUILDING);
    addStaticBox(W, x + 6, g + 1.75 - drop / 2, z - 2, 4, 1.75 + drop / 2, 3, GROUP.BUILDING);
    ctx.placed.add(x, z, 8);
    ctx.lighthouse = { x, z, y: g + 19.4 };
  }
  liftBuilder(b, pieces, at);
  const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
  buildingDetail(mesh, 'brick');
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'town';
  out.push(mesh);
  return out;
}

// =====================================================================
//  Boulders and walls
// =====================================================================

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

/** A rough boulder: an icosahedron, its corners pushed about, squashed a little. */
function boulderGeo(seed, detail = 0) {
  const g = new THREE.IcosahedronGeometry(1, detail).toNonIndexed();
  const p = g.attributes.position;
  const bump = new Map();
  for (let k = 0; k < p.count; k++) {
    const key = `${p.getX(k).toFixed(3)},${p.getY(k).toFixed(3)},${p.getZ(k).toFixed(3)}`;
    if (!bump.has(key)) bump.set(key, 0.78 + hash(p.getX(k) + seed, p.getZ(k), p.getY(k)) * 0.44);
    const f = bump.get(key);
    p.setXYZ(k, p.getX(k) * f, p.getY(k) * f * 0.8, p.getZ(k) * f);
  }
  g.computeVertexNormals();
  return g;
}

const ROCK_BACK = 2.2;
/**
 * Boulders along the Carn Road wherever the ground falls away from it, and round the outside of every hairpin: "so you can't just
 * like skip any kind of windy bits". So too down the Gap Road's hairpins and the Dam Road. Not along the shelf's edge, where the drop
 * is the point -- "make it so you can push stuff off the edge and have like a massive drop" -- which has a fence a car goes through;
 * nor along the Gap Road's ledge: "if you fall off, obviously it's a very long way down." Scree on the mountain, and stacks off the
 * cliffs.
 */
export function buildRocks(ctx) {
  const { graph } = ctx, W = ctx.sim.world, at = ctx.at, rng = ctx.lrng;
  const geos = [0, 1, 2, 3, 4, 5].map((k) => boulderGeo(k * 17.3));
  const crags = [0, 1, 2, 3].map((k) => boulderGeo(5 + k * 31.7, 1));
  const b = new MeshBuilder(), fence = new MeshBuilder(), fencePieces = [];
  const rockCol = (x, z) => new THREE.Color().setHSL(0.08, 0.06 + hash(x, z, 1) * 0.05, 0.36 + hash(x, z, 2) * 0.12);
  const boulder = (x, z, r, solid = true) => {
    const g = at(x, z);
    _e.set(rand(rng, -0.3, 0.3), rand(rng, 0, TAU), rand(rng, -0.3, 0.3));
    _q.setFromEuler(_e);
    _s.set(r * rand(rng, 0.9, 1.25), r * rand(rng, 0.8, 1.1), r * rand(rng, 0.9, 1.25));
    _v.set(x, g + r * 0.45, z);
    _m.compose(_v, _q, _s);
    b.addGeometry(geos[Math.floor(rng() * geos.length)], _m, rockCol(x, z));
    if (solid) {
      const body = W.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, g + r * 0.45, z));
      W.createCollider(RAPIER.ColliderDesc.ball(r * 0.92).setFriction(0.8).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)), body);
    }
  };
  let boulders = 0;
  const onShelf = (x, z) => Math.hypot(x - SHELF.x, z - SHELF.z) < SHELF.r + 30;
  for (const e of graph.edges) {
    if (e.dead || !(e.tag === 'carn' || e.tag === 'pass' || e.tag === 'damroad')) continue;
    const pts = e.points;
    let next = 0;
    const S = [0];
    for (let k = 1; k < pts.length; k++) S.push(S[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
    const L = S[S.length - 1];
    let k = 0;
    for (let s = 4; s < L - 4; s += 0.5) {
      if (s < next) continue;
      while (k < pts.length - 2 && S[k + 1] < s) k++;
      const p = pts[k], q = pts[k + 1], t = (s - S[k]) / ((S[k + 1] - S[k]) || 1);
      const x = lerp(p.x, q.x, t), z = lerp(p.z, q.z, t);
      const dl = Math.hypot(q.x - p.x, q.z - p.z) || 1, tx = (q.x - p.x) / dl, tz = (q.z - p.z) / dl, nx = -tz, nz = tx;
      // How much the road turns here: round a hairpin, the outside of it gets a row.
      const p0 = pts[Math.max(0, k - 3)], p1 = pts[Math.min(pts.length - 1, k + 4)];
      const t0 = Math.atan2(q.z - p0.z, q.x - p0.x), t1 = Math.atan2(p1.z - q.z, p1.x - q.x);
      const turn = Math.atan2(Math.sin(t1 - t0), Math.cos(t1 - t0));
      const g0 = at(x, z);
      let placedHere = false;
      for (const side of [-1, 1]) {
        const off = e.width / 2 + 1.3;
        const drop = g0 - at(x + nx * side * (off + 7), z + nz * side * (off + 7));
        const outside = Math.abs(turn) > 0.35 && Math.sign(turn) === -side;
        // The occasional one at the edge, not a wall of them: "there's way too many ... just the occasional boulder, but at the
        // edge". Where it falls away, or round the outside of a bend, one in three spots.
        if (!(drop > 4 || outside) || rng() > 0.34) continue;
        const r = rand(rng, 0.75, 1.35);
        // Back off the tarmac, ROCK_BACK m more than they were. Right at its edge, the one outside a hairpin stopped every police car
        // that took the bend a little wide: up against it, nose on, until it gave up and backed off.
        const back = off + r * 0.6 + (window.__oldRocks ? 0 : ROCK_BACK), bx = x + nx * side * back, bz = z + nz * side * back;
        if (onShelf(bx, bz) || graph.overlapsRoad(bx, bz, r * 1.4, r * 1.4, 0, -0.2)) continue;
        if (Math.abs(at(bx, bz) - g0) > 3) continue;
        boulder(bx, bz, r);
        boulders++;
        placedHere = true;
      }
      next = s + (placedHere ? rand(rng, 14, 30) : 2);
    }
  }
  // The shelf's edge: a post-and-rail fence you can put a car through.
  // Now panels the street furniture can knock over (game/streetprops.js 'fence'): "there's some fences that I can just seem to go
  // straight through. They'd be hittable, and then they get knocked over." They were a drawn mesh with nothing solid to them.
  // (`window.__oldFence` for the drawn one.)
  const oldFence = typeof window !== 'undefined' && window.__oldFence;
  for (const e of graph.edges) {
    if (e.dead || e.tag !== 'carn') continue;
    const pts = e.points;
    const run = { '-1': 0, '1': 0 };
    for (let k = 0; k < pts.length - 1; k += 1) {
      const p = pts[k], q = pts[k + 1], len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 0.5 || !onShelf(p.x, p.z)) continue;
      const nx = -(q.z - p.z) / len, nz = (q.x - p.x) / len;
      for (const side of [-1, 1]) {
        const o = e.width / 2 + 1.6, fx = (p.x + q.x) / 2 + nx * side * o, fz = (p.z + q.z) / 2 + nz * side * o;
        const g = at(fx, fz);
        if (g - at(fx + nx * side * 8, fz + nz * side * 8) < 3) continue;
        if (!oldFence) {
          run[side] += len;
          if (run[side] >= 3) { run[side] = 0; ctx.props.push({ kind: 'fence', x: fx, z: fz, rot: Math.atan2(-nx * side, -nz * side) }); }
          continue;
        }
        const st = fence.vertexCount, rot = Math.atan2(q.x - p.x, q.z - p.z);
        fence.addBox(0.14, 1.1, 0.14, 0, 0.55, 0, 0x6b5136, rot);
        fence.addBox(0.08, 0.1, len + 0.2, 0, 1.0, 0, 0x7a5e40, rot);
        fence.addBox(0.08, 0.1, len + 0.2, 0, 0.55, 0, 0x7a5e40, rot);
        fencePieces.push([st, fence.vertexCount, fx, fz, g]);
      }
    }
  }
  // Translate the fence's pieces to where they are (built at the origin).
  for (const [s, e2, x, z] of fencePieces) for (let k = s; k < e2; k++) { fence.pos[k * 3] += x; fence.pos[k * 3 + 2] += z; }
  liftBuilder(fence, fencePieces, at);
  // Scree high on the Black Carn, off the roads; and stacks out from the cliffs, in the sea.
  for (let i = 0; i < 1400 && boulders < 2600; i++) {
    const x = rand(rng, -300, 460), z = rand(rng, -1200, 800);
    const g = at(x, z);
    if (g < 150 || graph.edgesNear(x, z, 20).length || ctx.bores.some((bo) => bo.contains(x, z, bo.slot + 10))) continue;
    boulder(x, z, rand(rng, 0.8, 2.6), true);
    boulders++;
  }
  for (const [z, dx, r, hgt] of [[700, 34, 9, 26], [760, 58, 6, 18], [1180, 26, 5, 14], [1240, 44, 4, 9]]) {
    const x = seaEdgeX(z) - dx;
    // A column of broken rock, narrowing to its top: one smooth twenty-sided lump each, they looked like dice in the water.
    for (let k = 0, y = -1.5; k < 6; k++) {
      const t = k / 5, rr = r * (0.95 - 0.6 * t), hh = hgt / 6;
      _e.set((hash(z, k, 1) - 0.5) * 0.3, hash(z, k, 2) * TAU, (hash(z, k, 3) - 0.5) * 0.3); _q.setFromEuler(_e);
      _s.set(rr * (0.85 + hash(z, k, 4) * 0.35), hh, rr * (0.7 + hash(z, k, 5) * 0.3));
      _v.set(x + (hash(z, k, 6) - 0.5) * r * 0.35, y + hh * 0.7, z + (hash(z, k, 7) - 0.5) * r * 0.35);
      _m.compose(_v, _q, _s);
      b.addGeometry(crags[(k + z) % crags.length | 0], _m, new THREE.Color(k < 2 ? 0x6f6a5f : 0xa9a194));
      y += hh * 1.05;
    }
    addStaticBox(W, x, hgt / 2, z, r * 0.7, hgt / 2, r * 0.55, GROUP.BUILDING);
  }
  ctx.boulders = boulders;
  const out = [];
  const rocks = new THREE.Mesh(b.build(), vertexColorMaterial());
  rockDetail(rocks);
  rocks.name = 'rocks';
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  out.push(chunkMesh(rocks, 250));
  for (const [m, name] of [[fence, 'furniture']]) {
    if (!m.vertexCount) continue;
    const mesh = new THREE.Mesh(m.build(), vertexColorMaterial());
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.push(mesh);
  }
  return out;
}

// =====================================================================
//  Trees
// =====================================================================

function addTreeT(ctx, b, pieces, x, z, scale = 1, planted = false) {
  const { rng, graph } = ctx;
  if (graph.overlapsRoad(x, z, 2.4, 2.4, 0, 2.5)) return false;
  const h = rand(rng, 6.5, 13) * scale;
  if (nearBuilding(ctx.sim.world, x, z, h * 0.4)) return false;
  if ((!planted && ctx.clearAt(x, z)) || ctx.waterAt(x, z) !== null) return false;
  if (Math.abs(x) > WORLD_HALF - 40 || Math.abs(z) > WORLD_HALF - 40) return false;
  if (!ctx.placed.free(x, z, 1.5)) return false;
  const crown = new THREE.Color().setHSL(rand(rng, 0.22, 0.31), rand(rng, 0.30, 0.48), rand(rng, 0.12, 0.21));
  const s = b.vertexCount;
  drawTree(b, x, z, h, crown, rand(rng, 0, TAU), 0.35);
  pieces.push([s, b.vertexCount, x, z]);
  addTrunk(ctx.sim.world, x, ctx.at(x, z), z, trunkRadius(x, z, h, 0.35));
  return true;
}

/**
 * Woods in the valleys and on the lower slopes, a few along the lanes; none in the works' yards, on the heather and rock up high, the
 * beaches, over the tunnels -- nor far from a road, or far above or below one: a fire is set in a wood, and an engine has to get to it.
 */
export function buildTrees(ctx) {
  const { rng, graph } = ctx, at = ctx.at;
  const b = new MeshBuilder(), pieces = [];
  const reachable = (x, z) => {
    const near = graph.edgesNear(x, z, 120);
    if (!near.length) return false;
    const q = graph.nearestEdge(x, z, 120);
    if (!q || q.dist > 130) return false;
    return Math.abs(at(x, z) - at(q.x, q.z)) < 22;
  };
  const ok = (x, z) => {
    const g = at(x, z);
    if (g > 140 || g < SEA + 2 || seaward(x, z) > -55) return false;
    if (Math.hypot(x - TOWN_C.x, z - TOWN_C.z) > 420 && Math.hypot(x - TOWN_C.x, z - TOWN_C.z) < 820 && x > -1200 && x < -240 && z > -10) return false;
    if (ctx.bores.some((bo) => bo.contains(x, z, bo.slot + 30))) return false;
    // None on the Black Carn: the Carn Road's terraces up its face wooded were a hill of their own in front of it.
    if (ridgeU(x, z) < 0.97) return false;
    if (Math.abs(z - TUNNEL.a.z) < 60 && x > TUNNEL.a.x - 20 && x < TUNNEL.b.x + 20) return false;
    if (ctx.works.pads.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 10) || inKilnworth(x, z)) return false;
    // Nor along Moor Road, kept for the hospital, the police station and the fire station.
    if (graph.edgesNear(x, z, 75).some((e) => e.tag === 'moor')) return false;
    const d = 4, sl = Math.hypot(at(x + d, z) - at(x - d, z), at(x, z + d) - at(x, z - d)) / (2 * d);
    return sl < 0.42 && reachable(x, z);
  };
  // Woods: clumps where the ground suits.
  for (let c = 0; c < 260; c++) {
    const cx = rand(rng, -1440, 1440), cz = rand(rng, -1440, 900);
    if (!ok(cx, cz)) continue;
    const n = Math.floor(rand(rng, 6, 18)), spread = rand(rng, 16, 46);
    for (let i = 0; i < n; i++) {
      const x = cx + rand(rng, -spread, spread), z = cz + rand(rng, -spread, spread);
      if (ok(x, z)) addTreeT(ctx, b, pieces, x, z, rand(rng, 0.8, 1.2));
    }
  }
  // The woods (seasideplan.js FORESTS): dense, a tree every 10 m or so, up the fells too -- "a dense forest with a road going through".
  let forest = 0;
  for (const F of FORESTS) {
    for (let z = F.z0; z < F.z1; z += 10) {
      for (let x = F.x0; x < F.x1; x += 10) {
        const px = x + rand(rng, -4, 4), pz = z + rand(rng, -4, 4);
        if (rng() > forestAt(px, pz) * 0.92) continue;
        const g = at(px, pz);
        if (g < SEA + 2 || seaward(px, pz) > -40 || ridgeU(px, pz) < 0.97) continue;
        if (ctx.works.pads.some((p) => Math.hypot(px - p.x, pz - p.z) < p.r + 10)) continue;
        if (ctx.bores.some((bo) => bo.contains(px, pz, bo.slot + 30))) continue;
        const d = 4, sl = Math.hypot(at(px + d, pz) - at(px - d, pz), at(px, pz + d) - at(px, pz - d)) / (2 * d);
        if (sl > 0.8) continue;
        if (addTreeT(ctx, b, pieces, px, pz, rand(rng, 0.85, 1.3))) forest++;
      }
    }
  }
  ctx.forestTrees = forest;
  // Along the country roads.
  for (const e of graph.edges) {
    if (e.dead || e.kind !== 'country' || e.tag === 'moor') continue;
    for (const s of runsOf(e)) {
      const steps = Math.floor(s.len / 24);
      for (let k = 0; k < steps; k++) {
        if (rng() < 0.55) continue;
        const t = (k + 0.5) / steps, px = lerp(s.a.x, s.b.x, t), pz = lerp(s.a.z, s.b.z, t);
        const dx = (s.b.x - s.a.x) / s.len, dz = (s.b.z - s.a.z) / s.len, side = rng() < 0.5 ? 1 : -1, off = e.width * 0.5 + rand(rng, 6, 18);
        const x = px - dz * off * side, z = pz + dx * off * side;
        if (ok(x, z)) addTreeT(ctx, b, pieces, x, z, rand(rng, 0.85, 1.15));
      }
    }
  }
  for (const st of ctx.stations || []) for (const p of stationTrees(st)) addTreeT(ctx, b, pieces, p.x, p.z, rand(rng, 0.75, 1.0), true);
  // Kilnworth's gardens, and round the edge of its green.
  for (let z = KILN.z0 - 15; z < KILN.z0 + KILN.gap * (KILN.rows - 1) + 40; z += 15) {
    for (let x = KILN.x0 - 20; x < KILN.x1 + 30; x += 15) {
      const px = x + rand(rng, -5, 5), pz = z + rand(rng, -5, 5), gr = Math.hypot(px - GREEN.x, pz - GREEN.z);
      if (rng() < 0.42 || gr < GREEN.r - 9 || graph.overlapsRoad(px, pz, 2, 2, 0, 5.5) || onDrive(ctx.driveStrips, px, pz, 1.5)) continue;
      addTreeT(ctx, b, pieces, px, pz, rand(rng, 0.6, 0.95), true);
    }
  }
  if (!b.vertexCount) return [];
  liftBuilder(b, pieces, at);
  if (b.low) liftBuilder(b.low, b.lowPieces, at);
  const tm = treeDetail(new THREE.Mesh(b.build(), vertexColorMaterial()));
  tm.name = 'trees';
  tm.castShadow = true;
  return [chunkTrees(tm, lowTrees(b))];
}

// =====================================================================
//  Things to find
// =====================================================================

/**
 * "Add some Easter eggs." A police car cut in the chalk of the Black Carn's west face, like the old white horses; a wreck on the
 * rocks under the cliffs; the smugglers' cave in the cliff, barrels and a lantern; a cairn, a trig point and a sign on the summit;
 * a giant sandcastle on the beach; a giant rubber duck in the harbour; and at night, the lighthouse turning. (Kilnworth's are in
 * world/seasideworks.js.)
 */
export function buildEggs(ctx) {
  const W = ctx.sim.world, at = ctx.at, rng = ctx.xrng;
  const meshes = [], names = [], night = [], movers = [];
  const b = new MeshBuilder(), pieces = [];
  // The chalk police car: flat white shapes laid on the hillside, 70 m long, facing the town.
  {
    const cx = -95, cz = -60, chalk = new MeshBuilder();
    const S = 1.0, A = 0.9;          // turned to face south-west, down over the town
    const put = (pts) => {
      const ca = Math.cos(A), sa = Math.sin(A);
      return pts.map(([u, v]) => ({ x: cx + (u * ca - v * sa) * S, z: cz + (u * sa + v * ca) * S }));
    };
    const quad = (u0, v0, u1, v1) => {
      const q = put([[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
      chalk.addQuadY(q[0].x, q[0].z, q[1].x, q[1].z, q[2].x, q[2].z, q[3].x, q[3].z, 0, 0xf2f0ea);
    };
    const disc = (u, v, r) => { for (let k = 0; k < 12; k++) { const a0 = (k / 12) * TAU, a1 = ((k + 1) / 12) * TAU; const q = put([[u, v], [u + Math.cos(a0) * r, v + Math.sin(a0) * r], [u + Math.cos(a1) * r, v + Math.sin(a1) * r], [u, v]]); chalk.addQuadY(q[0].x, q[0].z, q[1].x, q[1].z, q[2].x, q[2].z, q[3].x, q[3].z, 0, 0xf2f0ea); } };
    // Body, cabin, wheels, light bar: a side view, about 70 m long.
    quad(-35, -6, 35, 6);
    quad(-16, -6, 14, -16);
    quad(-6, -16, 4, -20);
    disc(-20, 7, 6.5); disc(20, 7, 6.5);
    const m = new THREE.Mesh(chalk.build(), vertexColorMaterial());
    const p = m.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) p.setY(k, ctx.at(p.getX(k), p.getZ(k)) + 0.18);
    m.geometry.computeBoundingSphere();
    m.material.polygonOffset = true; m.material.polygonOffsetFactor = -2; m.material.polygonOffsetUnits = -4;
    m.name = 'extras';
    meshes.push(m);
    names.push('chalk police car');
  }
  // The wreck on the rocks under the cliffs.
  {
    const z = 1010, x = seaEdgeX(z) - 14, g = Math.max(SEA - 1.2, at(x, z)), rot = 0.7, st = b.vertexCount;
    b.addTaperedBox(5, 3, 18, x, g + 1, z, 0x4a3426, 0.55, 0.7, rot);
    b.addBox(4.2, 0.3, 14, x, g + 2.4, z, 0x5c4532, rot);
    b.addBox(0.4, 9, 0.4, x + Math.sin(rot) * 2, g + 5, z + Math.cos(rot) * 2, 0x3a2a1e, rot + 0.3);
    pieces.push([st, b.vertexCount, x, z, 0]);
    addStaticBox(W, x, g + 1.2, z, 2.4, 1.6, 8.5, GROUP.BUILDING, rot);
    names.push('shipwreck');
  }
  // The smugglers' cave: a dark mouth in the cliff at the water, facing out to sea, barrels and a lantern inside.
  {
    // Where the cliff meets the water there, and the mouth set into it: an arch of dark, a rim of fallen rock round it. It was a
    // black block 8 m deep, sticking out of the cliff.
    const z = 880, g = SEA - 0.4, st = b.vertexCount;
    let x = seaEdgeX(z) - 8;
    while (x < seaEdgeX(z) + 14 && at(x, z) < SEA + 0.8) x += 0.5;
    // Leaning back with the face: how far it has gone in by the top of the mouth.
    let top = x;
    while (top < x + 10 && at(top, z) < SEA + 5) top += 0.5;
    const lean = Math.atan2(top - x, 5), back = Math.tan(lean);
    x -= 0.3;
    const mouth = new THREE.CircleGeometry(4.2, 14, 0, Math.PI).toNonIndexed();
    _e.set(0, -Math.PI / 2, -lean, 'ZYX'); _q.setFromEuler(_e); _e.order = 'XYZ'; _s.set(1, 1.25 / Math.cos(lean), 1); _v.set(x - 0.5, g, z);
    _m.compose(_v, _q, _s);
    b.addGeometry(mouth, _m, new THREE.Color(0x0b0b0c));
    mouth.dispose();
    for (let k = 0; k <= 10; k++) {
      const a = (k / 10) * Math.PI, rim = 0.9 + hash(k, z, 1) * 0.6;
      b.addTaperedBox(rim * 1.6, rim * 1.6, rim * 1.6, x - 0.2 + Math.sin(a) * 5.2 * back, g + Math.sin(a) * 5.4, z + Math.cos(a) * 4.5, 0x8d877a, 0.6, 0.7, hash(k, z, 2) * 3);
    }
    for (let k = 0; k < 4; k++) b.addTaperedBox(1, 1.2, 1, x - 1.5, g + 0.6 + (k === 3 ? 1.2 : 0), z - 2.5 + k * 1.4, 0x5a3a20, 0.85, 0.85, 0);
    b.addBox(0.4, 0.5, 0.4, x - 1.5, g + 1.6, z + 2.5, 0xffb347, 0);
    pieces.push([st, b.vertexCount, x, z, 0]);
    names.push("smugglers' cave");
  }
  // The summit: a cairn, a trig point, and a sign with its height on it.
  {
    let sx = 100, sz = -260, best = -Infinity;
    for (let x = -20; x <= 220; x += 4) for (let z = -460; z <= -60; z += 4) { const h = at(x, z); if (h > best) { best = h; sx = x; sz = z; } }
    const st = b.vertexCount;
    for (let k = 0; k < 9; k++) b.addTaperedBox(3.2 - k * 0.3, 0.5, 3.2 - k * 0.3, sx + 4, 0.25 + k * 0.45, sz, 0x6e6a63, 0.9, 0.9, k * 0.4);
    b.addTaperedBox(0.9, 1.3, 0.9, sx - 3, 0.65, sz, 0xeeeeea, 0.75, 0.75, 0);
    b.addBox(0.12, 2.2, 0.12, sx, 1.1, sz + 3, 0x5a4632, 0);
    pieces.push([st, b.vertexCount, sx, sz]);
    addStaticBox(W, sx + 4, best + 1.8, sz, 1.6, 2, 1.6, GROUP.BUILDING);
    addStaticBox(W, sx - 3, best + 0.65, sz, 0.45, 0.65, 0.45, GROUP.BUILDING);
    if (typeof document !== 'undefined') {
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 128;
      const g2 = cv.getContext('2d');
      g2.fillStyle = '#3b2a1c'; g2.fillRect(0, 0, 256, 128);
      g2.fillStyle = '#f0e6cc'; g2.textAlign = 'center'; g2.font = 'bold 40px Georgia, serif';
      g2.fillText('BLACK CARN', 128, 52);
      g2.font = '34px Georgia, serif';
      g2.fillText(`${Math.round(best)} m`, 128, 98);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), new THREE.MeshLambertMaterial({ map: new THREE.CanvasTexture(cv), side: THREE.DoubleSide }));
      sign.position.set(sx, best + 2.4, sz + 3.08);
      sign.name = 'extras';
      meshes.push(sign);
    }
    ctx.summit = { x: sx, z: sz, y: best };
    names.push('summit cairn');
  }
  // A sandcastle as big as a house on Saltmouth's beach.
  {
    const x = -760, z = coastZ(-760) - 9, g = at(x, z), st = b.vertexCount, sand = 0xd9bf86;
    b.addBox(9, 2.4, 9, x, 1.2, z, sand, 0);
    b.addBox(5, 2.2, 5, x, 3.5, z, sand, 0);
    for (const [ox, oz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) {
      b.addTaperedBox(2.2, 4.2, 2.2, x + ox, 2.1, z + oz, sand, 0.8, 0.8, 0);
      b.addTaperedBox(2.4, 0.9, 2.4, x + ox, 4.6, z + oz, 0xcfb47a, 1, 1, 0);
    }
    b.addBox(0.08, 3, 0.08, x, 6.1, z, 0x5a4632, 0);
    b.addBox(1.4, 0.8, 0.04, x + 0.7, 7.1, z, 0xd8262d, 0);
    pieces.push([st, b.vertexCount, x, z, g]);
    addStaticBox(W, x, g + 1.2, z, 4.5, 1.2, 4.5, GROUP.BUILDING);
    addStaticBox(W, x, g + 3.5, z, 2.5, 1.1, 2.5, GROUP.BUILDING);
    names.push('giant sandcastle');
  }
  liftBuilder(b, pieces, at);
  const m = new THREE.Mesh(b.build(), vertexColorMaterial());
  m.name = 'extras';
  m.castShadow = true;
  m.receiveShadow = true;
  meshes.push(m);
  // The rubber duck, bobbing in the harbour.
  {
    const d = new MeshBuilder();
    d.addTaperedBox(4, 2.4, 5.4, 0, 0.6, 0, 0xffd21f, 0.75, 0.8, 0);
    d.addTaperedBox(2.4, 2.2, 2.4, 0, 2.8, -1.4, 0xffd21f, 0.8, 0.8, 0);
    d.addTaperedBox(1.4, 0.5, 1.2, 0, 2.6, -2.9, 0xf08a24, 0.7, 0.4, 0);
    for (const sd of [-1, 1]) d.addBox(0.3, 0.35, 0.1, sd * 0.6, 3.3, -2.62, 0x111111, 0);
    const duck = new THREE.Mesh(d.build(), vertexColorMaterial());
    duck.name = 'extras';
    duck.castShadow = true;
    const dx = -650, dz = coastZ(-650) + 70;
    duck.position.set(dx, SEA - 0.2, dz);
    duck.rotation.y = 0.6;
    movers.push((t) => { duck.position.y = SEA - 0.2 + Math.sin(t * 1.3) * 0.18; duck.rotation.z = Math.sin(t * 0.9) * 0.06; duck.rotation.y = 0.6 + Math.sin(t * 0.13) * 0.4; });
    meshes.push(duck);
    names.push('rubber duck');
  }
  // At night, the lighthouse's beam going round.
  {
    if (ctx.lighthouse) {
      const L = ctx.lighthouse;
      const g = new THREE.ConeGeometry(9, 140, 16, 1, true);
      g.translate(0, -70, 0);
      g.rotateZ(Math.PI / 2);
      const beam = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
      beam.position.set(L.x, L.y, L.z);
      beam.visible = false;
      beam.name = 'extras';
      night.push(beam);
      movers.push((t) => { beam.rotation.y = t * 0.9; });
      meshes.push(beam);
      names.push('lighthouse beam (night)');
    }
  }
  const t0 = performance.now();
  return {
    meshes,
    names,
    update() { const t = (performance.now() - t0) / 1000; for (const f of movers) f(t); },
    setNight(on) { for (const o of night) o.visible = !!on; },
  };
}
