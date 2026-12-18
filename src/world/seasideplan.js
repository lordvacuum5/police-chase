// Saltmouth: the plan of it, without drawing anything -- the coast, the ground, and where the roads, the railway and the tunnels go.
// Pure numbers, so the builder (world/seaside.js) and the rig that draws it from above (tests/seaside.js) agree.
//
// "A British seaside map with like really tight like little lanes ... a typical seaside town ... quite a large ocean area." Of the
// ideas: "Old Town on the Hill, that sounds cool. Yeah, little lanes. Seafront Road ... A harbour, yep. Cliff Road, definitely. We want
// quite a large part of the map to go winding up a mountain. I want tight, windy road up a mountain, where ideally there wouldn't be
// really any civilian cars going up there ... really hairpin bends ... with boulders, so you can't just like skip any kind of windy
// bits, and obviously make it so you can push stuff off the edge and have like a massive drop ... it comes kind of to a flat bit ...
// you're still nowhere close to the top of the mountain, and you have to like then drive through the mountain almost in a dark tunnel
// with lights in it." And when it was started: "on the other side of the tunnel, okay, halfway up a mountain, you should come out and
// there should be another windy road down into another little like seaside town. Slightly different maybe."
//
// The sea is to the south (+z). Two towns on it: Saltmouth on its bay to the west, the old town climbing the hill behind the harbour;
// Gull Cove, a fishing village in a narrow cove to the east. Between them the Black Carn, a ridge running north-south, its tail the
// headland the Cliff Road goes over. Up its west flank from Saltmouth the Carn Road climbs in hairpins to a shelf with a tarn, goes
// through the mountain in the Carn Tunnel, and comes out on the east flank to wind down in hairpins to Gull Cove. Round the north,
// the Moor Road over a col, and under the col the railway in a tunnel of its own.

import { clamp, lerp, smoothstep, TAU } from '../util/math.js';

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

/** How much a stretch of coast is beach (1) rather than cliff (0). */
export function beachAt(x) {
  // Saltmouth's sands from the harbour west past the pier (a narrower one had the pier and the huts on a 15 m cliff), Gull Cove's.
  return clamp(Math.max(1.4 * g(x, -770, 340), g(x, 830, 150) * 0.9), 0, 1);
}

/** The shoreline: south of this (+z) is sea. */
export function coastZ(x) {
  const wiggle = 16 * Math.sin(x / 61) + 10 * Math.sin(x / 23 + 1.3) + 6 * Math.sin(x / 11 + 0.4);
  return 720 - 340 * g(x, -650, 370) - 300 * g(x, 830, 200) + 250 * g(x, 160, 210) + 120 * g(x, -1360, 190)
    + wiggle * (1 - beachAt(x));
}

/** Out to sea from the shore (+), or in from it (-), m, measured along z. */
export const seaward = (x, z) => z - coastZ(x);

// ---------------------------------------------------------------- the big shapes

/** The tarn's shelf and the tunnel's two mouths: all at TUNNEL_Y. */
export const TUNNEL_Y = 175;
export const TUNNEL = { a: { x: -36, z: -232 }, b: { x: 404, z: -232 }, y: TUNNEL_Y };
export const SHELF = { x: -130, z: -250, r: 70 };
export const TARN = { x: -150, z: -292, r: 28 };
export const EAST_PAD = { x: 432, z: -232, r: 30 };

/** The Black Carn's ridge: where its crest runs, how high, how broad. */
const ridgeX = (z) => 168 + 34 * Math.sin((z + 300) / 380);
const crest = (z) => 40 + 255 * g(z, -470, 430) + 40 * g(z, 120, 300) + 90 * g(z, -1330, 220) - 80 * g(z, -1050, 150);
const ridgeW = (z) => 500 + 60 * g(z, -470, 520) - 200 * g(z, -1420, 220);

/** Other fells: round the north, for the Moor Road to go between. */
const FELLS = [
  { name: 'Hawk Fell', x: -1000, z: -900, r: 380, h: 150 },
  { name: 'Gull Crag', x: 930, z: -760, r: 330, h: 130 },
  { name: 'Raven Pike', x: -450, z: -1150, r: 240, h: 90 },
];

/** The two hairpin flights, in their own frames: legs along `u`, stepping across `v`. */
export const HAIRPIN_R = 13;
const FAR_GAP = 74;
const LEG = 200;
export const FLIGHTS = {
  // Up the west flank: legs north-south, stepping east, from the top of Saltmouth to the shelf.
  west: { o: { x: -566, z: -14 }, u: { x: 0, z: -1 }, v: { x: 1, z: 0 }, legs: 7, y0: 50, slope: 0.37 },
  // Down the east flank: legs east-west, stepping south, from the tunnel's east mouth towards Gull Cove.
  // legs north-south as well, stepping east, down the east face of the ridge (its fall is eastward).
  east: { o: { x: 462, z: -238 }, u: { x: 0, z: 1 }, v: { x: 1, z: 0 }, legs: 7, y0: TUNNEL_Y - 4, slope: -0.37 },
};

/** A flight's legs: each leg's two ends in v, and where the road runs, a point every metre or so. */
export function flightPoints(f) {
  const r = HAIRPIN_R, F = FAR_GAP, s0 = (F - 2 * r) / 2;
  const vA = [0], vB = [s0];
  for (let k = 1; k < f.legs; k++) {
    if (k % 2) { vB.push(vB[k - 1] + 2 * r); vA.push(vA[k - 1] + F); } else { vA.push(vA[k - 1] + 2 * r); vB.push(vB[k - 1] + F); }
  }
  const P = (u, v) => ({ x: f.o.x + f.u.x * u + f.v.x * v, z: f.o.z + f.u.z * u + f.v.z * v });
  const out = [];
  for (let k = 0; k < f.legs; k++) {
    const fwd = k % 2 === 0;
    const [u0, v0, u1, v1] = fwd ? [0, vA[k], LEG, vB[k]] : [LEG, vB[k], 0, vA[k]];
    const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 6);
    for (let m = k ? 1 : 0; m <= n; m++) out.push(P(lerp(u0, u1, m / n), lerp(v0, v1, m / n)));
    if (k === f.legs - 1) break;
    // The hairpin: a half circle out past the leg's end, round to the next leg.
    const cu = fwd ? LEG : 0, cv = v1 + r, out1 = fwd ? 1 : -1;
    const N = 36;
    for (let m = 1; m < N; m++) {
      const a = -Math.PI / 2 + (m / N) * Math.PI;
      out.push(P(cu + out1 * Math.cos(a) * r * 1.15, cv + Math.sin(a) * r));
    }
  }
  return { points: out, vA, vB, width: Math.max(...vA, ...vB) };
}

/** How much the designed slopes of the flights hold the ground, and the level they hold it to. */
function flightGround(x, z) {
  let w = 0, h = 0;
  for (const f of Object.values(FLIGHTS)) {
    const dx = x - f.o.x, dz = z - f.o.z;
    const u = dx * f.u.x + dz * f.u.z, v = dx * f.v.x + dz * f.v.z;
    // A rounded box, falling off smoothly: square-edged, its fades stood out as walls.
    const span = 330, cu = (u - LEG / 2) / (LEG / 2 + 60), cv2 = (v - span / 2) / (span / 2 + 60);
    const k = Math.exp(-(cu ** 4 + cv2 ** 4) * 0.9);
    if (k > w) { w = k; h = f.y0 + clamp(v, -60, span + 60) * f.slope; }
  }
  return { w, h };
}

// ---------------------------------------------------------------- the ground

/**
 * The ground before any road is laid on it: the sea floor under the sea, beaches in the bays and cliffs off the headlands, rolling
 * country rising inland, the fells, and the Black Carn. Defined everywhere, off the map too (its edge is drawn from it).
 */
export function baseHeight(x, z) {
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
  const top = 24 + 34 * g(x, 160, 210) + 12 * g(x, -1360, 200) + 10 * vnoise(x, z, 90, 11);
  const cliffH = SEA + top * smoothstep(0, 7, di) + inland * 0.7;
  let h = lerp(beachH, Math.max(beachH, cliffH), cliff);
  // The old town's hill, behind the harbour: the church on top.
  h += 13 * g(x, -575, 120) * g(z, 175, 110);
  // The Black Carn, rocky, and not right down to the sea: a ridge whose sides fall straight, steepest at the top.
  // Rounded over the top, not a knife edge.
  const rz = ridgeX(z), w = ridgeW(z), u = Math.sqrt(((x - rz) / w) ** 2 + 0.0049) - 0.07;
  const rock = 0.86 + 0.28 * ridged(x, z, 220, 21);
  if (u < 1) h += crest(z) * (1 - u) ** 1.35 * rock * smoothstep(30, 420, di);
  // The shelf: a bench out of the west flank at the tunnel's level, the tarn on it, falling away all round but the mountain behind.
  const bx = clamp((x + 262) / 60, 0, 1) * (1 - clamp((x - 10) / 40, 0, 1)), bz = 1 - clamp((Math.abs(z + 250) - 72) / 60, 0, 1);
  const bw = smoothstep(0, 1, bx) * smoothstep(0, 1, bz);
  if (bw > 0) h = lerp(h, Math.max(h, TUNNEL_Y + 2), bw);
  // The east mouth's pad, cut into the east flank.
  const ew = 1 - smoothstep(30, 80, Math.hypot(x - EAST_PAD.x, z - EAST_PAD.z));
  if (ew > 0) h = lerp(h, Math.max(h * 0.6, TUNNEL_Y + 2), ew);
  for (const f of FELLS) {
    const d2 = ((x - f.x) ** 2 + (z - f.z) ** 2) / (f.r * f.r);
    h += f.h * Math.exp(-d2 * 2.0) * (0.85 + 0.3 * ridged(x, z, 160, 31));
  }
  // The flights' designed slopes.
  const fg = flightGround(x, z);
  if (fg.w > 0) h = lerp(h, fg.h, fg.w);
  return h;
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

const P = (x, z) => ({ x, z });

/** Saltmouth's rows are arcs round this, at these radii (seasidetown.js finds its passages between them). */
export const TOWN_C = { x: -650, z: 800 };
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
    for (const pts of parts) {
      // Broken here and there: an old town's rows do not all go through.
      if (i > 0 && i < ROWS.length - 1 && pts.length > 30 && rng() < 0.55) {
        const cut = Math.floor(rand(0.3, 0.7) * pts.length);
        add(rowNames[i], 'lane', i === ROWS.length - 1 ? 7 : 5.6, pts.slice(0, cut - 3), 'town');
        add(rowNames[i], 'lane', 5.6, pts.slice(cut + 3), 'town');
      } else add(rowNames[i], 'lane', i === ROWS.length - 1 ? 7 : 5.6, pts, 'town');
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
      add(spokeNames[sn++ % spokeNames.length], steep ? 'alley' : 'lane', steep ? 4.6 : 5.6, run, 'town', { maxGrade: 0.15 });
    }
  }
  // Fore Street: the way up from the harbour through the old town to the top, and on out to the Carn Road.
  add('Fore Street', 'lane', 7, spline([P(-640, 368), P(-600, 300), P(-612, 230), P(-570, 160), P(-552, 90), P(-562, 40), P(-566, -14)], 5),
    'fore', { maxGrade: 0.12 });

  // ---- The Carn Road: up the west flight to the shelf, through the tunnel, down the east flight.
  const west = flightPoints(FLIGHTS.west);
  const wEnd = west.points[west.points.length - 1];
  const toShelf = spline([wEnd, P(wEnd.x + 16, wEnd.z - 26), P(-200, -244), P(-130, -238), P(-70, -232), TUNNEL.a], 4);
  add('Carn Road', 'lane', 7, [...west.points, ...toShelf.slice(1)], 'carn');
  add('Carn Tunnel', 'lane', 8, [TUNNEL.a, P(TUNNEL.a.x + 40, TUNNEL.a.z), P((TUNNEL.a.x + TUNNEL.b.x) / 2, TUNNEL.a.z), P(TUNNEL.b.x - 40, TUNNEL.b.z), TUNNEL.b], 'tunnel');
  const east = flightPoints(FLIGHTS.east);
  const e0 = east.points[0];
  const eEnd = east.points[east.points.length - 1];
  const fromPad = spline([TUNNEL.b, P(430, -232), P(452, -240), e0], 4);
  // On down into Gull Cove, winding.
  const down = spline([eEnd, P(eEnd.x + 6, eEnd.z + 40), P(760, 70), P(700, 110), P(690, 170), P(740, 210), P(730, 256), P(752, 300)], 5);
  add('Carn Road', 'lane', 7, [...fromPad, ...east.points.slice(1), ...down.slice(1)], 'carn');

  // ---- Gull Cove: one street down the cove to the quay, a street round the back of the cove, a few lanes off them.
  const cove = coastZ(820);
  const quay = [];
  for (let x = 690; x <= 950; x += 6) quay.push(P(x, coastZ(x) - 24));
  add('Cove Hill', 'lane', 6, spline([P(752, 300), P(780, 330), P(798, 360), P(812, cove - 12)], 4), 'cove', { maxGrade: 0.13 });
  add('Quay Street', 'lane', 6, quay, 'cove');
  add('Chapel Street', 'alley', 4.6, spline([P(724, 296), P(742, 330), P(735, coastZ(735) - 18)], 4), 'cove', { maxGrade: 0.15 });
  add('Netloft Lane', 'alley', 4.6, spline([P(868, coastZ(868) - 20), P(872, 340), P(850, 300), P(800, 286)], 4), 'cove', { maxGrade: 0.15 });
  add('Valley Road', 'country', 8, spline([P(752, 300), P(800, 230), P(860, 120), P(900, -60), P(1000, -330), P(1080, -520), P(1150, -760)], 6), 'valley');

  // ---- The Cliff Road over the headland, Saltmouth to Gull Cove.
  const cliff = [esp[esp.length - 1]];
  for (let x = -270; x <= 660; x += 30) cliff.push(P(x, coastZ(x) - (x > -200 && x < 560 ? 30 : 34)));
  cliff.push(quay[0]);
  add('Cliff Road', 'country', 8, spline(cliff, 5), 'cliff');

  // ---- The Moor Road: up the west valley from Saltmouth, round the north over the col, and down the east valley.
  add('Moor Road', 'country', 8, spline([P(-1016, 128), P(-1000, 40), P(-820, -120), P(-700, -380), P(-640, -640), P(-560, -880), P(-360, -1010),
    P(-120, -1060), P(170, -1060), P(420, -1030), P(700, -1000), P(980, -930), P(1150, -760)], 6), 'moor');
  // West out to the lighthouse.
  add('Lighthouse Road', 'country', 7, spline([esp[0], P(-1200, 540), P(-1290, 640), P(-1360, coastZ(-1360) - 40)], 5), 'light');

  return roads;
}

// ---------------------------------------------------------------- the railway

/**
 * The line, a point every 6 m, from the west edge to the east: past Saltmouth's top (its station), up the west side between the fells,
 * along the north under Raven Pike and the Black Carn's north end, and out to the east. It crosses no road: every road it meets it
 * goes under, in a tunnel.
 */
export function planRail() {
  const ctrl = [P(-1540, 232), P(-1420, 228), P(-1310, 218), P(-1235, 186), P(-1200, 110), P(-1215, -20), P(-1280, -190),
    P(-1340, -420), P(-1360, -760), P(-1310, -1080), P(-1160, -1320), P(-900, -1420), P(-600, -1440), P(-300, -1432),
    P(0, -1412), P(300, -1400), P(600, -1380), P(900, -1330), P(1200, -1262), P(1540, -1228)];
  const pts = spline(ctrl, 6);
  const H = 1496;
  return pts.filter((p) => Math.abs(p.x) <= H && Math.abs(p.z) <= H);
}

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
  return { S, ys, B, tunnels: tunnels.filter((t) => S[t[1]] - S[t[0]] > 30) };
}
