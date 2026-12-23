// Haldon Vale's set pieces: the quarry, the field shortcuts and the railway.
//
// "I'd like to do some cool on the new map ... Make it more interesting." Of
// the ideas put to them they picked three: a railway with a level crossing --
// "the barriers come down and a train goes through, and if you get across in
// time the police are stuck behind it" -- farm shortcuts with gates to smash,
// and a quarry: "just a big drop off somewhere where you can like have a
// massive fall down quarry. There don't have to be loads and loads of jumps
// there, but yeah, add some jumps." And the train: "we want a modern train".
//
// Planned in two halves round the height grid: where things go (plan*), which
// the grid needs to know about -- the quarry's floor and cliff, the railway's
// long section -- and then what is built on the finished ground (build*).
//
// `ctx.clearAt(x, z)` says whether a place belongs to one of them, so the
// hedges, trees, bales and turbines keep off it.

import * as THREE from 'three';
import { GROUP, groups, addStaticBox, RAPIER, raycast } from '../physics/world.js';
import { rand, randInt, clamp, lerp, smoothstep, TAU } from '../util/math.js';
import { WORLD_HALF, GRID_N, CELL, MeshBuilder, vertexColorMaterial } from './common.js';
import { HILL_SINK } from './terrain.js';
import { groundDetail } from './groundtex.js';
import { rockDetail } from './buildtex.js';
import { spline, segX, pointOn, roadDistance, inVillage } from './countrygen.js';

/** Bits in the clear mask. */
const CLEAR = { RAIL: 1, SHORTCUT: 2, QUARRY: 4 };

/** The quarry floor's radius, m -- the biggest of these that fits -- and the least cliff worth the name. */
const QUARRY_SIZES = [110, 100, 90, 80, 75];
const QUARRY_MIN_CLIFF = 14;
/** How far the floor is dug below the lowest ground round it, m: the way in is a ramp down. */
const QUARRY_DIG = 16;
const RAMP_LEN = 100;
/** The dirt track's banks: metres of bank for each metre of depth, and the widest, m. */
const BANK_FADE = 2.2;
const BANK_MAX = 45;
/** Half the cutting's width at the rim, m (13 m at the foot of the faces, so wider up here). */
const CUT_HALF = 22;
/** The quarry's rock beside the cutting: within this of its line, radians, in this many pieces a slice. */
const FINE_NEAR = 0.7;
const FINE_PIECES = 4;
/** The rock face, from inside the floor's edge to beyond it, m: thick enough to hide the grid's own slope, which on a 4 m lattice reaches up to a diagonal (5.7 m) either side of the edge. */
const FACE_IN = 6, FACE_OUT = 7;
/** How far outside the rock its height is read, inside the ground's held collar (terrain.js); how far its collider's outer edge is let down, m. */
const RIM_READ = 1.5;
const RIM_LIP = HILL_SINK + 0.15;
/** The terraces: how tall each face is meant to be, m, and how wide each ledge. See buildQuarry. */
const BENCH_RISE = 8;
/** The narrowest the floor may be left by the terraces, m: room for the jumps. */
const FLOOR_MIN = 45;
/** The haul road up the terraces: how wide, its least grade, and the level stretch at the top of each rise, rad. */
const HAUL_WIDE = 7;
const HAUL_GRADE = 0.15;
const HAUL_LANDING = 0.3;
/** How far a jump's side runs out for every metre it stands up. */
const SIDE_RUN = 1.6;
const BENCH_WIDE = 10;

/** How many shortcuts across the fields, and how much shorter than the road they must be. */
const SHORTCUTS = 8;
const SHORTCUT_GAIN = 1.8;
/** Gates: how fast one must be going to break, m/s; how long each of its four pieces is, m; how many pieces at most. */
const GATE_BREAK = 1.5;
/** Level-crossing arms: pieces one breaks into, seconds they lie there, seconds until a new arm. */
const BARRIER_BITS = 4;
const BARRIER_BITS_LAST = 25;
const BARRIER_BACK = 20;
/** Their posts: half their width, m; pieces one breaks into, as well as the board; how long each is, m. */
const POST_HALF = 0.13;
const POST_BITS = 3;
const POST_BIT = 0.87;
const GATE_PART = 1.05;
const GATE_PIECES = 160;
/** A gatepost, kg: heavier than the gate, light enough to go over. */
const POST_MASS = 60;

/** The railway: its bed's width, its steepest grade, where it ends (just inside the world's edge). */
const RAIL_BED = 6;
const RAIL_GRADE = 0.07;
/** How many lines that pass to choose the best of. */
const RAIL_CHOICES = 6;
const RAIL_END = 1185;
const GAUGE = 1.435;
/** How high the rails stand off the bed, m, and how far the drawn bed reaches either side of the line. */
const RAIL_TOP = 0.14;
const BED_HALF = 9;
/** The train: how fast, how many cars, how long each, how long between runs, s. */
export const TRAIN_SPEED = 33;
/** A train braking for a station, and pulling away from it, m/s/s. */
const TRAIN_BRAKE = 0.9;
const CARS = 5;
export const CAR_LEN = 23;
export const CAR_GAP = 1;
const TRAIN_WAIT = 30;
/** Lights flash this long before the train is on the crossing, s, and the barriers are down for the last DOWN_AT. */
const LIGHTS_AT = 14;
/** The barriers stay down this long after the train has cleared the crossing, s; and the angle of an arm that is up. */
const BARRIER_HOLD = 4;
const ARM_UP = Math.PI * 0.5;
const DOWN_AT = 10;

// =====================================================================
//  The mask
// =====================================================================

export function makeClearMask(ctx) {
  const mask = new Uint8Array(GRID_N * GRID_N);
  ctx.clearMask = mask;
  ctx.clearAt = (x, z, bits = 0xFF) => {
    const cx = ((x + WORLD_HALF) / CELL) | 0, cz = ((z + WORLD_HALF) / CELL) | 0;
    if (cx < 0 || cz < 0 || cx >= GRID_N || cz >= GRID_N) return false;
    return (mask[cz * GRID_N + cx] & bits) !== 0;
  };
}

function markDisc(ctx, x, z, r, bit) {
  const m = ctx.clearMask;
  const cx = (x + WORLD_HALF) / CELL, cz = (z + WORLD_HALF) / CELL, cr = r / CELL;
  const x0 = Math.max(0, Math.floor(cx - cr)), x1 = Math.min(GRID_N - 1, Math.ceil(cx + cr));
  const z0 = Math.max(0, Math.floor(cz - cr)), z1 = Math.min(GRID_N - 1, Math.ceil(cz + cr));
  // A row's run of cells found from its ends, not every cell of the square asked (as common.js paintDisc): the same
  // test decides, and along a row it holds over one run. Laid every half radius down the railway and the river,
  // the squares were a quarter of a second of Wexbury's load.
  const r2 = cr * cr;
  for (let j = z0; j <= z1; j++) {
    const dz2 = (j + 0.5 - cz) ** 2;
    if (dz2 > r2) continue;
    const inside = (i) => (i + 0.5 - cx) ** 2 + dz2 <= r2;
    const h = Math.sqrt(r2 - dz2);
    let lo = Math.max(x0, Math.ceil(cx - 0.5 - h)), hi = Math.min(x1, Math.floor(cx - 0.5 + h));
    while (lo > x0 && inside(lo - 1)) lo--;
    while (lo <= hi && !inside(lo)) lo++;
    while (hi < x1 && inside(hi + 1)) hi++;
    while (hi >= lo && !inside(hi)) hi--;
    for (let i = lo, k = j * GRID_N + lo; i <= hi; i++, k++) m[k] |= bit;
  }
}

export function markLine(ctx, pts, r, bit) {
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (r * 0.5)));
    for (let t = 0; t <= n; t++) markDisc(ctx, lerp(a.x, b.x, t / n), lerp(a.z, b.z, t / n), r, bit);
  }
}

/**
 * The nearest road within `r`, or null. RoadGraph.nearestEdge falls back to
 * scanning every road when its cells are empty, which across open country is
 * most of the time and far too slow to ask a few hundred thousand times.
 */
function roadNear(graph, x, z, r) {
  const cs = graph.cellSize;
  let best = null, bd = r;
  for (let cx = Math.floor((x - r) / cs); cx <= Math.floor((x + r) / cs); cx++) {
    for (let cz = Math.floor((z - r) / cs); cz <= Math.floor((z + r) / cs); cz++) {
      const list = graph.cells.get(cx * 73856093 ^ cz * 19349663);
      if (!list) continue;
      for (const id of list) {
        const e = graph.edges[id];
        // Most roads in a cell run nowhere near the point: their bounds say so
        // without walking every few-metre segment of them.
        const bb = e._bb || (e._bb = edgeBounds(e));
        if (x < bb.x0 - bd || x > bb.x1 + bd || z < bb.z0 - bd || z > bb.z1 + bd) continue;
        for (const s of e.segs) {
          const sx = s.b.x - s.a.x, sz = s.b.z - s.a.z;
          const t = clamp(((x - s.a.x) * sx + (z - s.a.z) * sz) / ((sx * sx + sz * sz) || 1), 0, 1);
          const d = Math.hypot(x - s.a.x - sx * t, z - s.a.z - sz * t);
          if (d < bd) { bd = d; best = { edge: e, dist: d, along: s.start + t * s.len }; }
        }
      }
    }
  }
  return best;
}

function edgeBounds(e) {
  const bb = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const s of e.segs) {
    for (const p of [s.a, s.b]) {
      bb.x0 = Math.min(bb.x0, p.x); bb.x1 = Math.max(bb.x1, p.x);
      bb.z0 = Math.min(bb.z0, p.z); bb.z1 = Math.max(bb.z1, p.z);
    }
  }
  return bb;
}

// =====================================================================
//  The quarry
// =====================================================================

/**
 * Where: cut into the flank of one of the named hills, away from every road,
 * village and farm, where the hill stands highest over the low side -- the
 * floor is at the level of the lowest point round it, so it opens onto the
 * fields there and is a cliff on the uphill side.
 */
export function planQuarry(ctx, base, hills) {
  let best = null;
  for (const R of QUARRY_SIZES) {
    if (best) break;
    for (const h of hills) quarrySites(ctx, base, h, R, (q) => { if (!best || q.score > best.score) best = q; });
  }
  if (!best) return null;
  markDisc(ctx, best.x, best.z, best.r + 12, CLEAR.QUARRY);
  // And the way in: "can you make maybe a dirt track go into the quarry?" From
  // the floor, up the ramp, and on in a straight line to the nearest road --
  // kept clear of hedges and trees, and drawn as ruts (buildQuarry).
  const ox = Math.cos(best.open), oz = Math.sin(best.open);
  const end = { x: best.x + ox * (best.r + RAMP_LEN), z: best.z + oz * (best.r + RAMP_LEN) };
  best.track = [
    { x: best.x + ox * best.r * 0.45, z: best.z + oz * best.r * 0.45 },
    end,
  ];
  // On to the nearest junction, not the nearest bit of road: the track is a
  // road to the police (addQuarryRoads), and a road has to meet another at a
  // junction. Within reach, and not in a village.
  let node = null, nd = 450;
  for (const n of ctx.graph.nodes) {
    if (!n.edges.length || ctx.villages.some((v) => Math.hypot(v.x - n.x, v.z - n.z) < v.r)) continue;
    // Not a farmyard, nor across one: the track ran straight to the nearest
    // junction, which could be a yard, and the dump truck on it drove through a
    // barn -- "I noticed it going through a building, like a farm building".
    if (n.edges.every((id) => ctx.graph.edges[id].farm)) continue;
    let nearFarm = false;
    for (let t = 0; t <= 1; t += 0.05) {
      const px = lerp(end.x, n.x, t), pz = lerp(end.z, n.z, t);
      if (ctx.farms.some((fm) => Math.hypot(fm.x - px, fm.z - pz) < 50)) { nearFarm = true; break; }
    }
    if (nearFarm) continue;
    const d = Math.hypot(n.x - end.x, n.z - end.z);
    if (d < nd) { nd = d; node = n; }
  }
  if (node) {
    best.track.push({ x: node.x, z: node.z });
    best.trackNode = node.id;
  }
  markLine(ctx, [{ x: best.x + ox * best.r, z: best.z + oz * best.r }, ...best.track.slice(1)], 10, CLEAR.QUARRY);
  return best;
}

function quarrySites(ctx, base, h, R, take) {
  const { graph } = ctx;
  {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU;
      for (const f of [0.3, 0.45, 0.6, 0.75, 0.9]) {
        const x = h.x + Math.cos(a) * h.r * f, z = h.z + Math.sin(a) * h.r * f;
        if (Math.abs(x) > WORLD_HALF - 220 || Math.abs(z) > WORLD_HALF - 220) continue;
        // Room round it: the rock goes out FACE_OUT past the floor, and the rim
        // beyond that is ground a car can reach the edge over.
        if (roadNear(graph, x, z, R + FACE_OUT + 18)) continue;
        if (ctx.villages.some((v) => Math.hypot(v.x - x, v.z - z) < v.r + R + 35)) continue;
        if (ctx.farms.some((fm) => Math.hypot(fm.x - x, fm.z - z) < R + 50)) continue;
        let lo = Infinity, hi = -Infinity, loA = 0, hiA = 0;
        for (let m = 0; m < 48; m++) {
          const b = (m / 48) * TAU;
          const y = base(x + Math.cos(b) * (R + 6), z + Math.sin(b) * (R + 6));
          if (y < lo) { lo = y; loA = b; }
          if (y > hi) { hi = y; hiA = b; }
        }
        // Dug QUARRY_DIG below the lowest point round it: "make sure the
        // quarry really drops down. A massive cliff." Opened up at its own
        // level the deepest face was 25 m; held above the world's floor, 35.
        // Then: "you can make the quarry go beneath the normal floor of the
        // map ... make it lower, because that's how it would look better."
        // So it goes under zero, through a hole in the floor (buildGround).
        const floor = lo - QUARRY_DIG;
        const cliff = hi - floor;
        if (cliff < QUARRY_MIN_CLIFF) continue;
        // The ramp in has to reach the fields without crossing a road.
        const ox = Math.cos(loA), oz = Math.sin(loA);
        let blocked = false;
        for (let d = R; d < R + RAMP_LEN - 20 && !blocked; d += 10) {
          if (roadNear(graph, x + ox * d, z + oz * d, 14)) blocked = true;
        }
        if (blocked) continue;
        // As deep as it can be, short of the cliff being all there is.
        const score = -Math.abs(cliff - 50);
        take({ x, z, r: R, floor, lo, open: loA, high: hiA, cliff, score });
      }
    }
  }
}

/**
 * What the height grid needs: the floor held level, the rim held exactly as it
 * is wherever it stands over the low side, and on the open side a ramp down
 * to the floor -- QUARRY_DIG over RAMP_LEN, gentle enough to drive out of.
 */
export function quarryGround(q, base) {
  const flatten = [{ x: q.x, z: q.z, r: q.r, fade: 0.01, h: q.floor }];
  const ox = Math.cos(q.open), oz = Math.sin(q.open);
  const ex = q.x + ox * (q.r + RAMP_LEN), ez = q.z + oz * (q.r + RAMP_LEN);
  const top = base(ex, ez);
  for (let d = q.r - 6; d <= q.r + RAMP_LEN; d += 4) {
    const t = clamp((d - (q.r - 6)) / (RAMP_LEN + 6), 0, 1);
    const x = q.x + ox * d, z = q.z + oz * d, h = lerp(q.floor, top, t);
    // Banks either side as wide as they are deep, near enough: a fixed 10 m
    // made them 59 degrees where the track cuts through the rim, and a car on
    // the edge of one rolled down it or was thrown -- "if I go on the edge of
    // that ... a really steep edge, so you start having weird stuff in my car".
    const fade = clamp((base(x, z) - h) * BANK_FADE, 10, BANK_MAX);
    flatten.push({ x, z, r: 8, fade, h });
  }
  // The rim held as a cliff all round but across the cutting and its banks,
  // which are graded like any bank (terrain.js, BANK_GRADE). "The two sides
  // of the dirt track, like right when it stops being like the terracing ...
  // there's an actual slope there that you can actually just get up if you go
  // fast enough ... I suddenly just hit a brick wall."
  // Only the cutting: a wider wedge (0.6 rad) graded the rim itself down
  // toward the track, and its edge was a step of up to 1 m and more cars
  // rolled (tests/trackbank.js, 4 of 20 against 2).
  const skip = { dir: q.open, half: CUT_HALF / q.r };
  return { flatten, pin: { x: q.x, z: q.z, r0: q.r + 0.01, r1: q.r + 9, above: q.floor + 2.5, skip, collar: { r: q.r + FACE_OUT, sample: q.r + FACE_OUT + 6 } } };
}

/**
 * The hole in the world's floor plate the quarry needs, since its floor and
 * the bottom of its ramp are under zero: the quarry and the ramp, with room
 * round them, and the depth of the plate under it. See buildGround.
 */
export function quarryHole(q) {
  const ox = Math.cos(q.open), oz = Math.sin(q.open);
  const ex = q.x + ox * (q.r + RAMP_LEN), ez = q.z + oz * (q.r + RAMP_LEN);
  const pad = q.r + FACE_OUT + 20;
  return {
    x0: Math.min(q.x - pad, ex - 30), x1: Math.max(q.x + pad, ex + 30),
    z0: Math.min(q.z - pad, ez - 30), z1: Math.max(q.z + pad, ez + 30),
    deep: q.floor - 4,
  };
}

/** Eight corners -> a closed prism, flat-shaded, into `b`. Corners: bottom 0-3, top 4-7, same order. */
function addPrism(b, c, colour) {
  const tri = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const pos = [];
  for (const t of tri) for (const k of t) pos.push(c[k][0], c[k][1], c[k][2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  b.addGeometry(g, new THREE.Matrix4(), colour);
  g.dispose();
}

/** The same eight corners as a fixed convex collider. */
function addHull(world, c, group = GROUP.BUILDING) {
  const pts = new Float32Array(c.length * 3);
  c.forEach((p, k) => { pts[k * 3] = p[0]; pts[k * 3 + 1] = p[1]; pts[k * 3 + 2] = p[2]; });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const desc = RAPIER.ColliderDesc.convexHull(pts);
  if (!desc) return null;
  world.createCollider(desc.setFriction(0.9).setCollisionGroups(groups(group, 0xFFFF)), body);
  return body;
}

/**
 * A jump: a kicker curving up from the ground to `height` over `len`, `width`
 * wide, its lip at (x, z) and its run-up behind it along -heading. Built of
 * convex slices so the face is curved -- flat at the foot, so a car rolls onto
 * it rather than into it, and steep at the lip. Each slice stands on the
 * ground under it, so it works on a slope.
 */
function addKicker(ctx, b, x, z, heading, len, width, height, colour) {
  const at = ctx.at;
  const fx = Math.sin(heading), fz = Math.cos(heading);      // toward the lip
  const sx = fz, sz = -fx;                                     // across
  const N = 6;
  const P = (s, side, out = 0) => ({ x: x - fx * (len - s) + sx * side * (width * 0.5 + out), z: z - fz * (len - s) + sz * side * (width * 0.5 + out) });
  const y = (s) => height * Math.pow(s / len, 1.7);
  for (let k = 0; k < N; k++) {
    const s0 = (k / N) * len, s1 = ((k + 1) / N) * len;
    const c = [];
    // Sloped sides, and at the lip a sloped back: a car that comes at it
    // from the side or from behind rides up it. With straight sides, one
    // driven into the side was shoved down through the floor.
    const corners = [P(s0, -1), P(s1, -1), P(s1, 1), P(s0, 1)];
    const ss = [s0, s1, s1, s0];
    for (let m = 0; m < 4; m++) {
      const sl = (y(ss[m]) + 0.6) * SIDE_RUN;
      let q = P(ss[m], m === 0 || m === 1 ? -1 : 1, sl);
      if (k === N - 1 && (m === 1 || m === 2)) q = { x: q.x + fx * (height + 0.6) * SIDE_RUN, z: q.z + fz * (height + 0.6) * SIDE_RUN };
      c.push([q.x, at(q.x, q.z) - 0.6, q.z]);
    }
    for (let m = 0; m < 4; m++) c.push([corners[m].x, at(corners[m].x, corners[m].z) + y(ss[m]) - (k === 0 && m % 3 === 0 ? 0.05 : 0), corners[m].z]);
    addHull(ctx.sim.world, c, GROUP.HILL | GROUP.RAMP);
    addPrism(b, c, colour);
  }
}

/** A table: up, a flat top, down. One convex piece. */
function addTable(ctx, b, x, z, heading, up, top, down, width, height, colour) {
  const at = ctx.at;
  const fx = Math.sin(heading), fz = Math.cos(heading), sx = fz, sz = -fx;
  const ground = at(x, z);
  const along = [-(top * 0.5 + up), -top * 0.5, top * 0.5, top * 0.5 + down];
  const hts = [0, height, height, 0];
  // Two hulls -- the up ramp and flat top, then the down ramp -- each convex.
  for (const [i0, i1, i2] of [[0, 1, 2], [1, 2, 3]]) {
    const c = [];
    const bottom = [], tops = [];
    for (const side of [-1, 1]) {
      for (const i of [i0, i1, i2]) {
        const px = x + fx * along[i] + sx * side * width * 0.5, pz = z + fz * along[i] + sz * side * width * 0.5;
        // Sloped sides, as on the kicker.
        const out = (hts[i] + 0.6) * SIDE_RUN;
        bottom.push([px + sx * side * out, ground - 0.6, pz + sz * side * out]);
        tops.push([px, ground + hts[i] - (hts[i] === 0 ? 0.05 : 0), pz]);
      }
    }
    for (const p of bottom) c.push(p);
    for (const p of tops) c.push(p);
    addHull(ctx.sim.world, c, GROUP.HILL | GROUP.RAMP);
    // Drawn as two prisms per hull: the slope and the flat.
    for (const [a, bb] of [[0, 1], [1, 2]]) {
      addPrism(b, [bottom[a], bottom[bb], bottom[bb + 3], bottom[a + 3], tops[a], tops[bb], tops[bb + 3], tops[a + 3]], colour);
    }
  }
}

/**
 * The quarry, on the finished ground: the rock face round the uphill side of
 * the floor -- solid, the grid's own cliff hidden behind it -- the jumps, and
 * the bales to aim at. Returns the meshes.
 */
const STEPS = 64;

/** The rim's height all the way round, STEPS + 1 of them: level with the ground behind the face, so a car comes onto it without a step. */
function quarryRims(ctx, q) {
  const rims = [];
  for (let m = 0; m <= STEPS; m++) {
    const a = (m / STEPS) * TAU;
    rims.push(ctx.at(q.x + Math.cos(a) * (q.r + FACE_OUT + RIM_READ), q.z + Math.sin(a) * (q.r + FACE_OUT + RIM_READ)));
  }
  return rims;
}

/**
 * On the finished ground, before the hedges and trees: the way off the top,
 * kept clear of them, and the bales on the floor. `q.edge` is where.
 *
 * Where the drop is deep and the ground up to the edge is smooth. At the
 * deepest point the way up came over the top of the hill, and a car doing
 * 100 km/h left the ground on the crest and was on its roof before it reached
 * the edge. A kicker at the edge was tried too: the ground climbs to the rim,
 * and a car on the grass at 40-60 km/h stalled on the kicker and rolled back
 * down it. Driving off the edge is the jump.
 */
export function planQuarryEdge(ctx, q) {
  const rims = quarryRims(ctx, q);
  const lipR = q.r + FACE_OUT + 0.5;
  let pick = q.high, pickScore = -Infinity, drop = 0;
  for (let m = 0; m < STEPS; m++) {
    const a = (m / STEPS) * TAU;
    const d = rims[m] - q.floor;
    if (d < 12) continue;
    let rough = 0, rise = 0, prev = rims[m];
    for (let r = lipR + 4; r <= lipR + 80; r += 4) {
      const h = ctx.at(q.x + Math.cos(a) * r, q.z + Math.sin(a) * r);
      rough = Math.max(rough, Math.abs(h - prev) / 4);
      rise = Math.max(rise, h - rims[m]);
      prev = h;
    }
    const score = d - 60 * Math.max(0, rough - 0.1) - 2 * Math.max(0, rise - 2);
    if (score > pickScore) { pickScore = score; pick = a; drop = d; }
  }
  const hx = Math.cos(pick), hz = Math.sin(pick);
  markLine(ctx, [{ x: q.x + hx * lipR, z: q.z + hz * lipR }, { x: q.x + hx * (lipR + 90), z: q.z + hz * (lipR + 90) }], 12, CLEAR.QUARRY);
  q.edge = { x: q.x + hx * lipR, z: q.z + hz * lipR, heading: Math.atan2(-hx, -hz), drop };
  // Bales lined up past the floor kicker's landing, to be scattered.
  const ox = Math.cos(q.open), oz = Math.sin(q.open), tx = -oz, tz = ox;
  const bales = [];
  for (let k = 0; k < 6; k++) {
    const a = 22 + (k % 3) * 2.2, c = 30 + Math.floor(k / 3) * 2.2;
    bales.push({ x: q.x + ox * a + tx * c, z: q.z + oz * a + tz * c, rot: 0 });
  }
  return bales;
}

export function buildQuarry(ctx, q) {
  const rng = ctx.xrng;
  const W = ctx.sim.world;
  const b = new MeshBuilder();
  const rims = quarryRims(ctx, q);
  // Terraced. "The quarry needs terracing ... have a look at a proper quarry
  // photo." The one looked at, Stoneycombe in Devon, is five or six benches of
  // near-sheer pink-grey limestone, each face six to ten metres, the ledges
  // grassed over and pale scree at the foot. One wall from floor to rim, ours
  // read as a concrete dam. So: two to five faces of about BENCH_RISE each, every
  // one set back BENCH_WIDE from the one below, the top one where the single
  // face was (so the way off the top is the same drop, onto a ledge if you go
  // over it slowly), the ledges green. The benches go into the floor, which is
  // why it is as wide as it is.
  let tallest = 0;
  for (const h of rims) tallest = Math.max(tallest, h - q.floor);
  const tiers = clamp(Math.round(tallest / BENCH_RISE), 2, 5);
  q.tiers = tiers;
  // Ledges a car can be on: "the terracing on the quarry, you can't actually
  // go on individual ones ... I seem to just kind of slide off". They were 5 m
  // and wandered 30% either way: 3 m in places, under a car's length. Now
  // BENCH_WIDE where the quarry has room for it, keeping a floor of FLOOR_MIN
  // for the jumps, and wandering a tenth.
  const bench = Math.min(BENCH_WIDE, (q.r - FACE_IN - FLOOR_MIN) / Math.max(1, tiers - 1));
  q.bench = bench;
  q.inner = q.r - FACE_IN - (tiers - 1) * bench;
  const P = (a, r) => [q.x + Math.cos(a) * r, q.z + Math.sin(a) * r];
  // Not a stadium: each ledge wanders in and out, and each face is a little
  // taller or shorter, smoothly round the circle so neighbouring slices meet.
  const rAt = (a, j) => q.r - FACE_IN - (tiers - 1 - j) * bench
    + (j < tiers - 1 ? Math.sin(a * 5 + j * 2.1) * bench * 0.1 : 0);
  const tAt = (a, h, j) => q.floor + (h - q.floor) * Math.min(1, (j + 1) / tiers
    + (j < tiers - 1 ? Math.sin(a * 3 + j * 1.3) * 0.04 : 0));
  const rimAt = (a) => {
    const f = ((((a % TAU) + TAU) % TAU) / TAU) * STEPS, m = Math.min(STEPS - 1, Math.floor(f));
    return lerp(rims[m], rims[m + 1], f - m);
  };
  // The top of the rock at an angle, for the haul truck's way out (countrylife.js).
  q.rimAt = rimAt;
  q.rimOut = q.r + FACE_OUT;
  q.rimIn = q.r - FACE_IN;
  const ledge = (s) => new THREE.Color().setHSL(rand(rng, 0.22, 0.27), rand(rng, 0.25, 0.4), rand(rng, 0.22, 0.3) + s);
  // Half the angle of the cutting the ramp comes in through.
  const gap = 13 / q.inner;
  // The face, in slices round the circle. Each slice's tops run from one
  // angle's height to the next, so a ledge is one surface you can drive along
  // rather than a row of steps.
  for (let m = 0; m < STEPS; m++) {
    const a0 = (m / STEPS) * TAU, a1 = ((m + 1) / STEPS) * TAU;
    const h0 = rims[m], h1 = rims[m + 1];
    // All the way round but for the cutting the ramp comes in through. Dug
    // below the low side, the quarry is a drop there too; walled only where
    // the ground stood high, as when it was not, the low side was left as raw
    // graded banks -- "it almost looks like there's a few bits left over".
    const mid = (a0 + a1) / 2;
    if (Math.abs(Math.atan2(Math.sin(mid - q.open), Math.cos(mid - q.open))) < gap) continue;
    if (Math.max(h0, h1) - q.floor < 2.5) continue;
    const lo = q.floor - 1.5, r1 = q.r + FACE_OUT;
    // Beside the cutting, in finer pieces. A slice's top runs straight from
    // one end to the other, 11 m round the rim, and where the dirt track's
    // banks are graded down past the rock's end the ground outside it dips
    // and rises six metres inside that: it left a 3 m trough along the
    // rock's outer edge. Each piece's ends at the ground just outside, as the
    // slice's are (quarryRims). Same random draws as one slice, so nothing
    // else on the map moves.
    const off = Math.abs(Math.atan2(Math.sin(mid - q.open), Math.cos(mid - q.open)));
    const n = off < FINE_NEAR ? FINE_PIECES : 1;
    const as = [], hs = [];
    for (let k = 0; k <= n; k++) {
      const ak = lerp(a0, a1, k / n);
      as.push(ak);
      hs.push(k === 0 ? h0 : k === n ? h1 : ctx.at(...P(ak, q.r + FACE_OUT + RIM_READ)));
    }
    for (let i = 0; i < tiers; i++) {
      // Pink-grey limestone, a little different face by face.
      const stone = new THREE.Color().setHSL(rand(rng, 0.02, 0.07), rand(rng, 0.14, 0.32), rand(rng, 0.46, 0.62));
      const grass = i < tiers - 1 ? ledge(rand(rng, -0.04, 0.06)) : null;
      for (let k = 0; k < n; k++) {
        const p0 = as[k], p1 = as[k + 1], g0 = hs[k], g1 = hs[k + 1];
        const ra = rAt(p0, i), rb = rAt(p1, i);
        const t0 = tAt(p0, g0, i), t1 = tAt(p1, g1, i);
        const [ax, az] = P(p0, ra), [bx, bz] = P(p1, rb), [cx, cz] = P(p1, r1), [dx, dz] = P(p0, r1);
        // The top one's outer edge let down under the hills' collider, which is
        // sunk HILL_SINK under the drawn ground: level with the drawn ground, it
        // stood up out of the collider a car's body rests on as a kerb all the
        // way round, 0.3-0.7 m. "When I kept on coming to the edge of the
        // quarry, I kept on hitting an invisible barrier. At least the police
        // cars did."
        //
        // Drawn level, though: drawn let down, the grid's triangles stood over the slope and cut it
        // in teeth, "almost points going in". Letting the collider down less, 0.2, had the nose
        // hit it at 26 m/s at 90 km/h: the lip stays.
        const lip = i === tiers - 1 ? RIM_LIP : 0;
        const c = [
          [ax, lo, az], [bx, lo, bz], [cx, lo, cz], [dx, lo, dz],
          [ax, t0, az], [bx, t1, bz], [cx, t1 - lip, cz], [dx, t0 - lip, dz],
        ];
        addHull(W, c);
        addPrism(b, [
          [ax, lo, az], [bx, lo, bz], [cx, lo, cz], [dx, lo, dz],
          [ax, t0, az], [bx, t1, bz], [cx, t1, cz], [dx, t0, dz],
        ], stone);
        // A band of darker bedding across the face, a little proud of it.
        const b0 = q.floor + (Math.min(h0, h1) - q.floor) * (i + 0.45) / tiers;
        const [ex, ez] = P(p0, ra - 0.08), [fx2, fz2] = P(p1, rb - 0.08);
        b.addWall([{ x: ex, z: ez }, { x: fx2, z: fz2 }], b0, b0 + 0.6, new THREE.Color().setHSL(0.05, 0.12, 0.4));
        // The ledge on top, grassed, up to the foot of the face above.
        if (grass) {
          const na = rAt(p0, i + 1), nb = rAt(p1, i + 1);
          const [gx, gz] = P(p1, nb), [hx2, hz2] = P(p0, na);
          addPrism(b, [
            [ax, t0 - 0.05, az], [bx, t1 - 0.05, bz], [gx, t1 - 0.05, gz], [hx2, t0 - 0.05, hz2],
            [ax, t0 + 0.06, az], [bx, t1 + 0.06, bz], [gx, t1 + 0.06, gz], [hx2, t0 + 0.06, hz2],
          ], grass);
        }
      }
      // There was scrub growing on the ledges, somewhere along each slice.
      // "There's lots of like, little bushes or trees like on the ledges, so
      // remove all of them." Drawn only, never in the way of anything, but
      // gone; its random draws are still taken, so nothing else on the map
      // moves (as with the ghost slices).
      if (grass && rng() < 0.55) {
        rng(); rand(rng, 0.3, 0.7); rand(rng, 0.8, 1.8); ledge(-0.05); rng();
      }
    }
  }
  // There was a haul road here: a ramp up the foot of each face in turn, floor
  // to rim, round the quarry from just past the cutting, with a dump truck
  // working it. Taken out: "Can you remove the root given zigzag and up the
  // quarry bit? Because that kind of, yeah, can't do that." The ledges are now
  // reached only by falling onto them, which is what the arrest on them is
  // for (Heat._checkLedges). Its truck runs the dirt track instead
  // (countrylife.js).
  //
  // Where its first rise ran is still worked out, and the scree heaps below
  // still left off it: a heap placed there would take random draws the map
  // after it was made with, and move everything built after the quarry.
  const ledgeAt = (a, k) => (k < 0 ? q.floor : tAt(a, rimAt(a), k));
  const room = TAU - 2 * gap - 0.4;
  let need = 0;
  for (let k = 0; k < tiers; k++) {
    const a = q.open + gap + 0.2 + (k * room) / tiers;
    need += (ledgeAt(a, k) - ledgeAt(a, k - 1)) / (rAt(a, k) - HAUL_WIDE * 0.5);
  }
  const grade = Math.max(HAUL_GRADE, need / (room - tiers * HAUL_LANDING));
  const firstFrom = q.open + gap + 0.2;
  const firstTo = firstFrom + (ledgeAt(firstFrom, 0) - q.floor) / grade / (rAt(firstFrom, 0) - HAUL_WIDE * 0.5) + HAUL_LANDING;
  // Scree heaps at the foot of the deepest faces, pale, to drive up.
  const onRoad = (aa) => {
    const d = Math.atan2(Math.sin(aa - firstFrom), Math.cos(aa - firstFrom));
    return d >= -0.15 && d <= firstTo - firstFrom + 0.15;
  };
  for (let k = 0; k < 4; k++) {
    const a = q.high + (k - 1.5) * 0.45;
    if (onRoad(a)) continue;
    const r = q.inner - 5;
    const [sx, sz] = P(a, r);
    const g = ctx.at(sx, sz);
    const w = rand(rng, 5, 7), top = rand(rng, 1.2, 2), h = rand(rng, 2, 3.2);
    const fx = Math.cos(a), fz = Math.sin(a), px = -fz, pz = fx;
    const c = [];
    for (const [half, y] of [[w, g - 0.5], [top, g + h]]) {
      for (const [u, v] of [[-1, -1], [-1, 1], [1, 1], [1, -1]]) c.push([sx + fx * u * half + px * v * half, y, sz + fz * u * half + pz * v * half]);
    }
    addHull(W, c, GROUP.HILL | GROUP.RAMP);
    addPrism(b, c, new THREE.Color().setHSL(0.07, 0.06, rand(rng, 0.66, 0.74)));
  }

  // The jumps. "There don't have to be loads and loads of jumps."
  const ox = Math.cos(q.open), oz = Math.sin(q.open);          // toward the open side
  const tx = -oz, tz = ox;                                      // across the floor
  const ramp = 0x8c8070;
  // On the floor: a kicker across it, and a table to clear.
  const kx = q.x + ox * 22 - tx * 12, kz = q.z + oz * 22 - tz * 12;
  addKicker(ctx, b, kx, kz, Math.atan2(tx, tz), 10, 5, 2.2, ramp);
  addTable(ctx, b, q.x - ox * 22, q.z - oz * 22, Math.atan2(-tx, -tz), 9, 7, 9, 6, 1.8, ramp);
  // Where they are, roughly, for the trucks to keep clear of (countrylife.js):
  // the kicker from its run-up to its lip, the table either way along it.
  // Each a rectangle: its middle, the way it runs (ax, az), half its length
  // that way and half its width across.
  q.jumps = [
    { x: kx - tx * 5, z: kz - tz * 5, ax: tx, az: tz, along: 5, across: 2.5 },
    { x: q.x - ox * 22, z: q.z - oz * 22, ax: tx, az: tz, along: 12.5, across: 3 },
  ];

  // In stone, faces, boulders and jumps alike: "textured the quarry and all the stuff in the quarry as well" (buildtex.js rockDetail,
  // as Saltmouth's crags). `window.__flatRocks` for flat colour.
  const mesh = rockDetail(new THREE.Mesh(b.build(), vertexColorMaterial()));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'quarry';
  // The dirt track in: ruts from the floor up the ramp and on to the road.
  const t = new MeshBuilder();
  const pts = [];
  for (let k = 0; k < q.track.length - 1; k++) {
    const a = q.track[k], c = q.track[k + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.z - a.z) / 3));
    for (let m = 0; m < n; m++) pts.push({ x: lerp(a.x, c.x, m / n), z: lerp(a.z, c.z, m / n) });
  }
  pts.push(q.track[q.track.length - 1]);
  t.addRibbon(pts, 5, 0, 0x6b5640);
  t.addRibbon(pts, 0.6, 0.01, 0x4a3a2a, 1.0);
  t.addRibbon(pts, 0.6, 0.01, 0x4a3a2a, -1.0);
  const ruts = new THREE.Mesh(t.build(), vertexColorMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  const drawn = ctx.drawnAt || ctx.at;
  const p = ruts.geometry.attributes.position;
  for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + drawn(p.getX(k), p.getZ(k)) + 0.06);
  p.needsUpdate = true;
  ruts.geometry.computeBoundingSphere();
  ruts.receiveShadow = true;
  ruts.name = 'quarry-track';
  // The track's grit (groundtex.js, the tarmac's grain on the dirt's colours).
  groundDetail(ruts, 'tarmac');
  return [mesh, ruts];
}

/**
 * The quarry's ways in and up, as roads the police can plan along. "The
 * routing system by the quarry is messed up in the quarry. So make sure it has
 * a routing system in there." With no road in it, a car down in the quarry was
 * nowhere to the planner: the nearest junction was up on the lanes, and the
 * police tried to get to the car from there, into the rock. Now: the dirt
 * track from its junction to the ramp's top and down onto the floor, and on
 * across the floor to its middle. (Up the haul road too, with a junction on
 * each ledge, until the haul road was taken out: a car on a ledge is no
 * longer somewhere a unit can drive to, which is what Heat._checkLedges is
 * for.) Dirt tracks to a dead end; laid on the graph after
 * everything else (RoadGraph.reindex), so they are not drawn as tarmac or
 * levelled into the ground. Their nodes are kept out of RoadGraph.randomNode,
 * so traffic and patrols are not sent down them at random.
 */
export function addQuarryRoads(graph, q) {
  if (!q || !q.track || q.trackNode === undefined) return;
  const node = (p) => { const n = graph.addNode(p.x, p.z, 'lane'); n.quarry = true; if (p.y !== undefined) n.y = p.y; return n; };
  const road = (a, b, pts, name) => {
    const e = graph.addEdge(a, b, 'track', pts, { width: HAUL_WIDE, speed: 12 });
    e.quarry = true;
    e.name = name;
    return e;
  };
  const top = graph.nodes[q.trackNode];
  const rampTop = node(q.track[1]);
  const floor = node({ ...q.track[0], y: q.floor });
  road(top, rampTop, null, 'the quarry track');
  road(rampTop, floor, null, 'the quarry track');
  road(floor, node({ x: q.x, z: q.z, y: q.floor }), null, 'the quarry floor');
  graph.reindex();
}

/**
 * The top of the quarry's rock at (x, z) -- a ledge, the haul road, a jump --
 * or null outside the quarry or where there is none. For what lands by asking
 * how high the ground is (the flyable helicopter): the height grid under the
 * rock is the floor.
 */
export function quarryTopAt(world, q, x, z) {
  if (!q || Math.hypot(x - q.x, z - q.z) > q.r + FACE_OUT + 1) return null;
  const hit = raycast(world, { x, y: q.floor + 120, z }, { x: 0, y: -1, z: 0 }, 160, QUARRY_ROCK);
  return hit ? hit.point.y : null;
}
const QUARRY_ROCK = groups(0xFFFF, GROUP.BUILDING | GROUP.RAMP);

/** The quarry floor's colour, or null outside it. */
export function quarryColour(q, x, z, y, c) {
  if (!q) return false;
  const d = Math.hypot(x - q.x, z - q.z);
  if (d > q.r + FACE_OUT + 2) return false;
  if (d <= q.r) {
    c.setHSL(0.09, 0.12, 0.52);
    const n = Math.sin(x * 0.7 + z * 0.3) * Math.cos(z * 0.5 - x * 0.2);
    c.offsetHSL(0, 0, n * 0.03);
    return true;
  }
  // (Rock-coloured ground round the rim, under the face, showed as a pink
  // strip along the top beyond it. The face covers its own ground.)
  return false;
}

// =====================================================================
//  Shortcuts across the fields
// =====================================================================

/**
 * Tracks across the fields between two roads that are a long way apart by
 * road: a gate at each end to smash, the hedges open along it, and a muddy
 * pair of ruts to show the way. Not roads -- no police unit plans along one --
 * so taking one is a choice the police have to make after you.
 */
export function planShortcuts(ctx, fields, q) {
  const { graph } = ctx;
  const rng = ctx.xrng;
  const ok = graph.edges.filter((e) => !e.cut && !e.turningHead && !e.village && !e.farm && e.length > 90);
  const out = [];
  for (let t = 0; t < 8000 && out.length < SHORTCUTS; t++) {
    const e1 = ok[randInt(rng, 0, ok.length - 1)], e2 = ok[randInt(rng, 0, ok.length - 1)];
    if (e1 === e2) continue;
    const s1 = rand(rng, 30, e1.length - 30), s2 = rand(rng, 30, e2.length - 30);
    const a = pointOn(e1, s1), b = pointOn(e2, s2);
    if (!a || !b) continue;
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 100 || L > 380) continue;
    const ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
    // Leaving each road squarely, through a gate in the hedge.
    if (Math.abs(ux * a.tx + uz * a.tz) > 0.7 || Math.abs(ux * b.tx + uz * b.tz) > 0.7) continue;
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    if (out.some((o) => Math.hypot(o.mx - mx, o.mz - mz) < 170)) continue;
    let bad = false;
    let prev = ctx.at(a.x, a.z);
    for (let s = 4; s < L && !bad; s += 4) {
      const x = a.x + ux * s, z = a.z + uz * s;
      const y = ctx.at(x, z);
      if (Math.abs(y - prev) > 4 * 0.4) bad = true;
      prev = y;
      if (s < 10 || s > L - 10) continue;
      const n = roadNear(graph, x, z, 12);
      if (n && n.dist < n.edge.width * 0.5 + 5) bad = true;
      const f = fields.nearest(x, z).s;
      if (f && f.wood) bad = true;
      if (inVillage(ctx, x, z, 30) || ctx.farms.some((fm) => Math.hypot(fm.x - x, fm.z - z) < 55)) bad = true;
      if (ctx.clearAt(x, z, CLEAR.RAIL | CLEAR.QUARRY)) bad = true;
      if (q && Math.hypot(q.x - x, q.z - z) < q.r + 30) bad = true;
    }
    if (bad) continue;
    // Worth it only where the road round is a long way round.
    let route = Infinity;
    for (const [na, da] of [[e1.a, s1], [e1.b, e1.length - s1]]) {
      for (const [nb, db] of [[e2.a, s2], [e2.b, e2.length - s2]]) {
        const r = roadDistance(graph, graph.nodes[na], graph.nodes[nb], L * 6);
        route = Math.min(route, da + r + db);
      }
    }
    if (route < L * SHORTCUT_GAIN) continue;
    out.push({ a, b, e1, e2, L, ux, uz, mx, mz, route });
  }
  for (const o of out) markLine(ctx, [o.a, o.b], 3.5, CLEAR.SHORTCUT);
  return out;
}

/** A five-bar gate in local space: 4.2 m long along x, 1.2 m tall, centred. Or a quarter of one, `part` 0-1, for when it breaks. */
function gateGeometry(part = -1) {
  const b = new MeshBuilder();
  const wood = 0x9a8466;
  const len = part < 0 ? 4.2 : GATE_PART;
  for (let k = 0; k < 5; k++) b.addBox(len, 0.1, 0.07, 0, -0.5 + k * 0.25, 0, wood);
  if (part < 0) {
    for (const x of [-2.05, 0, 2.05]) b.addBox(0.12, 1.2, 0.09, x, 0, 0, wood);
    // The brace.
    const g = new THREE.BoxGeometry(2.3, 0.09, 0.07);
    b.addGeometry(g, new THREE.Matrix4().makeRotationZ(Math.atan2(1.0, 2.0)).setPosition(-1.0, 0, 0), wood);
    g.dispose();
  } else {
    // Each piece keeps an upright, splintered off at one end or the other.
    b.addBox(0.12, 1.2, 0.09, (part ? 1 : -1) * (GATE_PART * 0.5 - 0.06), 0, 0, wood);
  }
  return b.build();
}

/**
 * The shortcuts, on the finished ground: the ruts. Their gates go in with the
 * rest (buildGates), returned as `gateSpots`.
 */
export function buildShortcuts(ctx, list) {
  const b = new MeshBuilder();
  const spots = [];
  const drawn = ctx.drawnAt || ctx.at;
  for (const o of list) {
    const ends = [[o.a, o.e1, 1], [o.b, o.e2, -1]];
    // The track, from hedge to hedge.
    const off0 = o.e1.width * 0.5 + 0.5, off1 = o.L - (o.e2.width * 0.5 + 0.5);
    const pts = [];
    for (let s = off0; s <= off1; s += 3) pts.push({ x: o.a.x + o.ux * s, z: o.a.z + o.uz * s });
    pts.push({ x: o.a.x + o.ux * off1, z: o.a.z + o.uz * off1 });
    b.addRibbon(pts, 3.4, 0, 0x5b4632);
    b.addRibbon(pts, 0.55, 0.01, 0x3e2f21, 0.85);
    b.addRibbon(pts, 0.55, 0.01, 0x3e2f21, -0.85);
    for (const [p, e, dir] of ends) {
      const off = e.width * 0.5 + 1.8;
      spots.push({ x: p.x + o.ux * dir * off, z: p.z + o.uz * dir * off, rot: Math.atan2(o.ux, o.uz) });
    }
  }
  const ruts = new THREE.Mesh(b.build(), vertexColorMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  // On the ground as drawn, not the ground the wheels feel: the drawn mesh is
  // coarser, and ruts lifted by the fine grid float over its hollows.
  const p = ruts.geometry.attributes.position;
  for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + drawn(p.getX(k), p.getZ(k)) + 0.06);
  p.needsUpdate = true;
  ruts.geometry.computeBoundingSphere();
  ruts.receiveShadow = true;
  ruts.name = 'shortcuts';
  return { meshes: [ruts], gateSpots: spots };
}

/**
 * Field gates, in the gaps in the roadside hedges and at the ends of the
 * shortcuts: two posts, a short run of fence from each post into the hedge,
 * and the gate between them. Each spot is { x, z, rot }, `rot` the heading
 * through the gateway.
 *
 * The posts go over when hit, and take their bit of fence with them (see
 * below). The gate is a loose body like a bale (GROUP.DEBRIS, asleep until
 * hit), and hit hard enough it breaks: "I want the gates to smash into four
 * different sections when you hit them." The gate goes, and four pieces, each
 * a quarter of it, carry on with its speed and a kick of their own. Pieces
 * are pooled, GATE_PIECES at most; past that the oldest go.
 */
export function buildGates(ctx, spots) {
  const W = ctx.sim.world;
  const wood = 0x6e5a42, rail = 0x8a7558;
  // The posts go over too: "the two edge posts, they're solid. Make sure that
  // you knock them over. And then when you knock them over ... the two bits
  // connecting the hedge to the fence posts, you can just make them vanish."
  // Each post a loose body, heavier than the gate (GROUP.DEBRIS, so still
  // nothing the AI steers round), and the bit of fence from it into the hedge
  // -- two rails and a short post -- one piece that goes when its post does.
  const postGeo = new MeshBuilder().addBox(0.22, 1.6, 0.22, 0, 0, 0, wood).build();
  // The fence piece in the post's frame: +x away from the gate, from the post
  // on into the hedge; y from the ground.
  const fenceGeo = new MeshBuilder()
    .addBox(1.2, 0.09, 0.06, 0.6, 0.45, 0, rail)
    .addBox(1.2, 0.09, 0.06, 0.6, 0.95, 0, rail)
    .addBox(0.14, 1.2, 0.14, 1.15, 0.6, 0, wood)
    .build();
  const n = spots.length * 2;
  const postMesh = new THREE.InstancedMesh(postGeo, vertexColorMaterial(), Math.max(1, n));
  const fenceMesh = new THREE.InstancedMesh(fenceGeo, vertexColorMaterial(), Math.max(1, n));
  for (const im of [postMesh, fenceMesh]) { im.count = n; im.castShadow = true; im.frustumCulled = false; }
  postMesh.name = 'gateposts';
  fenceMesh.name = 'gate-fences';
  const posts = [];
  const fm = new THREE.Matrix4(), fq = new THREE.Quaternion(), fp = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const { x, z, rot } of spots) {
    const ax = Math.cos(rot), az = -Math.sin(rot);      // along the hedge
    for (const side of [-1, 1]) {
      const px = x + ax * side * 2.35, pz = z + az * side * 2.35;
      const g = ctx.at(px, pz);
      const body = W.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(px, g + 0.82, pz)
          .setRotation({ x: 0, y: Math.sin(rot / 2), z: 0, w: Math.cos(rot / 2) })
          .setLinearDamping(0.3)
          .setAngularDamping(0.5),
      );
      W.createCollider(
        RAPIER.ColliderDesc.cuboid(0.11, 0.8, 0.11)
          .setMass(POST_MASS)
          .setFriction(0.7)
          .setRestitution(0.1)
          .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.TERRAIN | GROUP.HILL | GROUP.VEHICLE | GROUP.DEBRIS)),
        body,
      );
      body.sleep();
      const k = posts.length;
      fq.setFromAxisAngle(up, rot + (side < 0 ? Math.PI : 0));
      fm.compose(fp.set(px, g, pz), fq, new THREE.Vector3(1, 1, 1));
      fenceMesh.setMatrixAt(k, fm);
      posts.push({ body, home: { x: px, y: g + 0.82, z: pz }, drawn: false, down: false });
    }
  }

  const mat = vertexColorMaterial();
  const mesh = new THREE.InstancedMesh(gateGeometry(), mat, Math.max(1, spots.length));
  mesh.count = spots.length;
  mesh.castShadow = true;
  mesh.name = 'gates';
  mesh.frustumCulled = false;
  // Two shapes of piece, alternating: the upright at its left end, or its right.
  const pieceMesh = [0, 1].map((k) => {
    const pm = new THREE.InstancedMesh(gateGeometry(k), mat, GATE_PIECES / 2);
    pm.count = 0;
    pm.castShadow = true;
    pm.frustumCulled = false;
    pm.name = 'gate-pieces';
    return pm;
  });
  const gates = spots.map(({ x, z, rot }) => {
    const body = W.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        // Clear of the ground along its whole length: on a slope the low end
        // of a gate stood in the hill, was pushed out, and broke on its own.
        .setTranslation(x, Math.max(ctx.at(x, z), ctx.at(x + Math.cos(rot) * 2.1, z - Math.sin(rot) * 2.1), ctx.at(x - Math.cos(rot) * 2.1, z + Math.sin(rot) * 2.1)) + 0.65, z)
        .setRotation({ x: 0, y: Math.sin(rot / 2), z: 0, w: Math.cos(rot / 2) })
        .setLinearDamping(0.3)
        .setAngularDamping(0.6)
        .setCcdEnabled(true),
    );
    W.createCollider(
      RAPIER.ColliderDesc.cuboid(2.1, 0.6, 0.06)
        .setMass(45)
        .setFriction(0.7)
        .setRestitution(0.15)
        .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.TERRAIN | GROUP.HILL | GROUP.VEHICLE | GROUP.DEBRIS)),
      body,
    );
    body.sleep();
    return { body, drawn: false, hit: false };
  });
  const pieces = [];        // { body, which, slot, drawn }
  const slots = [0, 0];
  const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), pv = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const draw = (target, i, body) => {
    const t = body.translation(), r = body.rotation();
    const h = ctx.at(t.x, t.z);
    // The bodies rest on the heightfield, sunk HILL_SINK under the drawn
    // ground; a gate still standing has not been near it.
    pv.set(t.x, t.y + (h < 0 ? HILL_SINK : h - Math.max(0, h - HILL_SINK)) * (body.isSleeping() && t.y > h ? 0 : 1), t.z);
    qq.set(r.x, r.y, r.z, r.w);
    m.compose(pv, qq, one);
    target.setMatrixAt(i, m);
  };
  const smash = (g, i) => {
    const t = g.body.translation(), r = g.body.rotation(), lv = g.body.linvel();
    qq.set(r.x, r.y, r.z, r.w);
    W.removeRigidBody(g.body);
    g.body = null;
    mesh.setMatrixAt(i, zero);
    for (let k = 0; k < 4; k++) {
      pv.set((k - 1.5) * GATE_PART, 0, 0).applyQuaternion(qq);
      const body = W.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(t.x + pv.x, t.y + pv.y, t.z + pv.z)
          .setRotation(r)
          .setLinvel(lv.x + rand(Math.random, -2, 2), lv.y + rand(Math.random, 1, 3), lv.z + rand(Math.random, -2, 2))
          .setAngvel({ x: rand(Math.random, -5, 5), y: rand(Math.random, -5, 5), z: rand(Math.random, -5, 5) })
          .setLinearDamping(0.3)
          .setAngularDamping(0.4),
      );
      W.createCollider(
        RAPIER.ColliderDesc.cuboid(GATE_PART * 0.5, 0.6, 0.05)
          .setMass(11)
          .setFriction(0.7)
          .setRestitution(0.2)
          .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.TERRAIN | GROUP.HILL | GROUP.VEHICLE | GROUP.DEBRIS)),
        body,
      );
      const which = k % 2;
      let slot;
      if (slots[which] < GATE_PIECES / 2) {
        slot = slots[which]++;
        pieceMesh[which].count = slots[which];
      } else {
        // The pool is full: the oldest piece of this shape goes.
        const old = pieces.findIndex((pc) => pc.which === which);
        slot = pieces[old].slot;
        W.removeRigidBody(pieces[old].body);
        pieces.splice(old, 1);
      }
      pieces.push({ body, which, slot, drawn: false });
    }
  };
  const update = () => {
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      if (!g.body) continue;
      // Only what moves needs drawing again.
      if (g.drawn && g.body.isSleeping()) continue;
      const lv = g.body.linvel();
      // Broken by a car, and nothing else: hit hard enough, by something that
      // drives, it goes to pieces.
      if (!g.hit) W.contactPairsWith(g.body.collider(0), (o) => { if (o.__vehicle) g.hit = true; });
      // (Or flying faster than any gate only settling would: a car past in the
      // frame between contact and this look.)
      const v = Math.hypot(lv.x, lv.y, lv.z);
      if ((g.hit && v > GATE_BREAK) || v > 6) { smash(g, i); continue; }
      draw(mesh, i, g.body);
      g.drawn = true;
    }
    for (const pc of pieces) {
      if (pc.drawn && pc.body.isSleeping()) continue;
      draw(pieceMesh[pc.which], pc.slot, pc.body);
      pc.drawn = true;
    }
    // The posts, and the fence that goes with each once it has been moved.
    for (let k = 0; k < posts.length; k++) {
      const pt = posts[k];
      if (pt.drawn && pt.body.isSleeping()) continue;
      draw(postMesh, k, pt.body);
      pt.drawn = true;
      if (!pt.down) {
        const t = pt.body.translation();
        if (Math.hypot(t.x - pt.home.x, t.y - pt.home.y, t.z - pt.home.z) > 0.25) {
          pt.down = true;
          fenceMesh.setMatrixAt(k, zero);
          fenceMesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    postMesh.instanceMatrix.needsUpdate = true;
    for (const pm of pieceMesh) pm.instanceMatrix.needsUpdate = true;
  };
  update();
  return { meshes: [postMesh, fenceMesh, mesh, ...pieceMesh], update, count: spots.length, gates, pieces, posts };
}

// =====================================================================
//  The railway
// =====================================================================

/**
 * The line: right across the map from one edge to the other, a long gentle
 * curve, through the low ground as far as it can, over a few roads at level
 * crossings -- never at a junction, never too slantwise, never running along
 * beside a road -- and well clear of the villages, farms and the quarry.
 */
export function planRailway(ctx, base, q) {
  const rng = ctx.xrng;
  let best = null, found = 0;
  // The best of the first RAIL_CHOICES lines that pass, out of up to 1500:
  // judging every candidate took three seconds of the map's build.
  for (let t = 0; t < 1500 && found < RAIL_CHOICES; t++) {
    const a = rng() * Math.PI, ux = Math.cos(a), uz = Math.sin(a), nx = -uz, nz = ux;
    const off = rand(rng, -520, 520);
    const ctrl = [];
    for (let k = 0; k <= 6; k++) {
      const s = -1800 + (3600 * k) / 6;
      const w = k === 0 || k === 6 ? 0 : rand(rng, -110, 110);
      ctrl.push({ x: ux * s + nx * (off + w), z: uz * s + nz * (off + w) });
    }
    const all = spline(ctrl, 6);
    const inside = (p) => Math.abs(p.x) < RAIL_END && Math.abs(p.z) < RAIL_END;
    const i0 = all.findIndex(inside);
    if (i0 < 0) continue;
    let i1 = i0;
    while (i1 + 1 < all.length && inside(all[i1 + 1])) i1++;
    if (all.slice(i1 + 1).some(inside)) continue;
    const pts = all.slice(Math.max(0, i0 - 1), Math.min(all.length, i1 + 2));
    const r = judgeRail(ctx, base, q, pts);
    if (r) found++;
    if (r && (!best || r.score < best.score)) best = { ...r, points: pts };
  }
  if (!best) return null;
  markLine(ctx, best.points, RAIL_BED * 0.5 + 5, CLEAR.RAIL);
  return best;
}

function judgeRail(ctx, base, q, pts) {
  const { graph } = ctx;
  const sAt = [0];
  for (let i = 1; i < pts.length; i++) sAt.push(sAt[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  let sum = 0, n = 0;
  const near = new Map();       // edge id -> rail point indices near it
  const close = [];
  // The cheap refusals for the whole line before the dear road lookups.
  for (const p of pts) {
    if (Math.abs(p.x) > WORLD_HALF || Math.abs(p.z) > WORLD_HALF) continue;
    if (ctx.villages.some((v) => Math.hypot(v.x - p.x, v.z - p.z) < v.r + 45)) return null;
    if (ctx.farms.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < 75)) return null;
    if (q && Math.hypot(q.x - p.x, q.z - p.z) < q.r + 60) return null;
  }
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (Math.abs(p.x) > WORLD_HALF || Math.abs(p.z) > WORLD_HALF) continue;
    sum += base(p.x, p.z); n++;
    const r = roadNear(graph, p.x, p.z, 22);
    if (!r) continue;
    if (!near.has(r.edge.id)) near.set(r.edge.id, []);
    near.get(r.edge.id).push(i);
    if (r.dist < r.edge.width * 0.5 + 10) close.push({ i, edge: r.edge.id });
  }
  const cross = [];
  for (const [id, idxs] of near) {
    const e = graph.edges[id];
    const i0 = Math.max(0, Math.min(...idxs) - 2), i1 = Math.min(pts.length - 2, Math.max(...idxs) + 2);
    for (let i = i0; i <= i1; i++) {
      const p = pts[i], pq = pts[i + 1];
      for (const sg of e.segs) {
        if (!segX(p, pq, sg.a, sg.b)) continue;
        // Where, along both.
        const rx = pq.x - p.x, rz = pq.z - p.z, sx = sg.b.x - sg.a.x, sz = sg.b.z - sg.a.z;
        const den = rx * sz - rz * sx;
        const tt = ((sg.a.x - p.x) * sz - (sg.a.z - p.z) * sx) / den;
        const uu = ((sg.a.x - p.x) * rz - (sg.a.z - p.z) * rx) / den;
        const x = p.x + rx * tt, z = p.z + rz * tt;
        if (e.village || e.farm || e.turningHead) return null;
        const rl = Math.hypot(rx, rz), sl = Math.hypot(sx, sz);
        const cos = (rx * sx + rz * sz) / (rl * sl);
        if (Math.abs(cos) > 0.77) return null;
        const na = graph.nodes[e.a], nb = graph.nodes[e.b];
        if (Math.hypot(na.x - x, na.z - z) < 40 || Math.hypot(nb.x - x, nb.z - z) < 40) return null;
        cross.push({
          s: sAt[i] + rl * tt, edge: e.id, along: sg.start + uu * sg.len, x, z,
          rdx: sx / sl, rdz: sz / sl, qx: rx / rl, qz: rz / rl, width: e.width, sin: Math.sqrt(1 - cos * cos),
        });
      }
    }
  }
  // Near a road only where it crosses it.
  for (const c of close) {
    if (!cross.some((x) => x.edge === c.edge && Math.abs(x.s - sAt[c.i]) < 30)) return null;
  }
  if (cross.length < 2 || cross.length > 8 || !n) return null;
  cross.sort((a, b) => a.s - b.s);
  for (let k = 1; k < cross.length; k++) if (cross[k].s - cross[k - 1].s < 60) return null;
  return { score: sum / n + Math.abs(cross.length - 5) * 6, cross, sAt };
}

/** What the height grid needs: the line, its bed and its crossings. */
export function railGround(rail) {
  return { points: rail.points, width: RAIL_BED, grade: RAIL_GRADE, cross: rail.cross };
}

/** The track, drawn: ballast, sleepers and rails, and at the crossings the rails let into the road. */
export function buildRailTrack(ctx, rail) {
  const b = new MeshBuilder();
  // The verges either side in a mesh of their own, with the grass's grain: "the bit of green either side ... hasn't been textured
  // at all. So it still looks really old and horrible." One flat colour, beside the grained fields.
  const vb = new MeshBuilder();
  const cross = rail.cross;
  // Every 3 m along the line, with its distance from the start.
  const L = rail.sAt[rail.sAt.length - 1];
  const at = (s) => railPoint(rail, s);
  const zone = (s) => cross.find((c) => Math.abs(s - c.s) < (c.width * 0.5) / c.sin + 1.5);
  const verge = new THREE.Color().setHSL(0.25, 0.38, 0.27);
  let run = [], bored = false;
  // No grass inside a tunnel: the slot is narrower than the verges, and they were laid on the mountain either side of it -- a green
  // streak up the face over the mouth. "If you look up, there's like a weird like glitchy thing." `window.__oldBoreVerge`.
  const inBore = (p) => !window.__oldBoreVerge && !!(ctx.inRailBore && ctx.inRailBore(p.x, p.z));
  const flush = () => {
    if (run.length > 1) {
      // The bed, ballast in the middle and verge either side, over the ground
      // drawn under the line, which is let down below it (see nearRoad in
      // countrygen.js) like a road's. In two-metre strips, each lifted onto
      // the ground where it lies: one sheet sixteen metres wide is flat
      // between its edges, and on a slope it cut into the ground on one side
      // and stood over it on the other -- "lots of different levels and I
      // keep on going through the floor".
      for (let o = -BED_HALF + 1; o < BED_HALF; o += 2) {
        if (bored && Math.abs(o) >= 2.5) continue;
        (Math.abs(o) < 2.5 ? b : vb).addRibbon(run, 2.02, 0, Math.abs(o) < 2.5 ? 0x6f685e : verge, o);
      }
      // Rails and sleepers barely proud of it, where the wheels are: the
      // ballast stood 0.3 m up on walls, a step the cars drove through.
      for (const side of [-1, 1]) {
        b.addRibbon(run, 0.09, RAIL_TOP, 0xa4a6a8, side * GAUGE * 0.5);
        b.addWall(run, 0.02, RAIL_TOP, 0x5c5450, side * GAUGE * 0.5 + 0.045);
      }
    }
    run = [];
  };
  for (let s = 0; s <= L; s += 3) {
    const p = at(s);
    const c = zone(s);
    if (c) {
      flush();
      continue;
    }
    const nowIn = inBore(p);
    if (nowIn !== bored) {
      // The ballast on without a break, the verges stopping (or starting) at the mouth.
      if (run.length) { const last = run[run.length - 1]; if (!nowIn) run.push(p); flush(); run = nowIn ? [last] : []; }
      bored = nowIn;
    }
    run.push(p);
    // A concrete sleeper every metre and a half.
    for (let k = 0; k < 2; k++) {
      const q = at(s + k * 1.5);
      if (zone(s + k * 1.5)) continue;
      b.addBox(2.5, 0.08, 0.26, q.x, 0.04, q.z, 0x8d8a84, Math.atan2(q.dx, q.dz));
    }
  }
  flush();
  // The crossings: the rails flush with the road, in a rubber panel.
  for (const c of cross) {
    const half = (c.width * 0.5) / c.sin + 1.5;
    const pts = [];
    for (let s = c.s - half; s <= c.s + half + 0.01; s += 1) pts.push(at(s));
    b.addRibbon(pts, 3.0, 0.08, 0x2b2b2b);
    for (const side of [-1, 1]) b.addRibbon(pts, 0.09, 0.1, 0xa4a6a8, side * GAUGE * 0.5);
  }
  const group = new THREE.Group();
  group.name = 'railway';
  for (const [bld, grain] of [[vb, 'grass'], [b, null]]) {
    if (!bld.vertexCount) continue;
    const mesh = new THREE.Mesh(bld.build(), vertexColorMaterial({ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    const p = mesh.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + ctx.at(p.getX(k), p.getZ(k)) + 0.04);
    p.needsUpdate = true;
    mesh.geometry.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.name = 'railway';
    if (grain) groundDetail(mesh, grain);
    group.add(mesh);
  }
  return group;
}

/** A point `s` along the line with its heading -- carried on straight past either end. */
function railPoint(rail, s) {
  const P = rail.points, S = rail.sAt;
  let i;
  if (s <= 0) i = 0;
  else if (s >= S[S.length - 1]) i = P.length - 2;
  else {
    let lo = 0, hi = S.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (S[mid] <= s) lo = mid; else hi = mid; }
    i = lo;
  }
  const a = P[i], b = P[i + 1];
  const len = S[i + 1] - S[i] || 1;
  const t = (s - S[i]) / len;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: (b.x - a.x) / len, dz: (b.z - a.z) / len };
}

/** One carriage, in local space: centred, nose (if any) toward +z, 2.8 x 3.7 x CAR_LEN. */
function carriageGeometry(cab) {
  const b = new MeshBuilder();
  const white = 0xe9ecef, band = 0x1d2733, stripe = 0x1f5aa6, roof = 0xb9bfc5, under = 0x2a2c2f, yellow = 0xf2c200;
  const L = CAR_LEN, nose = cab ? 4.2 : 0;
  const bodyL = L - nose, zc = -nose * 0.5;
  b.addBox(2.8, 3.0, bodyL, 0, 0.35, zc, white);
  b.addBox(2.84, 0.72, bodyL - 1.2, 0, 0.85, zc, band);
  b.addBox(2.84, 0.3, bodyL, 0, -0.55, zc, stripe);
  b.addTaperedBox(2.8, 0.3, bodyL, 0, 2.0, zc, roof, 0.8, 1);
  // Doors: a darker panel each end of each side.
  for (const dz of [-bodyL * 0.5 + 2.2, bodyL * 0.5 - 2.2]) b.addBox(2.86, 2.1, 1.3, 0, 0.05, zc + dz, 0xc9ced3);
  // Underframe and bogies.
  b.addBox(2.4, 0.5, L - 3, 0, -1.4, 0, under);
  for (const bz of [-L * 0.5 + 4, L * 0.5 - 4]) b.addBox(2.5, 0.75, 3.2, 0, -1.5, bz, 0x1a1a1a);
  if (cab) {
    // The nose: raked back over the cab, yellow below, a wide dark screen.
    const nz = L * 0.5 - nose * 0.5;
    b.addTaperedBox(2.8, 3.0, nose, 0, 0.35, nz, white, 0.92, 0.3, 0, -1.3);
    b.addTaperedBox(2.82, 1.5, nose, 0, -0.45, nz, yellow, 1, 0.8, 0, -0.3);
    b.addTaperedBox(2.5, 1.0, nose * 0.6, 0, 1.15, nz - 0.6, 0x10161d, 0.9, 0.4, 0, -0.5);
    for (const x of [-0.9, 0.9]) b.addBox(0.4, 0.18, 0.1, x, -0.65, L * 0.5 - 0.02, 0xfff8e0);
  }
  return b.build();
}

/**
 * The train and the crossings, run every physics step.
 *
 * A train of CARS carriages, each a kinematic box (GROUP.BUILDING: the AI's
 * sweeps see it as a wall, so a police car brakes for it, and anything in its
 * way is shoved aside), runs the line one way, waits off the end of the map,
 * and comes back. Its timetable is a clock that starts from the wall clock, so
 * every machine in a game sees the same train without being told.
 *
 * At each crossing the lights flash LIGHTS_AT seconds before the train is
 * there and the barriers are down for the last DOWN_AT. The barriers are only
 * drawn -- a car can go straight through them -- but everything the AI drives
 * stops for the lights like a red signal (stopDistanceAt).
 */
/** The bridge gates (Railway.addGates): open this long, s, before the train is there; this long to swing, s. */
const GATE_AHEAD = 6;
const GATE_SWING = 2.2;
/** Pushed out of a tunnel only the train fits in (Railway._pushOut): the nose's point past its front, m; what it costs, and never more than, of
 * the car's condition (1 is a wreck); how far past the far end the train is done with whoever it pushed, m. */
const NOSE_OUT = 0.85, TUBE_HIT = 0.3, TUBE_WORST = 0.85, TUBE_CLEAR = 20;
/** Over the last so many m of it, its nose is turned out this far, rad: 1.4 m wide of 1.85 at 13 degrees, so still clear of the wall. */
const TUBE_TURN = 14, TUBE_YAW = 0.22;

export class Railway {
  constructor(ctx, rail, scene) {
    this.rail = rail;
    this.world = ctx.sim.world;
    this.len = rail.sAt[rail.sAt.length - 1];
    this.trainLen = CARS * (CAR_LEN + CAR_GAP);
    // A station (Wexbury's: world/station.js): each way, the train brakes to stand at its platform for `wait` seconds and
    // pulls away again. Still a pure function of the clock, so the crossings and every player's train agree.
    // More than one (Saltmouth's two, either side of the mountain): far enough apart to get up to speed between them.
    this.stops = (rail.stops || []).slice().sort((a, b) => a.s - b.s);
    this.runTime = (this.len + this.trainLen + 120) / TRAIN_SPEED + this.stops.reduce((t, q) => t + q.wait + TRAIN_SPEED / TRAIN_BRAKE, 0);
    this.period = 2 * (this.runTime + TRAIN_WAIT);
    this.clock = (Date.now() / 1000) % this.period;
    this.at = ctx.at;
    this.scene = scene;
    this.bits = [];          // pieces of broken barrier arms: { body, mesh, until }
    this.cars = [];
    const mat = vertexColorMaterial();
    const cabGeo = carriageGeometry(true), midGeo = carriageGeometry(false);
    for (let i = 0; i < CARS; i++) {
      const cab = i === 0 || i === CARS - 1;
      const mesh = new THREE.Mesh(cab ? cabGeo : midGeo, mat);
      mesh.castShadow = true;
      mesh.name = 'train';
      mesh.visible = false;
      scene.add(mesh);
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -60, 0));
      // A cab's box stops short of its nose, which is a wedge: a car on the
      // line is thrown off to one side. Square-fronted, the train picked a
      // car up off a crossing and carried it along the line at 120 km/h.
      const nose = cab ? 3 : 0;
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(1.4, 1.85, (CAR_LEN - nose) * 0.5).setTranslation(0, 0, -nose * 0.5)
          .setFriction(0.1).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)),
        body,
      );
      if (cab) {
        const z0 = CAR_LEN * 0.5 - nose, z1 = CAR_LEN * 0.5 + 0.6;
        const pts = new Float32Array([
          -1.4, -1.85, z0, 1.4, -1.85, z0, -1.4, 1.85, z0, 1.4, 1.85, z0,
          0, -1.85, z1, 0, 1.0, z1,
        ]);
        this.world.createCollider(
          RAPIER.ColliderDesc.convexHull(pts).setFriction(0.05).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)),
          body,
        );
      }
      // The last car runs backwards, so its cab faces the other way.
      this.cars.push({ mesh, body, flip: i === CARS - 1, away: true });
    }
    this.crossings = rail.cross.map((c) => this._buildCrossing(c, scene));
    this.meshes = [];
  }

  /**
   * Gates across the line at each end of a railway bridge (Wexbury's, over the river): "if you touch the edge, you just get hit
   * by an invisible wall ... I don't want any vehicle to be able to go over it, including mine." Not an invisible wall: a pair of
   * steel palisade gates, hinged on the parapets' ends and meeting in the middle, solid while shut. They swing open, away from the
   * bridge, for the train only (GATE_AHEAD s before it is there, until it is gone), and are not solid while open.
   */
  addGates(spans) {
    const GREEN = 0x2c4a3b, RED = 0xb8231c, WHITE = 0xeeeeea;
    this.gates = this.gates || [];
    for (const sp of spans) {
      const H = sp.high || 1.9;
      const lx = sp.dz, lz = -sp.dx;
      for (const e of [-1, 1]) {
        const a = e < 0 ? -sp.La + 0.6 : sp.Lb - 0.6;
        const cx = sp.x + sp.dx * a, cz = sp.z + sp.dz * a;
        const y = this.at(cx, cz);
        // Where on the line (the train's own measure) the gate stands.
        let s = 0, bd = Infinity;
        for (let k = 0; k < this.rail.points.length; k++) {
          const q = this.rail.points[k], d = (q.x - cx) ** 2 + (q.z - cz) ** 2;
          if (d < bd) { bd = d; s = this.rail.sAt[k]; }
        }
        const leaves = [];
        for (const side of [1, -1]) {
          const len = sp.hw - 0.05;
          const hx = cx + lx * sp.hw * side, hz = cz + lz * sp.hw * side;
          // Closed: pointing in to the middle. Open: pointing out, away from the bridge.
          const closed = Math.atan2(-lz * side, -lx * side), open = Math.atan2(sp.dz * e, sp.dx * e);
          let swing = open - closed;
          while (swing > Math.PI) swing -= TAU;
          while (swing < -Math.PI) swing += TAU;
          // The leaf, drawn along local +X from its hinge.
          const b = new MeshBuilder();
          b.addBox(0.14, H + 0.2, 0.14, 0.07, H * 0.5, 0, GREEN);
          for (const yy of [0.25, 0.95, H - 0.15]) b.addBox(len, 0.1, 0.08, len * 0.5, yy, 0, GREEN);
          for (let x = 0.3; x < len - 0.1; x += 0.22) {
            b.addBox(0.06, H, 0.05, x, H * 0.5, 0, GREEN);
            b.addTaperedBox(0.07, 0.16, 0.06, x, H + 0.08, 0, GREEN, 0.1, 0.4);
          }
          // A red and white board across the middle: the bridge is shut to anything but the train.
          for (let x = 0.4, k = 0; x < len - 0.3; x += 0.5, k++) b.addBox(0.5, 0.32, 0.1, x + 0.25, 1.3, 0, k % 2 ? WHITE : RED);
          const mesh = new THREE.Mesh(b.build(), vertexColorMaterial());
          mesh.castShadow = true;
          mesh.name = 'railgate';
          mesh.position.set(hx, y, hz);
          mesh.rotation.y = -closed;
          this.scene.add(mesh);
          const mx = hx + Math.cos(closed) * len * 0.5, mz = hz + Math.sin(closed) * len * 0.5;
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -closed);
          const col = this.world.createCollider(
            RAPIER.ColliderDesc.cuboid(len * 0.5, Math.max(1.4, H * 0.5 + 0.4), 0.12).setTranslation(mx, y + Math.max(1.0, H * 0.5), mz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
              .setFriction(0.3).setCollisionGroups(groups(GROUP.BUILDING, 0xFFFF)),
          );
          leaves.push({ mesh, col, closed, swing });
        }
        this.gates.push({ s, leaves, f: 0 });
      }
    }
  }

  _stepGates(dt) {
    if (!this.gates) return;
    for (const g of this.gates) {
      let want = 0;
      for (let t = 0; t <= GATE_AHEAD && !want; t += 0.5) if (this._occupies(this.clock + t, g.s, 30)) want = 1;
      const f = want ? Math.min(1, g.f + dt / GATE_SWING) : Math.max(0, g.f - dt / GATE_SWING);
      if (f === g.f) continue;
      const was = g.f > 0.02;
      g.f = f;
      const e = f * f * (3 - 2 * f);
      for (const l of g.leaves) l.mesh.rotation.y = -(l.closed + l.swing * e);
      if (was !== f > 0.02) for (const l of g.leaves) l.col.setEnabled(!(f > 0.02));
    }
  }

  /**
   * At night the carriages are lit inside: a band of warm light along the
   * windows of each, lit whatever the light round it ("the train has lit
   * carriages"), and the front cab's lamps.
   */
  setNight(on) {
    if (!on || this._lit) return;
    this._lit = true;
    const warm = new THREE.MeshBasicMaterial({ color: 0xffe2a8, fog: true });
    const lamp = new THREE.MeshBasicMaterial({ color: 0xfff6dc, fog: true });
    this.cars.forEach((car, i) => {
      const cab = i === 0 || i === CARS - 1, nose = cab ? 4.2 : 0;
      const bodyL = CAR_LEN - nose;
      const band = new THREE.Mesh(new THREE.BoxGeometry(2.86, 0.6, bodyL - 1.6), warm);
      band.position.set(0, 0.85, -nose * 0.5);
      car.mesh.add(band);
      if (cab) {
        for (const x of [-0.9, 0.9]) {
          const l = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.1), lamp);
          l.position.set(x, -0.65, CAR_LEN * 0.5 + 0.02);
          car.mesh.add(l);
        }
      }
    });
  }

  /** Where the line is `s` along it: { x, y, z }. For the police following it (Officer._railFollow). */
  pointAt(s) {
    return this._pose(clamp(s, 0, this.len));
  }

  /**
   * The nearest point of the line to (x, z): { s, d }. Searched near `hint`
   * (an earlier answer) when given, which is all a car following it needs.
   */
  nearestOnLine(x, z, hint = null) {
    if (!this._line) {
      this._line = [];
      for (let s = 0; s <= this.len; s += 4) { const p = railPoint(this.rail, s); this._line.push({ s, x: p.x, z: p.z }); }
    }
    const L = this._line;
    let lo = 0, hi = L.length - 1;
    if (hint !== null) { const k = Math.round(hint / 4); lo = Math.max(0, k - 12); hi = Math.min(L.length - 1, k + 12); }
    let best = lo, bd = Infinity;
    for (let i = lo; i <= hi; i++) {
      const d = (L[i].x - x) ** 2 + (L[i].z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    // Between the sample and its better neighbour.
    const a = L[best], nb = L[best + 1] && (!L[best - 1] || (L[best + 1].x - x) ** 2 + (L[best + 1].z - z) ** 2 < (L[best - 1].x - x) ** 2 + (L[best - 1].z - z) ** 2) ? L[best + 1] : L[best - 1] || a;
    const ex = nb.x - a.x, ez = nb.z - a.z, el = ex * ex + ez * ez || 1;
    const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / el, 0, 1);
    const px = a.x + ex * t, pz = a.z + ez * t;
    return { s: a.s + (nb.s - a.s) * t, d: Math.hypot(x - px, z - pz) };
  }

  /** The front of the train at time t: { s, dir }, or null while it waits off the map. */
  frontAt(t) {
    // Taken off for the daily challenge (game/daily.js): no train, the crossings open.
    if (this.off) return null;
    // A run of its own (game/derail.js): from s0 at t0, `dir`, at full speed, until `until` (when it comes off the rails).
    const R = this.forced;
    if (R) return t >= R.t0 && t < R.until ? { s: R.s0 + R.dir * TRAIN_SPEED * (t - R.t0), dir: R.dir } : null;
    const P = this.period, p = ((t % P) + P) % P, half = this.runTime + TRAIN_WAIT;
    const dir = p < half ? 1 : -1;
    const q = p < half ? p : p - half;
    if (q > this.runTime) return null;
    let d = q * TRAIN_SPEED - 60;
    // Each stop it has come to by then puts it that much behind.
    let lost = 0;
    for (let n = 0; n < this.stops.length; n++) {
      const stop = this.stops[dir > 0 ? n : this.stops.length - 1 - n];
      // Where the front stands with the train's middle at the platforms', in this run's distance.
      const dS = dir > 0 ? stop.s + this.trainLen * 0.5 : this.len - stop.s + this.trainLen * 0.5;
      const V = TRAIN_SPEED, A = TRAIN_BRAKE, tb = V / A, Bk = (V * V) / (2 * A);
      const t1 = (dS + 60 - Bk) / V + lost;
      if (q < t1) break;
      let r = q - t1;
      if (r < tb) d = dS - Bk + V * r - A * r * r * 0.5;
      else if ((r -= tb) < stop.wait) d = dS;
      else if ((r -= stop.wait) < tb) d = dS + A * r * r * 0.5;
      else d = dS + Bk + V * (r - tb);
      lost += stop.wait + tb;
    }
    return dir > 0 ? { s: d, dir } : { s: this.len - d, dir };
  }

  /** Is any of the train within `pad` of `s` at time t? */
  _occupies(t, s, pad) {
    const f = this.frontAt(t);
    if (!f) return false;
    const tail = f.s - f.dir * this.trainLen;
    const lo = Math.min(f.s, tail) - pad, hi = Math.max(f.s, tail) + pad;
    return s >= lo && s <= hi;
  }

  _pose(s) {
    const p = railPoint(this.rail, s);
    const y = (Math.abs(p.x) <= WORLD_HALF && Math.abs(p.z) <= WORLD_HALF ? this.at(p.x, p.z) : 0) + 0.04 + RAIL_TOP;
    return { x: p.x, z: p.z, y };
  }

  /** Carriage `i` with the front at `f`: its middle and its turn. Into _pos and _q. */
  _carPose(i, f, flip) {
    const sc = f.s - f.dir * (i * (CAR_LEN + CAR_GAP) + CAR_LEN * 0.5);
    const a = this._pose(sc + f.dir * 8), b = this._pose(sc - f.dir * 8);
    const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
    const yaw = Math.atan2(dx, dz) + (flip ? Math.PI : 0);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz)) * (flip ? -1 : 1);
    _e.set(-pitch, yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _pos.x = (a.x + b.x) * 0.5; _pos.y = (a.y + b.y) * 0.5 + 1.88; _pos.z = (a.z + b.z) * 0.5;
  }

  /** A tunnel only as wide as the train, from `s0` to `s1` along the line (world/seaside.js): nothing else fits in it beside the train. */
  addTube(s0, s1, half) {
    (this.tubes || (this.tubes = [])).push({ s0, s1, half });
  }

  /**
   * In the tunnel when the train comes: "you're gonna get like rammed by the train, and you're just gonna get pushed out the other end ...
   * make sure it like gets cleanly pushed out ... make sure you don't get stuck, and then the train like just, I don't know, stops or
   * completely bugs you into the wall." Left to the physics its nose is a wedge, made to throw a car off to one side (above), and here the
   * side is a wall. So whatever it meets in there is the train's until it is out: held square on the rails in front of the nose, nose to
   * tail if there are several, at the train's own pace, wherever it was across the tunnel and whichever way round. Out past the gates it
   * is let go, at that pace and off to the side of the line. One knock's damage, TUBE_HIT, not one every step. Somebody else's car in a
   * game with others is theirs to move: every machine has the same train.
   */
  _pushOut(dt, f) {
    const held = this._held || (this._held = new Map());
    const g = this.game;
    if (!g || !g.vehicles || (!f && !held.size)) return;
    if (!f) { for (const v of [...held.keys()]) this._drop(v); return; }
    const was = this._lastFront, pace = was && was.dir === f.dir ? clamp((f.s - was.s) * f.dir / dt, 0, TRAIN_SPEED) : 0;
    this._lastFront = { s: f.s, dir: f.dir };
    for (const T of this.tubes) {
      const far = f.dir > 0 ? T.s1 : T.s0;
      // The nose in it, or within a car's length of going in or of having brought somebody out.
      const past = (f.s - far) * f.dir;
      if (past > TUBE_CLEAR || (f.dir > 0 ? f.s < T.s0 - 12 : f.s > T.s1 + 12)) { if (past > TUBE_CLEAR) for (const [v, h] of held) if (h.T === T) this._letGo(v, h, f, pace); continue; }
      const line = [];
      for (const v of g.vehicles) {
        if (v.removed || v.remote || v.isAircraft || !v.body || v.isBoat) { this._drop(v); continue; }
        const p = v.position, was = held.get(v);
        // Picked up and put down somewhere else since (the respawn, a garage, a new game): not its any more.
        if (was && was.at && Math.hypot(p.x - was.at.x, p.z - was.at.z) > 8) { this._drop(v); continue; }
        if (was) { if (was.T === T) line.push(v); continue; }
        const q = this._nearTube(p, T);
        if (q.d > T.half + 0.6 || (q.s < T.s0 - 1 || q.s > T.s1 + 1)) continue;
        if (Math.abs(p.y - this._pose(q.s).y) > 5) continue;                      // on the mountain over it
        line.push(v);
        v._tubeS = q.s;
      }
      if (!line.length) continue;
      const sOf = (v) => (held.has(v) ? held.get(v).s : v._tubeS);
      line.sort((a, b) => (sOf(a) - sOf(b)) * f.dir);
      let nose = f.s + f.dir * NOSE_OUT;
      for (const v of line) {
        const half = v.spec.dims.l * 0.5 + 0.1;
        const s = sOf(v);
        let h = held.get(v);
        if (!h) {
          if ((s - nose) * f.dir > half) break;                                   // not up to it yet, nor to anybody past it
          if ((f.s - s) * f.dir > 8) continue;                                     // beside or behind the nose already: not in its way
          // Whichever way it was facing along the line, or nearest to it.
          const a = railPoint(this.rail, s), way = v.forward.x * a.dx + v.forward.z * a.dz >= 0 ? 1 : -1;
          h = { T, s, way, q: { x: v.quaternion.x, y: v.quaternion.y, z: v.quaternion.z, w: v.quaternion.w }, turn: 0, off: 0 };
          const p = v.position;
          h.off = clamp((p.x - a.x) * a.dz - (p.z - a.z) * a.dx, -T.half, T.half);
          held.set(v, h);
          v.carried = true;                                                        // the walls it is drawn along cost it nothing (takeImpact)
          if (v.damage !== undefined && !v.disabled) { v.damage = Math.max(v.damage, Math.min(TUBE_WORST, v.damage + TUBE_HIT)); v.lastHit = { x: a.dx * f.dir, y: 0, z: a.dz * f.dir, dv: 12, at: performance.now() }; }
          if (v === g.player && g.hud) g.hud.toast('HIT BY THE TRAIN', 'bad');
        }
        h.s = nose + f.dir * half;
        nose = h.s + f.dir * half;
        h.turn = Math.min(1, h.turn + dt / 0.18);
        h.off *= Math.exp(-dt * 12);
        if ((h.s - far) * f.dir > half + 1.5) { this._letGo(v, h, f, pace); continue; }
        // Its nose turned out over the last of the tunnel, so it drives off to the side: let go square on, its own tyres kept it beside
        // the line and the train ground along it. To the outside of the bend there is past the mouth.
        if (!h.n) h.n = this._outside(far, f.dir);
        h.out = smoothstep(-TUBE_TURN, 0, (h.s - far) * f.dir) * TUBE_YAW;
        this._carry(v, h, f, pace);
      }
    }
  }

  /** nearestOnLine for something that could be in `T`, and nothing worked out for what is nowhere near it. */
  _nearTube(p, T) {
    const a = T.a || (T.a = railPoint(this.rail, T.s0)), b = T.b || (T.b = railPoint(this.rail, T.s1)), l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const u = ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l, d = Math.abs(((p.x - a.x) * (b.z - a.z) - (p.z - a.z) * (b.x - a.x)) / l);
    return { s: T.s0 + u * (T.s1 - T.s0) / l, d };
  }

  /** In front of the nose, on its wheels on the rails: where it is held, and how it is turned. */
  _carry(v, h, f, pace) {
    const a = this._pose(h.s + 1.2), b = this._pose(h.s - 1.2), dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z, l = Math.hypot(dx, dz) || 1;
    const at = this._pose(h.s);
    const to = this._heading(h, f, dx / l, dz / l), w = h.way * f.dir;
    _e.set(-Math.atan2(dy, l) * h.way, Math.atan2(to.x * w, to.z * w), 0, 'YXZ');
    _q.setFromEuler(_e);
    if (h.turn < 1) _q.slerp(_q0.set(h.q.x, h.q.y, h.q.z, h.q.w), 1 - h.turn);
    if (h.up === undefined) h.up = clamp(v.position.y - at.y, 0.35, 1.2);
    h.at = { x: at.x + dz / l * h.off, z: at.z - dx / l * h.off };
    v.body.setTranslation({ x: h.at.x, y: at.y + h.up, z: h.at.z }, true);
    v.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    const vel = { x: dx / l * f.dir * pace, y: 0, z: dz / l * f.dir * pace };
    v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    v.setVelocity(vel);
  }

  /** Out of the tunnel: on at the train's pace and off to the side, clear of it. */
  _letGo(v, h, f, pace) {
    this._drop(v);
    if (v.removed || !v.body) return;
    const p = railPoint(this.rail, h.s), to = this._heading(h, f, p.dx, p.dz), on = Math.max(pace, 8) * 1.12;
    v.setVelocity({ x: to.x * on, y: 0.6, z: to.z * on });
  }

  _drop(v) {
    if (this._held.delete(v)) v.carried = false;
  }

  /** The way it is going: along the line (dx, dz), turned `h.out` to the side `h.n`. */
  _heading(h, f, dx, dz) {
    const c = Math.cos(h.out || 0), s = Math.sin(h.out || 0) * (h.n || 1);
    return { x: dx * f.dir * c + dz * s, z: dz * f.dir * c - dx * s };
  }

  /** Which side (+1: (dz, -dx)) is the outside of the line's bend past `s`, going `dir`. */
  _outside(s, dir) {
    const a = railPoint(this.rail, s), b = railPoint(this.rail, s + dir * 70);
    return (b.x - a.x) * a.dz - (b.z - a.z) * a.dx > 0 ? -1 : 1;
  }

  step(dt) {
    this.clock += dt;
    this._stepGates(dt);
    // The carriages someone else's to move (game/derail.js, coming off the rails).
    if (this.scripted) return;
    const f = this.frontAt(this.clock);
    if (this.tubes && !window.__oldTube) this._pushOut(dt, f);
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      if (!f) {
        if (!car.away) { car.body.setTranslation({ x: 0, y: -60, z: 0 }, false); car.away = true; }
        continue;
      }
      this._carPose(i, f, car.flip);
      const pos = { x: _pos.x, y: _pos.y, z: _pos.z };
      const rot = { x: _q.x, y: _q.y, z: _q.z, w: _q.w };
      if (car.away) {
        car.body.setTranslation(pos, true);
        car.body.setRotation(rot, true);
        car.away = false;
      } else {
        car.body.setNextKinematicTranslation(pos);
        car.body.setNextKinematicRotation(rot);
      }
    }
  }

  /**
   * For the sound (game/ambience.js): the nearest carriage to (x, z) and how far, which way the front is
   * going, and the nearest crossing that is ringing. Nothing is made; null where there is none.
   */
  hear(x, z) {
    const f = this.frontAt(this.clock);
    let train = null;
    if (f) {
      for (let i = 0; i < this.cars.length; i++) {
        this._carPose(i, f, false);
        const d = Math.hypot(_pos.x - x, _pos.z - z);
        if (!train || d < train.d) train = { d, x: _pos.x, z: _pos.z };
      }
      const a = this._pose(f.s), b = this._pose(f.s - f.dir * 5);
      const dx = a.x - b.x, dz = a.z - b.z, l = Math.hypot(dx, dz) || 1;
      train.front = { x: a.x, z: a.z, dx: dx / l, dz: dz / l };
      // Its real speed, slowing into a station: from where it will be a tenth of a second on.
      const f2 = this.frontAt(this.clock + 0.1);
      train.speed = f2 ? Math.abs(f2.s - f.s) * 10 : TRAIN_SPEED;
    }
    let bell = null;
    for (const c of this.crossings) {
      if (!c.lit) continue;
      const p = railPoint(this.rail, c.s);
      const d = Math.hypot(p.x - x, p.z - z);
      if (!bell || d < bell.d) bell = { d, x: p.x, z: p.z };
    }
    return { train, bell };
  }

  /** Drawn: the train where its bodies are, and the crossings. */
  update(game) {
    if (game) this.game = game;
    // Drawn from the timetable at the moment being drawn, not from where the last physics step left
    // the bodies: a frame between two steps showed the train where it was, and then where it is, and
    // it juddered against cars drawn in between (Game._render). "It judders a lot."
    // At the same moment the cars are drawn, a step behind the physics and part way through the next.
    const ahead = game && game.fixedStep ? game.accumulator - game.fixedStep : 0;
    const fd = this.frontAt(this.clock + ahead);
    for (let i = 0; i < this.cars.length && !this.scripted; i++) {
      const car = this.cars[i];
      car.mesh.visible = !car.away;
      if (car.away) continue;
      if (fd) {
        this._carPose(i, fd, car.flip);
        car.mesh.position.set(_pos.x, _pos.y, _pos.z);
        car.mesh.quaternion.copy(_q);
      } else {
        const t = car.body.translation(), r = car.body.rotation();
        car.mesh.position.set(t.x, t.y, t.z);
        car.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }
    const flash = Math.floor(this.clock * 3) % 2;
    for (const c of this.crossings) {
      let lit = false, down = false;
      for (let k = 0; k <= LIGHTS_AT && !lit; k += 0.5) {
        if (this._occupies(this.clock + k, c.s, 8)) { lit = true; down = k <= DOWN_AT; }
      }
      // And down for a while after the last carriage has gone, not up the moment it has: "the barriers lift
      // up instantly ... make it so it's like longer until the barriers lift up."
      for (let k = 0.5; k <= BARRIER_HOLD && !lit; k += 0.5) {
        if (this._occupies(this.clock - k, c.s, 8)) { lit = true; down = true; }
      }
      c.lit = lit;
      c.down = down;
      // Arms swing over three seconds, up or down.
      const target = down ? 0 : Math.PI * 0.5;
      const dt = Math.max(0, this.clock - (c.last || this.clock));
      c.last = this.clock;
      const stepA = dt * (Math.PI * 0.5) / 3;
      c.arm = c.arm === undefined ? target : c.arm + clamp(target - c.arm, -stepA, stepA);
      for (const side of c.sides) {
        side.pivot.rotation.z = c.arm;
        side.lampA.visible = lit && flash === 0 && !side.postGone;
        side.lampB.visible = lit && flash === 1 && !side.postGone;
        // A new arm once the crossing is clear and nobody is watching it go up.
        if (side.broken && !lit && this.clock - side.broken > BARRIER_BACK) {
          side.broken = 0;
          side.postGone = false;
          side.pivot.visible = true;
          side.post.visible = true;
        }
        if (game && !side.postGone) this._hitPost(c, side, game);
        if (!side.broken && c.arm < 0.6 && game) this._hitArm(c, side, game);
      }
    }
    this._drawBits();
  }

  /**
   * Barrier arms break. "Make the level crossing barriers clippable and make
   * them break into multiple pieces when you hit them." An arm was only drawn,
   * and cars went through it; now a car that meets one lowered, at more than a
   * walk, snaps it into BARRIER_BITS pieces that fly on with the car's speed,
   * like the gates. Nothing stops the car -- an arm is a strip of aluminium --
   * and a new one is up BARRIER_BACK seconds after the crossing clears.
   */
  _hitArm(c, side, game) {
    const line = this._armLine(c, side);
    const { ax, az, x0, z0, y, len } = line;
    for (const v of game.vehicles) {
      if (v.removed || v.dormant || v.isAircraft) continue;
      const dx = v.position.x - x0, dz = v.position.z - z0;
      if (dx * dx + dz * dz > (len + 4) * (len + 4)) continue;
      if (Math.abs(v.position.y + 0.6 - y) > 1.6 || v.speed < 1.5) continue;
      const u = clamp(dx * ax + dz * az, 0, len);
      const ox = dx - ax * u, oz = dz - az * u;
      // About the car's half width, plus however far it went in one frame.
      if (Math.hypot(ox, oz) > 1.1 + v.speed * 0.03) continue;
      this._breakArm(c, side, v, line);
      return;
    }
  }

  /** Where a side's arm runs when it is down. */
  _armLine(c, side) {
    const g = side.group, ry = g.rotation.y;
    const ax = Math.cos(ry), az = -Math.sin(ry);   // local +x, across the road
    return { ax, az, x0: g.position.x + ax * 0.2, z0: g.position.z + az * 0.2,
      y: g.position.y + 1.05, len: c.width * 0.5 + 0.4 };
  }

  /**
   * The post goes too. "You've made the actual barriers breakable, but the
   * posts holding the barriers are not breakable. Make them breakable as
   * well." It was only drawn, so a car went through it and left it standing.
   * Tested against the car's own box -- the post is right by the carriageway,
   * and a radius big enough to catch a fast car took it down from the lane --
   * and it takes its arm and lamps with it, up or down. All of it comes back
   * with the arm (BARRIER_BACK). Nothing stops the car, as with the arm.
   */
  _hitPost(c, side, game) {
    const g = side.group, px = g.position.x, pz = g.position.z;
    for (const v of game.vehicles) {
      if (v.removed || v.dormant || v.isAircraft || v.speed < 1.5) continue;
      const dx = px - v.position.x, dz = pz - v.position.z;
      if (dx * dx + dz * dz > 100 || Math.abs(v.position.y - g.position.y) > 3) continue;
      const f = v.forward, d = v.spec.dims;
      if (Math.abs(dx * f.x + dz * f.z) > d.l * 0.5 + v.speed * 0.03) continue;
      if (Math.abs(dx * f.z - dz * f.x) > d.w * 0.5 + POST_HALF) continue;
      if (!side.broken) this._breakArm(c, side, v, this._armLine(c, side), c.arm >= 0.6);
      side.broken = this.clock || 1e-6;
      side.postGone = true;
      side.post.visible = false;
      this._breakPost(g, v);
      return;
    }
  }

  _breakPost(g, v) {
    if (!this._postBitGeo) {
      this._postBitGeo = new MeshBuilder().addBox(0.25, POST_BIT, 0.25, 0, 0, 0, 0xdddddd).build();
      this._boardGeo = new MeshBuilder().addBox(1.1, 0.5, 0.06, 0, 0, 0, 0x111111).build();
    }
    const q = g.quaternion;
    for (let k = 0; k <= POST_BITS; k++) {
      const board = k === POST_BITS;
      this._flyBit(board ? this._boardGeo : this._postBitGeo,
        board ? { x: 0.55, y: 0.25, z: 0.03 } : { x: 0.125, y: POST_BIT * 0.5, z: 0.125 },
        { x: g.position.x, y: g.position.y + (board ? 2.25 : (k + 0.5) * POST_BIT), z: g.position.z },
        { x: q.x, y: q.y, z: q.z, w: q.w }, v, board ? 3 : 6);
    }
  }

  /** One piece thrown on with the speed of the car that hit it, gone BARRIER_BITS_LAST seconds on. */
  _flyBit(geo, half, at, rot, v, mass) {
    const lv = v.linvel;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(at.x, at.y, at.z)
        .setRotation(rot)
        .setLinvel(lv.x * rand(Math.random, 0.6, 0.95) + rand(Math.random, -2, 2), rand(Math.random, 1.5, 4),
          lv.z * rand(Math.random, 0.6, 0.95) + rand(Math.random, -2, 2))
        .setAngvel({ x: rand(Math.random, -8, 8), y: rand(Math.random, -8, 8), z: rand(Math.random, -8, 8) })
        .setLinearDamping(0.4)
        .setAngularDamping(0.4),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setMass(mass)
        .setFriction(0.7)
        .setRestitution(0.25)
        // A few kilos: a car kicks one along, it does not feel it.
        .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.TERRAIN | GROUP.HILL | GROUP.STREET | GROUP.VEHICLE | GROUP.DEBRIS)),
      body,
    );
    const mesh = new THREE.Mesh(geo, this._crossMat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.bits.push({ body, mesh, until: this.clock + BARRIER_BITS_LAST });
  }

  _breakArm(c, side, v, { ax, az, x0, z0, y, len }, raised = false) {
    side.broken = this.clock || 1e-6;
    side.pivot.visible = false;
    const part = len / BARRIER_BITS;
    if (!this._bitGeo || this._bitLen !== part) {
      this._bitLen = part;
      this._bitGeo = new MeshBuilder().addBox(part, 0.14, 0.1, 0, 0, 0, 0xf4f4f4)
        .addBox(Math.min(0.5, part * 0.45), 0.15, 0.11, 0, 0, 0, 0xc8202a).build();
    }
    const half = Math.sin(-Math.atan2(az, ax) / 2), full = Math.cos(-Math.atan2(az, ax) / 2);
    for (let k = 0; k < BARRIER_BITS; k++) {
      const s = (k + 0.5) * part;
      // Stood up, if the post went while the arm was raised.
      const at = raised ? { x: x0, y: y + s, z: z0 } : { x: x0 + ax * s, y, z: z0 + az * s };
      this._flyBit(this._bitGeo, { x: part * 0.5, y: 0.07, z: 0.05 }, at, { x: 0, y: half, z: 0, w: full }, v, 2);
    }
  }

  _drawBits() {
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      if (this.clock > b.until || this.clock < b.until - BARRIER_BITS_LAST - 1) {
        this.world.removeRigidBody(b.body);
        this.scene.remove(b.mesh);
        this.bits.splice(i, 1);
        continue;
      }
      if (b.body.isSleeping()) continue;
      const t = b.body.translation(), r = b.body.rotation();
      // Resting on the heightfield, sunk HILL_SINK under the drawn ground.
      const h = this.at(t.x, t.z);
      b.mesh.position.set(t.x, t.y + (h < 0 ? HILL_SINK : h - Math.max(0, h - HILL_SINK)), t.z);
      b.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  _buildCrossing(c, scene) {
    const at = this.at;
    const halfRail = 3 / Math.max(0.4, c.sin);
    const out = { s: c.s, x: c.x, z: c.z, rdx: c.rdx, rdz: c.rdz, width: c.width, halfRail, sides: [] };
    // Four meshes a barrier -- the post and its board, the arm, two lamps --
    // each built in one piece: drawn part by part, the six crossings were a
    // hundred draw calls.
    const mat = this._crossMat || (this._crossMat = vertexColorMaterial());
    const lampOn = this._lampMat || (this._lampMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a }));
    const lampGeo = this._lampGeo || (this._lampGeo = new THREE.SphereGeometry(0.13, 10, 8));
    const postGeo = this._postGeo || (this._postGeo = new MeshBuilder()
      .addBox(0.25, 2.6, 0.25, 0, 1.3, 0, 0xdddddd)
      .addBox(1.1, 0.5, 0.06, 0, 2.25, -0.16, 0x111111)
      .build());
    for (const sg of [1, -1]) {
      // Traffic coming at the line from this side travels -sg along the road,
      // and the barrier stands on its left, across its own half of the road.
      const hx = -sg * c.rdx, hz = -sg * c.rdz;
      const lx = -hz, lz = hx;
      const bx = c.x + sg * c.rdx * (halfRail + 2.5) + lx * (c.width * 0.5 + 0.8);
      const bz = c.z + sg * c.rdz * (halfRail + 2.5) + lz * (c.width * 0.5 + 0.8);
      const g = new THREE.Group();
      g.position.set(bx, at(bx, bz), bz);
      // Local +x across the road toward its middle, local +z along the travel.
      g.rotation.y = Math.atan2(lz, -lx);
      // The board faces the traffic coming, which is behind: local -z.
      const post = new THREE.Mesh(postGeo, mat);
      g.add(post);
      const armLen = c.width * 0.5 + 0.4;
      const ab = new MeshBuilder().addBox(armLen, 0.14, 0.1, armLen * 0.5 + 0.2, 0, 0, 0xf4f4f4);
      for (let k = 0; k < 3; k++) ab.addBox(0.5, 0.15, 0.11, 0.8 + k * (armLen / 3), 0, 0, 0xc8202a);
      const pivot = new THREE.Mesh(ab.build(), mat);
      pivot.position.y = 1.05;
      g.add(pivot);
      const lampA = new THREE.Mesh(lampGeo, lampOn);
      const lampB = new THREE.Mesh(lampGeo, lampOn);
      lampA.position.set(-0.32, 2.25, -0.22);
      lampB.position.set(0.32, 2.25, -0.22);
      lampA.visible = lampB.visible = false;
      g.add(lampA, lampB);
      scene.add(g);
      out.sides.push({ group: g, post, pivot, lampA, lampB, hx, hz });
    }
    return out;
  }

  /**
   * How far a car at (x, z) heading (dx, dz) must stop short of a crossing
   * whose lights are flashing, or Infinity. Matched to the road by heading:
   * the car is going along the road, toward the line, and not already on it.
   */
  stopDistanceAt(x, z, dx, dz, speed) {
    let best = Infinity;
    for (const c of this.crossings) {
      // Closed until the arms are all the way up, not only while the lights flash: "the actual civilian cars
      // actually busted down the barriers, because you need to make them wait a bit longer until the
      // barriers are fully up." They went as the lights stopped, into arms three seconds from upright.
      if (!c.lit && !(c.arm < ARM_UP - 0.02)) continue;
      const vx = c.x - x, vz = c.z - z;
      const along = vx * dx + vz * dz;
      if (along < 0 || along > 160) continue;
      if (Math.abs(vx * dz - vz * dx) > 10) continue;
      if (Math.abs(dx * c.rdx + dz * c.rdz) < 0.6) continue;
      const d = along - c.halfRail - 3.5;
      if (d < -1) continue;                                     // on it already: clear it
      if (!c.down && d < speed * speed / 9) continue;           // too late to stop kindly: go
      best = Math.min(best, Math.max(0, d));
    }
    return best;
  }
}

const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _q0 = new THREE.Quaternion();
const _pos = { x: 0, y: 0, z: 0 };
