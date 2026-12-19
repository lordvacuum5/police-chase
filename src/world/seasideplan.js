// Saltmouth: the plan of it, without drawing anything -- the coast, the ground, and where the roads, the railway and the tunnels go.
// Pure numbers, so the builder (world/seaside.js) and the rig that draws it from above (tests/seaside.js) agree.
//
// "A British seaside map with like really tight like little lanes ... a typical seaside town ... quite a large ocean area." Of the
// ideas: "Old Town on the Hill, that sounds cool. Yeah, little lanes. Seafront Road ... A harbour, yep. Cliff Road, definitely. We want
// quite a large part of the map to go winding up a mountain. I want tight, windy road up a mountain, where ideally there wouldn't be
// really any civilian cars going up there ... really hairpin bends ... with boulders, so you can't just like skip any kind of windy
// bits, and obviously make it so you can push stuff off the edge and have like a massive drop ... it comes kind of to a flat bit ...
// you're still nowhere close to the top of the mountain, and you have to like then drive through the mountain almost in a dark tunnel
// with lights in it."
//
// Remade after the first one was driven: "recenter the actual mountain into like kind of sort of the middle of the map ... I want
// like two sides of this map, right? Two very different things ... less surrounding area near the town. And then you have to go up
// this really steep mountain through the tunnel, and you come out to another area almost. I don't want just another road that kind
// of just goes around the mountain." Of the ideas for the far side: an industrial valley, no sea, and across the mountain the tunnel
// and a hard pass road -- "once you get to the mid tunnel, then have a little dirt track maybe that goes up, maybe quite a lot
// higher, and then that kind of hugs the side of the mountain. And if you fall off, obviously it's a very long way down." And the
// tarn the first one had on the shelf: "it kind of looks really weird ... and I drowned even though I wasn't even in it. So when I
// said a lake, I think I meant the lake other side of the tunnel."
//
// The sea is to the south-west. The Black Carn runs the whole way down the middle of the map, north to south: a wall. West of it
// Saltmouth on its bay, the old town climbing the hill behind the harbour, the fells close behind it; the sea's east edge is the
// foot of the Carn's cliffs. From the top of the town across to the Carn's foot, the Carn Road climbs its west face in hairpins
// stacked up the face to the shelf and goes through the mountain in the Carn Tunnel. Off the shelf the Gap Road, a dirt track,
// climbs on along the face on a ledge to the Gap, and down the far side in hairpins to the reservoir. East of the Carn is
// Kilnworth: an inland valley of works -- the power station under the dam, the reservoir behind it, the steelworks and the slag
// heaps -- and a town of brick terraces, the railway down the valley's far side.

import { clamp, lerp, smoothstep } from '../util/math.js';

/** The sea's surface, m: the ground never goes below the plate at 0, so the sea floor is under this. */
export const SEA = 6;

const g = (v, c, w) => Math.exp(-(((v - c) / w) ** 2));

function hash(x, z, k) {
  const s = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
/** Value noise, 0..1. */
export function vnoise(x, z, size, k) {
  const fx = x / size, fz = z / size, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const a = hash(i, j, k), b = hash(i + 1, j, k), c = hash(i, j + 1, k), d = hash(i + 1, j + 1, k);
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  return lerp(lerp(a, b, su), lerp(c, d, su), sv);
}
/** Ridged, for rock: 0..1, sharp at the tops. */
function ridged(x, z, size, k) {
  let s = 0, a = 0.6, f = size;
  for (let o = 0; o < 3; o++) { s += a * (1 - Math.abs(vnoise(x, z, f, k + o) * 2 - 1)); a *= 0.5; f *= 0.5; }
  return s / 1.05;
}

// ---------------------------------------------------------------- the coast

/** How much a stretch of Saltmouth's coast is beach (1) rather than cliff (0). */
export function beachAt(x) {
  // Saltmouth's sands from the harbour west past the pier (a narrower one had the pier and the huts on a 15 m cliff).
  return clamp(1.4 * g(x, -770, 340), 0, 1);
}

/** The bay's shoreline: south of this (+z) is sea, west of seaEdgeX. */
export function coastZ(x) {
  const wiggle = 16 * Math.sin(x / 61) + 10 * Math.sin(x / 23 + 1.3) + 6 * Math.sin(x / 11 + 0.4);
  return 720 - 340 * g(x, -650, 370) + 120 * g(x, -1360, 190) + wiggle * (1 - beachAt(x));
}

/** The sea's east edge: the foot of the Black Carn's cliffs, running south off the map. East of it there is no sea at all. */
export const seaEdgeX = (z) => -178 + 16 * Math.sin(z / 47) + 9 * Math.sin(z / 17 + 0.7) + 4 * Math.sin(z / 7.3 + 2);

/** Out to sea from the shore (+), or in from it (-), m: south of the bay's shore and west of the cliffs' foot. */
export const seaward = (x, z) => Math.min(z - coastZ(x), seaEdgeX(z) - x);

// ---------------------------------------------------------------- the big shapes

/** The shelf and the tunnel's two mouths: all at TUNNEL_Y. */
export const TUNNEL_Y = 175;
export const TUNNEL = { a: { x: -122, z: -232 }, b: { x: 382, z: -232 }, y: TUNNEL_Y };
export const SHELF = { x: -190, z: -252, r: 55 };
export const EAST_PAD = { x: 408, z: -232, r: 30 };

/** The Black Carn: where its crest runs, how high, how broad. A wall the length of the map, highest over the tunnel. */
const ridgeX = (z) => 100 + 28 * Math.sin((z + 300) / 380);
export const RIDGE_W = 430;
/** How high each step of the Black Carn's crags is, m. */
const CRAG = 13;
/** The old smooth faces, for comparing (sessionStorage `pc.smoothCarn`). */
const SMOOTH_CARN = (() => { try { return !!sessionStorage.getItem('pc.smoothCarn'); } catch (e) { return false; } })();
const crest = (z) => 285 + 140 * g(z, -260, 400) - 75 * g(z, -1000, 170) - 40 * g(z, 1500, 380);
/**
 * The west face's half width: narrower, so steeper, where the Gap Road's ledge climbs it -- "a very long way down"; and south of the
 * tunnel, its foot east of Saltmouth's top streets, which at the full width stood on it at a third (Prospect Row 0.36, Ship Alley
 * 0.75).
 */
const westW = (z) => RIDGE_W - 105 * smoothstep(-280, -430, z) * smoothstep(-1160, -960, z) - 90 * smoothstep(-120, 60, z);
/** How far out from the Black Carn's crest (x, z) is: 0 on top, 1 at its foot. */
export function ridgeU(x, z) {
  const rx = ridgeX(z);
  return Math.sqrt(((x - rx) / (x < rx ? westW(z) : RIDGE_W)) ** 2 + 0.0049) - 0.07;
}

/**
 * Woods: "there's a lot of just empty green space. Like, chuck a forest in there, why not? Like a dense forest with a road going
 * through." Hawk Wood over the fells north of Saltmouth, the Forest Road through it; Edge Wood up the far side of Kilnworth's valley
 * and round the reservoir's head. Each a box, its edges ragged (forestAt).
 */
export const FORESTS = [
  { name: 'Hawk Wood', x0: -1460, x1: -620, z0: -1460, z1: -150 },
  { name: 'Edge Wood', x0: 1345, x1: 1480, z0: -1460, z1: 330 },
  { name: 'Edge Wood', x0: 960, x1: 1480, z0: -1460, z1: -1060 },
];
/** How much (x, z) is in a wood, 0..1: its box with a wandering edge. */
export function forestAt(x, z) {
  let best = 0;
  for (const f of FORESTS) {
    const d = Math.min(x - f.x0, f.x1 - x, z - f.z0, f.z1 - z) + (vnoise(x, z, 90, 97) - 0.5) * 60;
    best = Math.max(best, smoothstep(0, 40, d));
  }
  return best * smoothstep(0.3, 0.45, vnoise(x, z, 140, 99) + 0.2);
}

/** Fells close behind Saltmouth, filling the country north of it: "less surrounding area near the town". */
export const FELLS = [
  { name: 'Hawk Fell', x: -990, z: -840, r: 540, h: 235 },
  { name: 'Raven Pike', x: -500, z: -1270, r: 330, h: 190 },
];

/**
 * Kilnworth's reservoir: the valley north of the dam stands BASIN_UP higher than below it, the dam across the gap between two spurs
 * of hill (DAM: its line, its two ends, the level of its top), the water behind it (LAKE: its middle, its half widths at the dam and
 * further up, its half length, its level and depth).
 */
export const DAM = { z: -700, x0: 700, x1: 905, top: 106 };
export const BASIN_UP = 45;
export const LAKE = { x: 800, z: -882, rx0: 114, rx1: 205, rz: 200, level: 101, depth: 5 };
const lakeRx = (z) => lerp(LAKE.rx0, LAKE.rx1, smoothstep(DAM.z - 110, DAM.z - 250, z));
/** How far out across the reservoir (x, z) is: under 1 on the water. A squared-off oval, its south side the dam's face. */
export function lakeR(x, z) {
  if (z > DAM.z - 6) return 9;
  const a = Math.abs(x - LAKE.x) / lakeRx(z), b = Math.abs(z - LAKE.z) / LAKE.rz;
  // Its shore wandering a little: a reservoir drowns a valley, whose sides are not straight.
  return ((a ** 6 + b ** 6) ** (1 / 6)) * (1 + 0.09 * (vnoise(x, z, 70, 51) - 0.5) * smoothstep(DAM.z - 20, DAM.z - 80, z));
}
/** How much (x, z) is in the dam's gap: 1 between its ends, 0 out in the spurs. */
export const damGap = (x) => smoothstep(DAM.x0 - 30, DAM.x0 + 4, x) * smoothstep(DAM.x1 + 30, DAM.x1 - 4, x);

/** The slag heaps past the steelworks, over the railway: tipped, flat-topped. */
export const SLAG = [{ x: 1430, z: 430, r: 58, h: 30 }, { x: 1455, z: 600, r: 62, h: 36 }];

/**
 * Kilnworth's town: "make the town a bit more open, a bit more like the UK map. So it's kind of different to the other town." It was
 * seven straight rows of terraces 70 m apart, brick to the pavement; now six wide roads, `gap` apart, each bowed, the houses back from
 * them in gardens with drives (world/seasidetown.js), and a green in the middle (GREEN).
 */
export const KILN = { x0: 635, x1: 1205, z0: 800, rows: 6, gap: 105 };     // "And maybe make it a touch bigger": was 660-1170, 5 rows
/** In it, its edges' gardens and all. */
export const inKilnworth = (x, z) => x > KILN.x0 - 25 && x < KILN.x1 + 35 && z > KILN.z0 - 20 && z < KILN.z0 + KILN.gap * (KILN.rows - 1) + 65;
/** Kilnworth's green, between its high street and Chapel Street: no houses inside `r`. */
export const GREEN = { x: 971, z: 957, r: 44 };

/** The hairpin flights, in their own frames: legs along `u`, stepping across `v`. */
export const HAIRPIN_R = 13;
const FAR_GAP = 74;
const LEG = 200;
/** The Gap Road's top: where its ledge meets the Gap, and its hairpins down the east face start. */
export const GAP = { x: 128, z: -1022, y: 262 };
export const FLIGHTS = {
  // Up the Black Carn's west face itself, from its foot to the shelf: "That winding road should start at the bottom of the mountain,
  // the actual mountain ... it should be ultra steep. So it should wind really steeply up the mountain." The first ones climbed a
  // ramp of their own at 0.37 built out 240 m in front of the face from the top of the town ("almost an artificial hill"). Now the
  // legs run along the face, stacked up it, on the slope the face has there (0.886, a plane through it within 7 m, rms), from its
  // foot at 61 m to the shelf: `face`, the ground held to that plane only under and round them.
  west: { o: { x: -318, z: -119 }, u: { x: 0.495, z: 0.869 }, v: { x: 0.869, z: -0.495 }, legs: 4, F: 51, leg: 175, y0: 61.1, slope: 0.886,
    face: { lo: 61, hi: 999, m0: 40, m1: 25 } },
  // Down the east face from the tunnel's east mouth to Kilnworth's valley floor the same way: the face's own slope (0.789), from the
  // mouth's pad to the foot, and no further out into the valley. Held close on its uphill side, where the mountain is over the tunnel.
  east: { o: { x: 410, z: -215 }, u: { x: -0.062, z: 0.998 }, v: { x: 0.998, z: 0.062 }, legs: 4, F: 59, leg: 175, y0: 172.7, slope: -0.789,
    face: { lo: 60, hi: TUNNEL_Y + 2, m0: 12, m1: 40 } },
  // The Gap Road down the east face from the Gap to the reservoir: fewer, longer legs, steeper between.
  pass: { o: { x: GAP.x, z: GAP.z }, u: { x: 0, z: -1 }, v: { x: 1, z: 0 }, legs: 5, y0: GAP.y, slope: -0.66, leg: 240 },
};

/** A flight's legs: each leg's two ends in v, and where the road runs, a point every metre or so. */
export function flightPoints(f) {
  const r = HAIRPIN_R, F = f.F || FAR_GAP, s0 = (F - 2 * r) / 2, leg = f.leg || LEG;
  const vA = [0], vB = [s0];
  for (let k = 1; k < f.legs; k++) {
    if (k % 2) { vB.push(vB[k - 1] + 2 * r); vA.push(vA[k - 1] + F); } else { vA.push(vA[k - 1] + 2 * r); vB.push(vB[k - 1] + F); }
  }
  const P = (u, v) => ({ x: f.o.x + f.u.x * u + f.v.x * v, z: f.o.z + f.u.z * u + f.v.z * v });
  const out = [];
  for (let k = 0; k < f.legs; k++) {
    const fwd = k % 2 === 0;
    const [u0, v0, u1, v1] = fwd ? [0, vA[k], leg, vB[k]] : [leg, vB[k], 0, vA[k]];
    const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 6);
    for (let m = k ? 1 : 0; m <= n; m++) out.push(P(lerp(u0, u1, m / n), lerp(v0, v1, m / n)));
    if (k === f.legs - 1) break;
    // The hairpin: a half circle out past the leg's end, round to the next leg.
    const cu = fwd ? leg : 0, cv = v1 + r, out1 = fwd ? 1 : -1;
    const N = 36;
    for (let m = 1; m < N; m++) {
      const a = -Math.PI / 2 + (m / N) * Math.PI;
      out.push(P(cu + out1 * Math.cos(a) * r * 1.15, cv + Math.sin(a) * r));
    }
  }
  return { points: out, vA, vB, width: Math.max(...vA, ...vB) };
}
const flightSpan = (f) => { const w = flightPoints(f).width; return w; };
const SPANS = Object.fromEntries(Object.entries(FLIGHTS).map(([k, f]) => [k, flightSpan(f)]));

/** How much the designed slopes of the flights hold the ground, and the level they hold it to. */
function flightGround(x, z) {
  let w = 0, h = 0;
  for (const [key, f] of Object.entries(FLIGHTS)) {
    const dx = x - f.o.x, dz = z - f.o.z;
    const u = dx * f.u.x + dz * f.u.z, v = dx * f.v.x + dz * f.v.z;
    if (f.face) {
      // On the face: its own slope under the legs and the hairpins, faded back to the face as it is over a few tens of metres.
      const bulge = HAIRPIN_R * 1.15 + 4, W = SPANS[key];
      const du = Math.max(-bulge - u, u - f.leg - bulge, 0);
      const k = (1 - smoothstep(0, 40, du)) * (1 - smoothstep(0, f.face.m0, -v)) * (1 - smoothstep(0, f.face.m1, v - W));
      if (k > w) { w = k; h = clamp(f.y0 + v * f.slope, f.face.lo, f.face.hi); }
      continue;
    }
    // A rounded box, falling off smoothly: square-edged, its fades stood out as walls.
    const leg = f.leg || LEG, span = SPANS[key] + 30;
    const cu = (u - leg / 2) / (leg / 2 + 60), cv2 = (v - span / 2) / (span / 2 + 60);
    const k = Math.exp(-(cu ** 4 + cv2 ** 4) * 0.9);
    if (k > w) { w = k; h = f.y0 + clamp(v, -60, span + 60) * f.slope; }
  }
  return { w, h };
}

// ---------------------------------------------------------------- the ground

/**
 * The ground before any road is laid on it, without the Gap Road's ledge: the sea floor under the sea, beaches in the bay and cliffs
 * off the headlands, rolling country rising inland, the fells, the Black Carn, Kilnworth's valley and its reservoir. Defined
 * everywhere, off the map too (its edge is drawn from it).
 */
function groundNoLedge(x, z) {
  const sd = seaward(x, z), b = beachAt(x), cliff = 1 - b;
  if (sd > 0) {
    // The sea floor: shelving off a beach, deep at once under a cliff.
    const shelf = SEA - 1.1 - sd * 0.03, deep = SEA - 2.4 - sd * 0.12;
    return Math.max(0.5, lerp(shelf, deep, cliff));
  }
  const di = -sd;
  const roll = (vnoise(x, z, 190, 3) - 0.5) * 14 + (vnoise(x, z, 70, 5) - 0.5) * 5;
  const inland = 36 * smoothstep(0, 520, di) + roll * smoothstep(20, 160, di);
  const beachH = SEA + 1.1 + Math.min(di, 60) * 0.045 + inland;
  const top = 24 + 12 * g(x, -1360, 200) + 10 * vnoise(x, z, 90, 11);
  const cliffH = SEA + top * smoothstep(0, 7, di) + inland * 0.7;
  let h = lerp(beachH, Math.max(beachH, cliffH), cliff);
  const low = h;
  // The old town's hill, behind the harbour: the church on top.
  h += 13 * g(x, -575, 120) * g(z, 175, 110);
  // Kilnworth's reservoir valley, north of the dam, standing higher than the valley below it.
  h += BASIN_UP * smoothstep(DAM.z + 120, DAM.z - 6, z) * smoothstep(330, 460, x);
  // The two spurs the dam is built between, burying the step up to the reservoir's valley everywhere but the dam's gap.
  const spur = smoothstep(DAM.x0 - 4, DAM.x0 - 70, x) * smoothstep(320, 440, x) + smoothstep(DAM.x1 + 4, DAM.x1 + 70, x);
  if (spur > 0) h += 98 * g(z, DAM.z, z < DAM.z ? 75 : 120) * spur * (0.85 + 0.3 * ridged(x, z, 160, 41));
  // The Edge: the valley's east side rising off the map.
  h += 120 * smoothstep(1360, 1600, x) * (0.8 + 0.4 * vnoise(x, z, 210, 43));
  // The slag heaps.
  for (const s of SLAG) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < s.r) h = Math.max(h, low + s.h * smoothstep(s.r, s.r * 0.45, d));
  }
  // The Black Carn, rocky, a wall: a ridge whose sides fall straight, steepest at the top, rounded over the top, not a knife edge;
  // straight down into the sea at its foot.
  const u = ridgeU(x, z);
  const rock = 0.86 + 0.28 * ridged(x, z, 220, 21);
  if (u < 1) h += crest(z) * (1 - u) ** 1.35 * rock * smoothstep(-20, 140, di);
  // And rough, with sheer bits: "make the slopes ... more uneven ground, and like a few like bits of sheer cliff face there and there,
  // kind of more realistic" -- "I kind of managed to get up there. It wasn't that hard." Above its foot: knolls and hollows, and in
  // patches the face stepped into crags, CRAG m high, each a near-vertical step between benches. Not over the tunnel's mouths.
  if (u < 0.97 && !SMOOTH_CARN) {
    const w = smoothstep(0.97, 0.8, u) * smoothstep(-20, 140, di);
    const mouths = Math.min(Math.hypot(x - TUNNEL.a.x, z - TUNNEL.a.z), Math.hypot(x - TUNNEL.b.x, z - TUNNEL.b.z));
    const keepOff = smoothstep(70, 130, mouths);
    h += (ridged(x, z, 52, 61) - 0.55) * 16 * w;
    const band = smoothstep(0.42, 0.58, vnoise(x, z, 240, 67)) * w * keepOff;
    if (band > 0) {
      const q = h / CRAG, f = q - Math.floor(q);
      h = lerp(h, (Math.floor(q) + smoothstep(0.8, 0.93, f)) * CRAG, band);
    }
  }
  // The shelf: a bench out of the west flank at the tunnel's level, falling away all round but the mountain behind.
  const bx = clamp((x + 262) / 60, 0, 1) * (1 - clamp((x - (TUNNEL.a.x + 50)) / 40, 0, 1)), bz = 1 - clamp((Math.abs(z - SHELF.z) - 72) / 60, 0, 1);
  const bw = smoothstep(0, 1, bx) * smoothstep(0, 1, bz);
  if (bw > 0) h = lerp(h, Math.max(h, TUNNEL_Y + 2), bw);
  // The east mouth's pad, cut into the east flank.
  const ew = 1 - smoothstep(30, 80, Math.hypot(x - EAST_PAD.x, z - EAST_PAD.z));
  if (ew > 0) h = lerp(h, Math.max(h * 0.6, TUNNEL_Y + 2), ew);
  for (const f of FELLS) {
    const d2 = ((x - f.x) ** 2 + (z - f.z) ** 2) / (f.r * f.r);
    h += f.h * Math.exp(-d2 * 2.0) * (0.85 + 0.3 * ridged(x, z, 160, 31));
  }
  // Out towards the map's edges, where nobody much goes, broken ground, knolls and gullies, not the smooth green swell it was --
  // "make the ground a bit more uneven, say, in just especially bits where you're like basically never gonna go". Not along the
  // railway, whose cuttings and tunnels are worked out from the ground.
  {
    const e = smoothstep(1000, 1380, Math.max(Math.abs(x), Math.abs(z))) * smoothstep(60, 170, Math.abs(x - 1300))
      * (x < 0 ? smoothstep(30, 110, Math.abs(z + 170)) : 1);
    if (e > 0) h += ((vnoise(x, z, 75, 91) - 0.5) * 26 + (ridged(x, z, 38, 93) - 0.55) * 9) * e;
  }
  // The flights' designed slopes.
  const fg = flightGround(x, z);
  if (fg.w > 0) h = lerp(h, fg.h, fg.w);
  // The dam: its top across the gap, and below it the gorge the valley comes up to its foot in, its face between.
  const gap = damGap(x);
  if (gap > 0 && z > DAM.z - 12 && z < DAM.z + 160) {
    const face = Math.max(low, DAM.top - Math.max(0, z - DAM.z - 6) * 2.3);
    const top = 1 - smoothstep(6, 9, Math.abs(z - DAM.z));
    h = lerp(h, z > DAM.z ? Math.min(h, face) : h, gap);
    h = lerp(h, DAM.top, gap * top);
  }
  return h;
}

// ---------------------------------------------------------------- the Gap Road's ledge

/**
 * The ledge: the Gap Road up the Black Carn's west face from the shelf to the Gap, at the level the face stands at where it runs, cut
 * into it -- a wall of rock up on one side and the drop on the other. { pts: [{ x, z, y }], side (+1: the drop on the left), S }.
 */
let LEDGE = null;
export function ledge() {
  if (LEDGE) return LEDGE;
  // Where the face stands at the level the track has climbed to, every 20 m north: the first x in from the ridge's foot that high.
  const Z0 = -340, Z1 = -990, raw = [];
  for (let z = Z0; z >= Z1; z -= 20) {
    const t = (Z0 - z) / (Z0 - Z1), y = lerp(TUNNEL_Y + 8, GAP.y, t);
    const rx = ridgeX(z);
    let x = rx - RIDGE_W;
    while (x < rx && groundNoLedge(x, z) < y) x += 2;
    raw.push({ x, z });
  }
  const sm = raw.map((p, k) => {
    let s = 0, c = 0;
    for (let m = Math.max(0, k - 3); m <= Math.min(raw.length - 1, k + 3); m++) { s += raw[m].x; c++; }
    return P(s / c, p.z);
  });
  // From the Carn Road on the shelf (laid a few metres past it, to be stitched), along the face, and over the Gap to the hairpins.
  const ctrl = [P(-196, -212), P(-200, -246), P(-180, -300), ...sm, P(GAP.x - 30, GAP.z + 18), P(GAP.x, GAP.z)];
  const pts = spline(ctrl, 4);
  const S = [0];
  for (let k = 1; k < pts.length; k++) S.push(S[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
  // Its level: the face's along it, climbing and never falling, no steeper than LEDGE_GRADE, from the shelf's to the Gap's.
  const n = pts.length, y = new Float64Array(n);
  for (let k = 0; k < n; k++) y[k] = groundNoLedge(pts[k].x, pts[k].z);
  const sm2 = Float64Array.from(y, (_, k) => {
    let s = 0, c = 0;
    for (let m = Math.max(0, k - 8); m <= Math.min(n - 1, k + 8); m++) { s += y[m]; c++; }
    return s / c;
  });
  y[0] = TUNNEL_Y + 1;
  for (let k = 1; k < n; k++) y[k] = clamp(Math.max(sm2[k], y[k - 1]), y[k - 1], y[k - 1] + LEDGE_GRADE * (S[k] - S[k - 1]));
  y[n - 1] = GAP.y;
  for (let k = n - 2; k >= 0; k--) y[k] = Math.max(Math.min(y[k], y[k + 1]), y[k + 1] - LEDGE_GRADE * (S[k + 1] - S[k]));
  for (let k = 0; k < n; k++) pts[k].y = y[k];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  // Which side the drop is: west, away from the crest (the left, going north).
  const box = { x0: x0 - LEDGE_REACH, x1: x1 + LEDGE_REACH, z0: z0 - LEDGE_REACH, z1: z1 + LEDGE_REACH };
  // Each 20 m cell's segments within LEDGE_REACH, for finding the nearest quickly.
  const C = 20, cols = Math.ceil((box.x1 - box.x0) / C) + 1, rows = Math.ceil((box.z1 - box.z0) / C) + 1, cells = Array.from({ length: cols * rows }, () => []);
  for (let k = 0; k < n - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    const i0 = Math.floor((Math.min(a.x, b.x) - LEDGE_REACH - box.x0) / C), i1 = Math.floor((Math.max(a.x, b.x) + LEDGE_REACH - box.x0) / C);
    const j0 = Math.floor((Math.min(a.z, b.z) - LEDGE_REACH - box.z0) / C), j1 = Math.floor((Math.max(a.z, b.z) + LEDGE_REACH - box.z0) / C);
    for (let j = Math.max(0, j0); j <= Math.min(rows - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(cols - 1, i1); i++) cells[j * cols + i].push(k);
  }
  LEDGE = { pts, S, box, cells, cols, rows, C, len: S[n - 1] };
  return LEDGE;
}
/** The ledge's flat, each side of its middle, m; how far out it shapes the face; the steepest it climbs. */
// Flat 6 m either side of its middle: on the 4 m grid, any less and the rock wall above it tipped the road across (0.47 at the
// worst with 4.6, 87 of its 265 points over 0.12).
export const LEDGE_HALF = 6;
const LEDGE_REACH = 40, LEDGE_GRADE = 0.14;

/** The ground with the ledge cut into it. */
function withLedge(x, z, h) {
  const L = ledge(), B = L.box;
  if (x < B.x0 || x > B.x1 || z < B.z0 || z > B.z1) return h;
  const list = L.cells[Math.floor((z - B.z0) / L.C) * L.cols + Math.floor((x - B.x0) / L.C)];
  if (!list || !list.length) return h;
  const P0 = L.pts;
  let bd = Infinity, by = 0, bside = 0, bend = false;
  for (const k of list) {
    const a = P0[k], b = P0[k + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
    let t = L2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / L2 : 0;
    const off = (k === 0 && t < 0) || (k === P0.length - 2 && t > 1);
    t = clamp(t, 0, 1);
    const px = a.x + dx * t, pz = a.z + dz * t, d = Math.hypot(x - px, z - pz);
    if (d < bd) {
      bd = d; by = lerp(a.y, b.y, t); bend = off;
      // Left of the way north (west) is the drop: the cross of the way and the offset.
      bside = Math.sign(dx * (z - pz) - dz * (x - px));
    }
  }
  if (bend || bd > LEDGE_REACH) return h;
  const W = LEDGE_HALF;
  let t;
  if (bd <= W) t = by;
  else if (bside > 0) t = Math.min(h, by + (bd - W) * 2.6);              // the mountain's side: a wall of rock up to the face
  else t = Math.min(Math.max(h, by - (bd - W) * 2.6), by);               // the drop: the ledge's edge, then the face straight down
  return lerp(t, h, smoothstep(LEDGE_REACH * 0.6, LEDGE_REACH, bd));
}

/** The ground before any road is laid on it (the ledge is cut into it here: a road on it is laid on what is already there). */
export function baseHeight(x, z) {
  return withLedge(x, z, groundNoLedge(x, z));
}

// ---------------------------------------------------------------- roads

/** Catmull-Rom through control points, a point every `step` m. */
export function spline(ctrl, step = 5) {
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const len = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const n = Math.max(2, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  out.push({ x: ctrl[ctrl.length - 1].x, z: ctrl[ctrl.length - 1].z });
  return out;
}

function P(x, z) { return { x, z }; }

/** Saltmouth's rows are arcs round this, at these radii (seasidetown.js finds its passages between them). */
export const TOWN_C = { x: -650, z: 800 };
/**
 * The hospital's, the police station's and the fire station's lots on Moor Road, their lengths along it and depths off it (maps.js
 * hospitalAt, policeAt, fireAt; game/landmarks.js); the road along the south of each. Found for themselves, they went over the
 * mountain to Kilnworth: Saltmouth has no straight road a first garage did not take.
 */
// Spread over the map: "the police station, ambulance station, and fire thing are all very close to each other. Spread them out ...
// spread them out loads, because otherwise it just kind of looked horrible." They were three in a row along Moor Road. The police
// stay there, over Saltmouth; the hospital is in Kilnworth, on Kilnworth Road; the fire station on the Carn Road at the tunnel's
// east end, between the two towns, so the engines reach either. Lots found by game/garage.js searchLot near each place (level to
// within 2 m before levelling). `window.__oldLots` (set before the map loads) for the three in a row.
const OLD_LOTS = {
  hospitalAt: { x: -760, z: -87.5, ax: -1, az: 0, L: 54, D: 40 },
  policeAt: { x: -880, z: -81.5, ax: -1, az: 0, L: 36, D: 28 },
  fireAt: { x: -1010, z: -83, ax: -1, az: 0, L: 40, D: 30 },
};
export const LOTS = (typeof window !== 'undefined' && window.__oldLots) ? OLD_LOTS : {
  hospitalAt: { x: 903.8, z: 564.4, ax: -0.132, az: -0.991, L: 54, D: 40 },
  policeAt: { x: -880, z: -81.5, ax: -1, az: 0, L: 36, D: 28 },
  fireAt: { x: 622.4, z: -235.7, ax: 0.997, az: -0.081, L: 40, D: 30 },
};
export const ROWS = [500, 548, 596, 646, 694, 744, 790];

/**
 * Every road, as polylines: { name, kind, width, pts, tag }. Where two cross the builder's graph makes a junction (stitchCrossings);
 * a road meant to end on another is laid a few metres past it, and the tail trimmed.
 */
export function planRoads(rng) {
  const roads = [];
  const add = (name, kind, width, pts, tag = null, extra = {}) => { roads.push({ name, kind, width, pts, tag, ...extra }); return pts; };
  const rand = (a, b) => a + rng() * (b - a);

  // ---- Saltmouth: rows round the bay at rising radii, climbing lanes between them like spokes.
  const C = TOWN_C;
  const inTown = (p) => seaward(p.x, p.z) < -26 && p.x > -1180 && p.x < -255 && p.z > 0;
  const arc = (r, a0, a1, step = 6) => {
    const pts = [];
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * r / step));
    for (let k = 0; k <= n; k++) {
      const a = lerp(a0, a1, k / n), rr = r + 5 * Math.sin(a * 9 + r * 0.05);
      pts.push(P(C.x + Math.sin(a) * rr, C.z - Math.cos(a) * rr));
    }
    return pts;
  };
  const runs = (pts, ok) => {
    const out = [];
    let cur = [];
    for (const p of pts) { if (ok(p)) cur.push(p); else { if (cur.length > 3) out.push(cur); cur = []; } }
    if (cur.length > 3) out.push(cur);
    return out;
  };
  // The Esplanade along the sea front: two lanes, the promenade on its sea side.
  const esp = [];
  for (let x = -1110; x <= -300; x += 8) esp.push(P(x, coastZ(x) - 34 - 6 * Math.sin(x / 90)));
  add('The Esplanade', 'street', 10, esp, 'esplanade');
  // The rows: single-track, the cottages straight onto the lane.
  const rowNames = ['Harbour Street', 'Fish Row', 'Chapel Terrace', 'Mount Pleasant', 'Prospect Row', 'Bellevue Terrace', 'Top Road'];
  ROWS.forEach((r, i) => {
    const a0 = -0.95 + rand(-0.05, 0.05), a1 = 0.85 + rand(-0.05, 0.05);
    let parts = runs(arc(r, a0, a1), inTown);
    // One way for the traffic, this row the one way and the next the other (game/traffic.js).
    const way = i === ROWS.length - 1 ? {} : { oneWay: i % 2 ? -1 : 1 };
    for (const pts of parts) {
      // Broken here and there: an old town's rows do not all go through.
      if (i > 0 && i < ROWS.length - 1 && pts.length > 30 && rng() < 0.55) {
        const cut = Math.floor(rand(0.3, 0.7) * pts.length);
        add(rowNames[i], 'lane', i === ROWS.length - 1 ? 7 : 5.6, pts.slice(0, cut - 3), 'town', way);
        add(rowNames[i], 'lane', 5.6, pts.slice(cut + 3), 'town', way);
      } else add(rowNames[i], 'lane', i === ROWS.length - 1 ? 7 : 5.6, pts, 'town', way);
    }
  });
  // The spokes: lanes and steep cobbled alleys up the hill, from the Esplanade, each over a few rows.
  const spokeNames = ['Steep Hill', 'Smugglers Lane', 'Gun Hill', 'Rope Walk', 'Cat Steps', 'Salt Lane', 'Back Lane', 'Coastguard Hill',
    'Puffin Alley', 'Lifeboat Lane', 'Mill Hill', 'Crab Lane', 'Old Bakehouse Steps', 'Ship Alley', 'Netlofts', 'Fiddlers Lane'];
  let sn = 0;
  for (let a = -0.9; a <= 0.8; a += rand(0.085, 0.13)) {
    const r0 = rng() < 0.6 ? 440 : ROWS[Math.floor(rand(0, 3))] - 4, r1 = Math.min(ROWS[ROWS.length - 1] + 6, r0 + rand(110, 330));
    const pts = [];
    for (let r = r0; r <= r1; r += 6) {
      const aa = a + 0.03 * Math.sin(r * 0.03 + a * 7);
      pts.push(P(C.x + Math.sin(aa) * r, C.z - Math.cos(aa) * r));
    }
    for (const run of runs(pts, inTown)) {
      const steep = rng() < 0.45;
      add(spokeNames[sn++ % spokeNames.length], steep ? 'alley' : 'lane', steep ? 4.6 : 5.6, run, 'town', { maxGrade: 0.15, oneWay: sn % 2 ? 1 : -1 });
    }
  }
  // Fore Street: the way up from the harbour through the old town to the top, and on out to the Carn Road.
  add('Fore Street', 'lane', 7, spline([P(-640, 368), P(-600, 300), P(-612, 230), P(-570, 160), P(-552, 90), P(-562, 40), P(-566, -14)], 5),
    'fore', { maxGrade: 0.12 });
  // West out to the lighthouse.
  add('Lighthouse Road', 'country', 7, spline([esp[0], P(-1200, 540), P(-1290, 640), P(-1360, coastZ(-1360) - 40)], 5), 'light');
  // Moor Road, along the top of the town from Fore Street round to Top Road's west end: straight, and level beside it, for the
  // hospital, the police station and the fire station (game/landmarks.js), which with no road like it on this side went over the
  // mountain to Kilnworth.
  add('Moor Road', 'country', 7, [
    ...spline([P(-566, -14), P(-590, -46), P(-630, -60)], 4),
    ...spline([P(-640, -60), P(-1060, -62)], 6),
    ...spline([P(-1070, -60), P(-1112, -20), P(-1128, 80), P(-1130, 190)], 5),
  ], 'moor');

  // ---- The Carn Road: from the top of the town across to the foot of the Black Carn, up the hairpins on its face to the shelf,
  // through the tunnel, down the hairpins on the far face and across the valley floor into Kilnworth.
  const west = flightPoints(FLIGHTS.west), WU = FLIGHTS.west.u;
  const w0 = west.points[0], wEnd = west.points[west.points.length - 1];
  // Into the first leg along it: the spline through its start and 30 m up it, and the leg from there.
  const approach = spline([P(-566, -14), P(-482, -50), P(-408, -98), P(-352, -124), w0, P(w0.x + WU.x * 30, w0.z + WU.z * 30)], 4);
  const up = west.points.filter((p) => (p.x - w0.x) * WU.x + (p.z - w0.z) * WU.z > 31 || Math.hypot(p.x - w0.x, p.z - w0.z) > 40);
  const toShelf = spline([wEnd, P(wEnd.x - WU.x * 18, wEnd.z - WU.z * 18), P(-206, -220), P(-178, -232), TUNNEL.a], 4);
  add('Carn Road', 'lane', 7, [...approach, ...up, ...toShelf.slice(1)], 'carn');
  add('Carn Tunnel', 'lane', 8, [TUNNEL.a, P(TUNNEL.a.x + 40, TUNNEL.a.z), P((TUNNEL.a.x + TUNNEL.b.x) / 2, TUNNEL.a.z), P(TUNNEL.b.x - 40, TUNNEL.b.z), TUNNEL.b], 'tunnel');
  const east = flightPoints(FLIGHTS.east);
  const e0 = east.points[0];
  const eEnd = east.points[east.points.length - 1];
  const fromPad = spline([TUNNEL.b, P(396, -231), P(406, -225), e0], 3);
  // Off the last leg at the foot, north and round east over the valley floor to the Kilnworth Road.
  const down = spline([eEnd, P(eEnd.x + 1, eEnd.z - 20), P(eEnd.x + 26, eEnd.z - 42), P(eEnd.x + 80, eEnd.z - 52), P(760, -258),
    P(KILN_ROAD_X0 + 20, -262)], 5);
  add('Carn Road', 'lane', 7, [...fromPad, ...east.points.slice(1), ...down.slice(1)], 'carn');

  // ---- The Gap Road: off the shelf up the ledge to the Gap, down the hairpins to the reservoir, a dirt track all the way.
  const L = ledge();
  add('Gap Road', 'dirt', 4.5, L.pts.map((p) => P(p.x, p.z)), 'ledge');
  const pass = flightPoints(FLIGHTS.pass);
  const pEnd = pass.points[pass.points.length - 1];
  add('Gap Road', 'dirt', 4.5, pass.points, 'pass');
  // ---- Kilnworth's reservoir: the road along its west shore to the dam, over the dam, and down past the power station.
  const damW = P(DAM.x0, DAM.z), damE = P(DAM.x1, DAM.z);
  add('Reservoir Road', 'lane', 7, spline([pEnd, P(pEnd.x + 60, pEnd.z + 20), P(470, -1180), P(528, -1060), P(545, -930), P(575, -810),
    P(640, -730), P(DAM.x0 - 26, DAM.z - 3), damW], 5), 'res');
  add('Kilnworth Dam', 'lane', 7, [damW, P(DAM.x0 + 60, DAM.z), P(DAM.x1 - 60, DAM.z), damE], 'dam');
  add('Dam Road', 'lane', 7, spline([damE, P(DAM.x1 + 30, DAM.z + 2), P(1000, -690), P(1110, -664), P(1196, -626), P(1222, -584),
    P(1206, -548), P(1160, -532)], 5), 'damroad');

  // ---- Kilnworth's valley: the road down it from the power station's gate, the works off it, the town of terraces at its foot.
  add('Kilnworth Road', 'country', 8, spline([P(1160, -532), P(1000, -520), P(890, -500), P(858, -380), P(834, -200), P(KILN_ROAD_X0, -10),
    P(830, 180), P(850, 380), P(876, 560), P(895, 720), P(900, 860), P(902, 1060), P(904, KILN.z0 + KILN.gap * (KILN.rows - 1) + 60)], 6), 'valley');
  // The Forest Road: off Moor Road between the police and fire stations, up through Hawk Wood over the shoulder of Hawk Fell, round
  // under Raven Pike and back down to Moor Road east of the hospital.
  add('Forest Road', 'country', 7, spline([P(-945, -48), P(-948, -170), P(-1010, -400), P(-1160, -680), P(-1150, -990), P(-990, -1230),
    P(-760, -1220), P(-660, -980), P(-650, -640), P(-690, -330), P(-700, -48)], 6), 'forest');
  // The industrial estates (world/seasideworks.js ESTATES): "more industrial buildings, like more".
  add('Gasworks Road', 'street', 8, spline([P(822, -91), P(950, -93), P(1080, -95), P(1245, -92)], 6), 'works');
  add('Brickworks Lane', 'lane', 7, spline([P(893, 620), P(780, 621), P(690, 617), P(625, 612)], 6), 'works');
  add('Works Road', 'street', 9, spline([P(818, 250), P(960, 262), P(1080, 256), P(1170, 250)], 6), 'works');
  add('Slag Lane', 'track', 6, spline([P(1170, 250), P(1250, 262), P(1340, 285), P(1395, 330), P(1405, 372)], 5), 'slag');
  // The town: six roads across the valley floor, four down it, the main road the high street.
  const rowN = ['Furnace Street', 'Foundry Street', 'Union Street', 'Wesley Street', 'Victoria Terrace', 'Albert Street'];
  // Each row from the one end street to a metre past the other (RoadGraph.stitchCrossings joins what crosses, not what touches): 6 m
  // past them, the junction was made at the row's end and the street bent 5 m over to it and back, and a patrol could not get round
  // the corner of it (tests/beat.js).
  const bow = (k) => 12 - 12 * (2 * k / (KILN.rows - 1) - 1) ** 2;
  const ends = [[], []], rows = [];
  for (let k = 0; k < KILN.rows; k++) {
    const z = KILN.z0 + k * KILN.gap, w = P(KILN.x0 + bow(k), z + 2), e = P(KILN.x1 + bow(k), z);
    ends[0].push(w); ends[1].push(e);
    const past = k === 0 || k === KILN.rows - 1 ? 0 : 1;
    rows.push(spline([P(w.x - past, w.z), P((KILN.x0 + KILN.x1) / 2, z + (k % 2 ? 13 : -11)), P(e.x + past, e.z)], 6));
    add(rowN[k], 'street', 8, rows[k], 'kiln');
  }
  // The row's z where a back street meets it.
  const on = (row, x) => { const i = Math.max(1, row.findIndex((p) => p.x >= x)), a = row[i - 1], b = row[i]; return P(x, a.z + (b.z - a.z) * (x - a.x) / (b.x - a.x)); };
  // By points between the rows, not at them: two lines that cross at a point of one of them are not seen to cross.
  const side = (end, x, dz) => [end[0], ...rows.slice(1).map((r, i) => P(x + bow(i + 0.43), KILN.z0 + (i + 0.43) * KILN.gap + dz)), end[KILN.rows - 1]];
  add('Canal Street', 'street', 8, spline(side(ends[0], KILN.x0, 2), 6), 'kiln');
  for (const [name, x] of [['Mill Street', 780], ['Chapel Street', 1040]]) {
    const a = on(rows[0], x), b = on(rows[KILN.rows - 1], x);
    add(name, 'street', 8, spline([P(x, a.z - 1), P(x + (x < 900 ? -11 : 12), (a.z + b.z) / 2 + 40), P(x, b.z + 1)], 6), 'kiln');
  }
  add('Engine Street', 'street', 8, spline(side(ends[1], KILN.x1, 0), 6), 'kiln');
  // The two stations' roads: from the mouths of their car parks, to Moor Road and to the Kilnworth Road.
  add('Station Road', 'lane', 7, [P(STATIONS[0].x, STATIONS[0].z + STATION_MOUTH), P(STATIONS[0].x, -85), P(STATIONS[0].x, -58)], 'station');
  add('Station Road', 'lane', 7, spline([P(STATIONS[1].x, STATIONS[1].z + STATION_MOUTH), P(STATIONS[1].x - 8, 112), P(STATIONS[1].x - 40, 119),
    P(890, 119), P(824, 117)], 5), 'station');
  // Over the railway on the level, to the goods yard.
  add('Station Road', 'lane', 7, spline([P(ends[1][2].x + 1, ends[1][2].z), P(1250, 1012), P(1330, 1016), P(1420, 1020)], 6), 'kiln');

  return roads;
}
/** Where the Kilnworth Road passes the foot of the Carn Road's hairpins. */
const KILN_ROAD_X0 = 828;

// ---------------------------------------------------------------- the railway

/**
 * The line, a point every 6 m. "It needs to run straight through the mountain, and have a station at either side of the mountain." In at
 * the west edge behind the top of Saltmouth, over the Forest Road twice, Saltmouth's station over Moor Road, down over the Carn Road to
 * the foot of the Black Carn south of the hairpins, dead straight and level through it, over the Kilnworth Road, Kilnworth's station
 * between the gasworks and the steelworks, round the steelworks, over Slag Lane and Station Road, and out through the south edge. It ran
 * down Kilnworth's valley alone, under the reservoir's, and never came near the mountain.
 */
export const RAIL_Z = 85;
export function planRail() {
  const west = spline([P(-1540, -173), P(-1300, RAIL_SALT_Z), P(-1080, RAIL_SALT_Z)], 6);
  const town = spline([P(-700, RAIL_SALT_Z), P(-620, -164), P(-545, -136), P(-470, -84), P(-400, -20), P(-335, 38), P(-270, 74), P(-215, RAIL_Z)], 6);
  const valley = spline([P(600, RAIL_Z), P(690, 79), P(770, 54), P(850, RAIL_KILN_Z)], 6);
  const out = spline([P(1050, RAIL_KILN_Z), P(1125, 45), P(1200, 76), P(1258, 136), P(1292, 215), P(1306, 300), P(1300, 420), P(1293, 600), P(1290, 780),
    P(1302, 1040), P(1318, 1300), P(1310, 1540)], 6);
  // Straight between them, a point every 6 m: the platforms, and the tunnel.
  const run = (a, b) => { const n = Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 6), o = []; for (let k = 1; k < n; k++) o.push(P(lerp(a.x, b.x, k / n), lerp(a.z, b.z, k / n))); return o; };
  const end = (l) => l[l.length - 1];
  const pts = [...west, ...run(end(west), town[0]), ...town, ...run(end(town), valley[0]), ...valley, ...run(end(valley), out[0]), ...out];
  const H = 1496;
  return pts.filter((p) => Math.abs(p.x) <= H && Math.abs(p.z) <= H);
}
/** Through each station. Not -170: the Forest Road has a point there, and a road with a point right on the line had no crossing found for it. */
const RAIL_KILN_Z = 38, RAIL_SALT_Z = -171.3;
/**
 * The stations: the middle of the platforms, on the line, and which side of it (z) the way in is. Each on a straight piece as long as its
 * platforms, clear of the level crossings, with its own road (planRoads).
 * `y`: the level of its line, where the lowest the ground allows would have the far end of the platforms on the climb to a crossing.
 */
export const STATIONS = [
  { name: 'Saltmouth', x: -820, z: RAIL_SALT_Z, side: 1, y: 58.6 },
  { name: 'Kilnworth', x: 965, z: RAIL_KILN_Z, side: 1 },
];
/** How far from the line the mouth of a station's car park is (world/station.js PARK_V1 - 1), m. */
const STATION_MOUTH = 61;

/** The line's grade at most, and the ground over it, m, past which it goes into a tunnel rather than a cutting. */
export const RAIL_GRADE = 0.05, RAIL_COVER = 13;

/**
 * The line's level: as low as it can be at RAIL_GRADE (the lower envelope of the ground at that grade), so it is in a cutting wherever
 * the ground rises faster than it can climb, and in a tunnel where the cutting would be deeper than RAIL_COVER. Each end in a tunnel
 * too, out through the map's edge. { S, ys, tunnels: [[k0, k1]] }.
 */
export function railProfile(pts) {
  const n = pts.length, S = new Float64Array(n), B = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    if (k) S[k] = S[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    B[k] = baseHeight(pts[k].x, pts[k].z);
  }
  const sm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let m = Math.max(0, k - 4); m <= Math.min(n - 1, k + 4); m++) { s += B[m]; c++; }
    sm[k] = Math.min(B[k], s / c);
  }
  const ys = Float64Array.from(sm);
  for (let k = 1; k < n; k++) ys[k] = Math.min(ys[k], ys[k - 1] + RAIL_GRADE * (S[k] - S[k - 1]));
  for (let k = n - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1] + RAIL_GRADE * (S[k + 1] - S[k]));
  // Level along the platforms, and the line either side brought down to them.
  for (const st of STATIONS) {
    const k = nearestK(pts, st);
    let lo = Infinity;
    for (let m = 0; m < n; m++) if (Math.abs(S[m] - S[k]) < 84) lo = Math.min(lo, ys[m]);
    for (let m = 0; m < n; m++) {
      const over = RAIL_GRADE * Math.max(0, Math.abs(S[m] - S[k]) - 84);
      ys[m] = st.y ? clamp(ys[m], st.y - over, st.y + over) : Math.min(ys[m], lo + over);
    }
  }
  // Each end a little lower than the ground, so its tunnel has a mountain over it.
  const runs = [];
  let k0 = -1;
  for (let k = 0; k < n; k++) {
    const deep = B[k] - ys[k] > RAIL_COVER || S[k] < 36 || S[n - 1] - S[k] < 36;
    if (deep && k0 < 0) k0 = k;
    if ((!deep || k === n - 1) && k0 >= 0) { runs.push([k0, deep ? k : k - 1]); k0 = -1; }
  }
  // Two close together are one; a short one is a deep cutting instead.
  const tunnels = [];
  for (const r of runs) {
    const last = tunnels[tunnels.length - 1];
    if (last && S[r[0]] - S[last[1]] < 50) last[1] = r[1];
    else tunnels.push(r.slice());
  }
  // Straight through the mountain, one end's level to the other's: "it doesn't even need to go up". As low as it could be was as high as it
  // could climb, 19 m up to the middle and down again.
  for (const [a, b] of tunnels) if (S[b] - S[a] > 400) for (let k = a; k <= b; k++) ys[k] = lerp(ys[a], ys[b], (S[k] - S[a]) / (S[b] - S[a]));
  return { S, ys, B, tunnels: tunnels.filter((t) => S[t[1]] - S[t[0]] > 30) };
}
/** Which of `pts` is nearest to `p`. */
export function nearestK(pts, p) {
  let best = 0, bd = Infinity;
  pts.forEach((q, k) => { const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2; if (d < bd) { bd = d; best = k; } });
  return best;
}
