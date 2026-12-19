// The road network as a navigable graph.
//
// This is the single most important structure for the police AI. Chasing a car
// by pointing at it and flooring the throttle produces a conga line; what makes
// a pursuit feel coordinated is units routing over a graph to arrive somewhere
// the target has not reached yet. Everything needed for that lives here:
// shortest-time routing, a forward prediction of where the target can plausibly
// be in the next N seconds, and an intercept test that compares the two.

import { clamp, lerp, closestOnSegment, dist2 } from '../util/math.js';
import { planJunctions, sliceLine } from './junctions.js';

/**
 * Replace each sharp vertex with a short arc, so a routed path describes a
 * line a car could actually drive rather than a sequence of instant turns.
 */
function roundCorners(pts, radius) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    let v1x = a.x - b.x, v1z = a.z - b.z;
    const l1 = Math.hypot(v1x, v1z) || 1; v1x /= l1; v1z /= l1;
    let v2x = c.x - b.x, v2z = c.z - b.z;
    const l2 = Math.hypot(v2x, v2z) || 1; v2x /= l2; v2z /= l2;

    // How far the path turns here. Only genuine corners get filleted: applying
    // a tight fillet to the shallow kinks of a sampled motorway curve invents
    // hairpins that are not there, and the speed planner believes them.
    const dot = clamp(v1x * v2x + v1z * v2z, -1, 1);
    const turn = Math.PI - Math.acos(dot);
    if (turn < 0.42) { out.push(b); continue; }        // under ~24 degrees

    // Scale the fillet with how sharp the turn is, so a slip road sweeps and a
    // right-angle junction stays tight.
    const scaled = radius * clamp(turn / 1.4, 1, 2.2);
    const r = Math.min(scaled, l1 * 0.45, l2 * 0.45);
    const p1 = { x: b.x + v1x * r, z: b.z + v1z * r };
    const p2 = { x: b.x + v2x * r, z: b.z + v2z * r };
    for (let s = 0; s <= 4; s++) {
      const t = s / 4, u = 1 - t;
      out.push({
        x: u * u * p1.x + 2 * u * t * b.x + t * t * p2.x,
        z: u * u * p1.z + 2 * u * t * b.z + t * t * p2.z,
        speed: b.speed, edge: b.edge,
      });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Map tags a road keeps when stitching splits it -- see stitchCrossings. */
const CARRIED = ['aroad', 'village', 'farm', 'crest', 'name', 'maxGrade', 'noTraffic', 'tag', 'tunnel', 'shoulder', 'fade', 'inTown', 'oneWay', 'dock'];

/**
 * How far behind the car a route's lead-in starts -- see _pathAhead.
 *
 * roundCorners keeps a fillet under 0.45 of the distance to the point before
 * the corner, and that point is the start of the lead-in, so at 25 m back a
 * unit 10 m from a junction got a 12-15 m fillet where it had been given 22-26
 * from 60 m out: every re-plan on the approach turned tighter. At 60 it holds.
 */
const LEAD_BACK = 60;

/** `window.__oldCorners = true` puts the old junction rounding back, for rigs. */
const OLD_CORNERS = () => typeof window !== 'undefined' && window.__oldCorners === true;

/**
 * Drop points that lie on a straight line, within `tol` metres, before the
 * corners are rounded (Douglas-Peucker).
 *
 * roundCorners limits each fillet to under half the distance to the points
 * either side, so a junction with a point eight metres short of it -- every
 * lead-in from pathFromPosition is sampled every 8 m -- got a fillet of under
 * four metres, which is a right-angle turn. Points on a bend are kept, because
 * removing them would move the path more than `tol`.
 */
/**
 * Drop points closer than `min` metres to the last one kept (never the last).
 *
 * "You know when like two roads are kind of on each other ... the police car
 * is still." From a police report (type `st`): a patrol car at 15 km/h where a
 * road meets a Wexbury roundabout through a 4.7 m stub. Two corners 4.7 m
 * apart, and roundCorners can only fit a fillet in half the gap either side,
 * so the route turned on a 2 m radius there -- 0.2 m in the kerb lane, where
 * the stub's six points, offset, cross over each other -- and planSpeed held
 * the car to a crawl. Thinning the points first lets the two corners be
 * rounded as one bend: 35 m there. Over 205 random Wexbury routes, points off
 * the hard surface in the first 150 m stay at 0 (8 m put 7 there), and kinks
 * under 5 m of radius go 243 -> 174. `window.__keepClose = true` turns it off,
 * `window.__closeMin` sets the distance.
 */
const CLOSE_MIN = 6;
/** How far a route may be straightened before its corners are rounded. */
const SIMPLIFY_TOL = () => (typeof window !== 'undefined' && window.__simplifyTol) || 0.3;

function dropClose(pts, min = CLOSE_MIN) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let k = 1; k < pts.length - 1; k++) {
    const q = out[out.length - 1];
    if (Math.hypot(pts[k].x - q.x, pts[k].z - q.z) >= min) out.push(pts[k]);
  }
  const last = pts[pts.length - 1], q = out[out.length - 1];
  if (out.length > 1 && Math.hypot(last.x - q.x, last.z - q.z) < min) out.pop();
  out.push(last);
  return out;
}

function simplify(pts, tol = 0.3) {
  if (typeof window === 'undefined' || window.__keepClose !== true) {
    pts = dropClose(pts, (typeof window !== 'undefined' && window.__closeMin) || CLOSE_MIN);
  }
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const a = pts[i], b = pts[j];
    let dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1e-6;
    dx /= l; dz /= l;
    let worst = -1, wi = -1;
    for (let k = i + 1; k < j; k++) {
      const px = pts[k].x - a.x, pz = pts[k].z - a.z;
      const along = px * dx + pz * dz;
      // Distance to the segment, not the infinite line, so a point that
      // doubles back is never mistaken for being on the way.
      const d = along < 0 ? Math.hypot(px, pz)
        : along > l ? Math.hypot(pts[k].x - b.x, pts[k].z - b.z)
          : Math.abs(px * dz - pz * dx);
      if (d > worst) { worst = d; wi = k; }
    }
    if (worst > tol && wi > 0) {
      keep[wi] = 1;
      stack.push([i, wi], [wi, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/** Even out the spacing so curvature is measured over a consistent scale. */
function resample(pts, maxSeg) {
  if (pts.length < 2) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(d / maxSeg));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), speed: a.speed, edge: a.edge });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Where two segments cross, or null. Strictly interior to both: a shared
 * endpoint is not a crossing, it is already a junction.
 */
function segmentCross(p, q) {
  const d1x = p.b.x - p.a.x, d1z = p.b.z - p.a.z;
  const d2x = q.b.x - q.a.x, d2z = q.b.z - q.a.z;
  const den = d1x * d2z - d1z * d2x;
  if (Math.abs(den) < 1e-9) return null;
  const rx = q.a.x - p.a.x, rz = q.a.z - p.a.z;
  const t = (rx * d2z - rz * d2x) / den;
  const u = (rx * d1z - rz * d1x) / den;
  if (t <= 0.001 || t >= 0.999 || u <= 0.001 || u >= 0.999) return null;
  return { x: p.a.x + d1x * t, z: p.a.z + d1z * t };
}

/** Which side of the road traffic drives on. -1 = right-hand, +1 = left-hand. */
/**
 * The lanes of a big raised road, each way: how far off its middle each one's is, m, inside first; the widths between. Three
 * each way on the motorway ("the motorway has 3 lanes but the cars appear to use two and it's bidirectional ... there should
 * be three lanes on each direction"), two on the expressway.
 */
export const LANES = { motorway: [2.65, 6.35, 10.05], dual: [2.65, 6.55] };
export const LANE_LINES = { motorway: [4.5, 8.2], dual: [4.6] };

export const DRIVE_SIDE = +1;   // left-hand traffic

/**
 * Turning off at the junction a car is already in (see RoadGraph._turnHere).
 * TURN_SPEED is the fastest a car may be going, in m/s, to be given a turn it
 * is not already swinging into -- about 47 km/h, which a car braking into a
 * junction can still make. TURN_BIAS is how many seconds quicker the turn has
 * to be than carrying on, so two near-equal routes do not flip back and forth
 * with every re-plan.
 */
const TURN_SPEED = 13;
const TURN_BIAS = 2;
/** Turning round in the road: seconds, plus this many per m/s of speed to shed and regain. */
const UTURN_COST = 5;
const UTURN_PER_MS = 0.35;
/** And only below this speed, m/s (about 30 km/h). See pathFromPosition. */
const UTURN_MAX = 8;

/** Seconds to drive a path at its roads' speeds. */
function pathTime(pts) {
  let t = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    t += d / Math.max(4, pts[i].speed || 15);
  }
  return t;
}

export const ROAD_KIND = {
  street:   { width: 15, lanes: 1, speed: 15, colour: 0x24272b },
  avenue:   { width: 20, lanes: 2, speed: 19, colour: 0x26292d },
  motorway: { width: 26, lanes: 3, speed: 41, colour: 0x2a2d31 },
  // A British dual carriageway: fast, but narrower than a motorway and joined
  // by roundabouts rather than slip roads.
  dual:     { width: 20, lanes: 2, speed: 33, colour: 0x2a2d31 },
  ramp:     { width: 10, lanes: 1, speed: 19, colour: 0x2a2d31 },
  country:  { width: 9,  lanes: 1, speed: 26, colour: 0x2b2b28 },
  lane:     { width: 9,  lanes: 1, speed: 16, colour: 0x2e2c26 },
  // Single-track, between hedges: Haldon Vale's lanes and farm tracks.
  track:    { width: 6,  lanes: 1, speed: 14, colour: 0x32302a },
  // Bare earth and stones: Saltmouth's Gap Road up the Black Carn's face, "a little dirt track".
  dirt:     { width: 4.5, lanes: 1, speed: 10, colour: 0x7a6650 },
  // Not a road: a way through between buildings, found after the map is built --
  // see world/cutgraph.js. Deliberately slow, because the router costs edges by
  // time and a cut should only win when it genuinely saves some. Never drawn and
  // never in the spatial index, so nothing snaps a car onto one.
  cut:      { width: 4,  lanes: 1, speed: 8,  colour: 0x000000 },
  // A back alley between two downtown streets (Ashfield City): "make sure the police cars can follow you down
  // ... as long as the fast police car or the normal police car can go down". Wide enough for two of them
  // side by side, at a crawl.
  // Worn pale concrete, not tarmac: "can't really see any alleys" -- dark, they read as any other street.
  alley:    { width: 7,  lanes: 1, speed: 9,  colour: 0x6a675f },
};

/**
 * Seconds added to any route that goes through a gap between buildings. This is
 * the *only* thing that makes the router reluctant to take one.
 *
 * It used to be a low posted speed on the edge instead, and that was a plain bug:
 * pathToPoints copies an edge's speed onto every point of the path and the driver
 * obeys it, so the 8 m/s that was meant to discourage the router was also telling
 * the car to crawl. Measured in tests/gap.js, the binding limit for 58% of the time
 * a unit spent inside a gap was its own requested speed, and the mean through was
 * 28 km/h against the 29 that 8 m/s works out to. One number cannot do both jobs.
 *
 * Fourteen seconds was the first attempt, picked to keep the router's behaviour
 * unchanged while the posted speed went up, and it overshot badly: at fourteen the
 * router preferred 230 to 300 m of street to a 70 to 150 m gap, so half the gaps
 * in the rig were never driven at all. Four is enough to stop a marginal cut being
 * taken, and the reason it can be this low is that taking one is no longer the
 * gamble it was -- a car goes through a fourteen-metre gap at 62 km/h without
 * touching anything.
 */
const CUT_PENALTY = 4;

/**
 * How fast a gap can actually be taken, from how wide it is: about 35 km/h through
 * something a car and a half across, about 60 through fourteen metres.
 */
export function cutSpeed(width) {
  return clamp(3.5 + width * 0.85, 9, 17);
}

export class RoadGraph {
  constructor(cellSize = 48) {
    this.nodes = [];
    this.edges = [];
    this.cellSize = cellSize;
    this.cells = new Map();
    this.bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  }

  // ------------------------------------------------------------ construction

  addNode(x, z, type = 'cross') {
    const n = { id: this.nodes.length, x, z, type, edges: [], chokepoint: false };
    this.nodes.push(n);
    return n;
  }

  /**
   * Connect two nodes. `pts` is an optional intermediate polyline (excluding
   * the endpoints) for curved roads.
   */
  addEdge(a, b, kind = 'street', pts = null, opts = {}) {
    const def = ROAD_KIND[kind];
    const points = [{ x: a.x, z: a.z }];
    if (pts) for (const p of pts) points.push({ x: p.x, z: p.z });
    points.push({ x: b.x, z: b.z });

    let length = 0;
    const segs = [];
    for (let i = 0; i < points.length - 1; i++) {
      const l = dist2(points[i].x, points[i].z, points[i + 1].x, points[i + 1].z);
      segs.push({ a: points[i], b: points[i + 1], len: l, start: length });
      length += l;
    }

    const e = {
      id: this.edges.length,
      a: a.id, b: b.id,
      points, segs, length,
      kind,
      width: opts.width || def.width,
      lanes: opts.lanes || def.lanes,
      speed: opts.speed || def.speed,
      bridge: !!opts.bridge,
      y: opts.y || 0,
    };
    this.edges.push(e);
    a.edges.push(e.id);
    b.edges.push(e.id);
    return e;
  }

  /**
   * A way through that is not a road: see world/cutgraph.js.
   *
   * An ordinary edge, so everything that already routes and draws geometry works
   * on it unchanged, but flagged `cut` and kept out of the spatial index. Nothing
   * that asks "which road is this" can therefore be answered with a cut, which is
   * what keeps road names, roadblocks, traffic lights, the minimap and the
   * spawn-ahead walker from treating an alley as a street.
   *
   * Added after finalise(), because the buildings it threads between do not exist
   * as colliders until the generator has finished.
   */
  addCutThrough(aId, bId, points, width) {
    const a = this.nodes[aId], b = this.nodes[bId];
    if (!a || !b) return null;
    const def = ROAD_KIND.cut;
    const pts = [{ x: a.x, z: a.z }];
    for (const p of points) pts.push({ x: p.x, z: p.z });
    pts.push({ x: b.x, z: b.z });

    let length = 0;
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const l = dist2(pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z);
      segs.push({ a: pts[i], b: pts[i + 1], len: l, start: length });
      length += l;
    }

    const e = {
      id: this.edges.length,
      a: aId, b: bId,
      points: pts, segs, length,
      kind: 'cut',
      cut: true,
      width: width || def.width,
      lanes: 1,
      // What a car can do through a gap this wide -- not the router's reluctance,
      // which is CUT_PENALTY. See cutSpeed.
      speed: cutSpeed(width || def.width),
      bridge: false,
      y: 0,
    };
    this.edges.push(e);
    a.edges.push(e.id);
    b.edges.push(e.id);
    this.cutCount = (this.cutCount || 0) + 1;
    // Switchable as a whole, so a rig can measure the force with and without
    // knowing about the gaps in one page session.
    if (this.cutsEnabled === undefined) this.cutsEnabled = true;
    // Whether the *predictor* uses them as well as the router. Off, and that is
    // the whole finding. The two want opposite things: routing through a gap is a
    // definite saving, while predicting through one only adds a branch to a guess
    // and makes every other branch less confident. Measured over eight routes
    // behind a target that does use the shortcuts:
    //
    //   no gaps at all          near 67-72%   nearest 62-65 m   predictions 21-31%
    //   gaps in both            near 59%      nearest 75 m      predictions 21%
    //   routing only            near 77%      nearest 57 m      predictions 29%
    //
    // Giving the predictor the gaps costs more in confidence everywhere than it
    // gains on the occasions the car does take one.
    if (this.cutsPredict === undefined) this.cutsPredict = false;
    return e;
  }

  /**
   * How many *roads* meet at this node.
   *
   * Not node.edges.length, which counts the ways through between buildings too.
   * A node with two streets and an alley is not a three-way junction, and every
   * test that asks "is this a junction worth waiting at" means roads: counting
   * cuts put seventeen more candidates in front of the intercept solver and took
   * its hit rate from 31% to 21%.
   */
  roadDegree(node) {
    let n = 0;
    for (const id of node.edges) if (!this.edges[id].cut) n++;
    return n;
  }

  /** Rebuild every node's edge list from the edge array. */
  /**
   * Two roads between the same two junctions are one road drawn twice, on top
   * of each other. Stitching can make them -- a split piece of one road that
   * lands on a road already joining the same two nodes -- and so, on Haldon
   * Vale, did an A-road meeting the other at the crossroads. Keep the first.
   */
  dropDuplicateEdges() {
    // Only when the second really is the same road: two different roads can
    // join the same pair of junctions -- the two halves of a loop -- and
    // those both stay. Same means its middle is within a few metres of the
    // first's.
    const seen = new Map();
    let dropped = 0;
    this.droppedEdges = [];
    const mid = (e) => {
      let s = e.length * 0.5;
      for (const sg of e.segs) {
        if (s <= sg.len) {
          const t = sg.len ? s / sg.len : 0;
          return { x: sg.a.x + (sg.b.x - sg.a.x) * t, z: sg.a.z + (sg.b.z - sg.a.z) * t };
        }
        s -= sg.len;
      }
      return e.points[e.points.length - 1];
    };
    for (const e of this.edges) {
      if (e.dead || e.cut) continue;
      const key = e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`;
      const m = mid(e);
      const prev = seen.get(key) || [];
      if (prev.some((p) => Math.hypot(p.x - m.x, p.z - m.z) < 6)) {
        e.dead = true;
        dropped++;
        this.droppedEdges.push({ kind: e.kind, x: m.x, z: m.z, length: e.length });
      } else {
        prev.push(m);
        seen.set(key, prev);
      }
    }
    if (dropped) this.reindexEdges();
    this.duplicatesDropped = dropped;
    return dropped;
  }

  reindexEdges() {
    this.edges = this.edges.filter((e) => !e.dead);
    this.edges.forEach((e, i) => { e.id = i; });
    for (const n of this.nodes) n.edges = [];
    for (const e of this.edges) {
      this.nodes[e.a].edges.push(e.id);
      this.nodes[e.b].edges.push(e.id);
    }
  }

  /**
   * Turn a plain junction into a roundabout: a ring of nodes with every
   * approach reconnected to whichever ring node faces it. The original centre
   * is left isolated and simply stops being routable.
   */
  convertToRoundabout(centre, radius = 26, segments = 8, kind = 'street') {
    const approaches = centre.edges.slice();
    if (approaches.length < 2) return null;

    const ring = [];
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2;
      ring.push(this.addNode(
        centre.x + Math.cos(a) * radius, centre.z + Math.sin(a) * radius, 'roundabout',
      ));
    }
    for (let k = 0; k < segments; k++) {
      this.addEdge(ring[k], ring[(k + 1) % segments], kind, null, { width: 11, speed: 13 });
    }

    for (const eid of approaches) {
      const e = this.edges[eid];
      const otherId = e.a === centre.id ? e.b : e.a;
      const o = this.nodes[otherId];
      let best = ring[0], bd = Infinity;
      for (const rn of ring) {
        const d = (rn.x - o.x) ** 2 + (rn.z - o.z) ** 2;
        if (d < bd) { bd = d; best = rn; }
      }
      // Preserve the approach's own geometry, minus its final hop.
      const pts = (e.a === centre.id ? e.points.slice().reverse() : e.points).slice(1, -1);
      this.addEdge(o, best, e.kind, pts.length ? pts : null);
      e.dead = true;
    }

    this.reindexEdges();
    return { x: centre.x, z: centre.z, r: radius };
  }

  /**
   * Round off every dead end with a turning head.
   *
   * A road that simply stops is both odd to look at and a trap to drive into:
   * you arrive at a blunt end, and the only way out is a three-point turn.
   * Every stub gets a small circular head instead, the way an actual
   * cul-de-sac does -- something you can go round and come back out of without
   * stopping.
   *
   * Called before `finalise`, since it adds nodes and edges.
   */
  addTurningHeads(radius = 15, segments = 10, halfExtent = Infinity, avoid = null) {
    const stubs = [];
    for (const n of this.nodes) {
      const live = n.edges.filter((eid) => !this.edges[eid].dead);
      if (live.length !== 1) continue;
      const e = this.edges[live[0]];
      const other = this.nodes[e.a === n.id ? e.b : e.a];
      stubs.push({ n, other });
    }

    let made = 0;
    for (const { n, other } of stubs) {
      // Carry on the way the road was already going.
      let dx = n.x - other.x, dz = n.z - other.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const cx = n.x + dx * radius, cz = n.z + dz * radius;
      if (Math.abs(cx) > halfExtent - radius - 8 || Math.abs(cz) > halfExtent - radius - 8) continue;
      // Where the map says not (Ashfield City: under a ramp).
      if (avoid && avoid(cx, cz, radius)) continue;

      // The ring's near side is the stub's end itself, when a ring node falls on it (an even count does): a
      // second node there made a 0 m road to it and another drawn over the ring's own -- 14 of each in the city.
      const ring = [];
      let onRing = false;
      for (let k = 0; k < segments; k++) {
        const a = (k / segments) * Math.PI * 2 + Math.atan2(dz, dx);
        const x = cx + Math.cos(a) * radius, z = cz + Math.sin(a) * radius;
        if (Math.hypot(x - n.x, z - n.z) < 0.5) { ring.push(n); onRing = true; } else ring.push(this.addNode(x, z, 'cross'));
      }
      const kind = this.edges[n.edges[0]].kind === 'lane' ? 'lane' : 'street';
      // Flagged so the mesh builder leaves the kerb lines off. Drawn per edge,
      // they cross each other all round a ring this tight and the head reads as
      // a star rather than a bulb.
      for (let k = 0; k < segments; k++) {
        this.addEdge(ring[k], ring[(k + 1) % segments], kind, null,
          { width: 9, speed: 9 }).turningHead = true;
      }
      // Join the stub to the two ring nodes nearest it, so the head reads as a
      // loop off the end rather than a lollipop on a stick.
      if (onRing) { made++; continue; }
      const sorted = ring.slice().sort((p, q) => (
        ((p.x - n.x) ** 2 + (p.z - n.z) ** 2) - ((q.x - n.x) ** 2 + (q.z - n.z) ** 2)
      ));
      this.addEdge(n, sorted[0], kind, null, { width: 9, speed: 9 }).turningHead = true;
      if (sorted[1]) {
        this.addEdge(n, sorted[1], kind, null, { width: 9, speed: 9 }).turningHead = true;
      }
      made++;
    }

    if (made) this.reindexEdges();
    return made;
  }

  /** Recompute an edge's segment table after its polyline has changed. */
  setEdgePoints(e, points) {
    e.points = points;
    e.segs = [];
    let length = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const l = dist2(points[i].x, points[i].z, points[i + 1].x, points[i + 1].z);
      e.segs.push({ a: points[i], b: points[i + 1], len: l, start: length });
      length += l;
    }
    e.length = length;
    return e;
  }

  /**
   * Replace hard bends with arcs.
   *
   * A node with two roads on it is not a junction, it is a corner -- and the
   * generators leave those as sharp vertices, which is what made the town look
   * like it was drawn with a ruler and then folded. Worse, two ribbons meeting
   * at an angle mitre badly and leave slivers of grass showing through on the
   * outside of the bend, which reads as roads that do not quite join up.
   *
   * Both problems go away if the corner becomes a short arc. The node moves to
   * the middle of that arc, so it stays a real point on the road and routing is
   * unaffected; how far it moves scales with how sharp the bend was, so a road
   * that was already nearly straight does not move at all.
   */
  smoothBends(radius = 16, minTurn = 0.10) {
    let made = 0;
    for (const n of this.nodes) {
      const live = n.edges.map((id) => this.edges[id]).filter((e) => e && !e.dead);
      if (live.length !== 2) continue;
      const [e1, e2] = live;
      // Turning heads and roundabout rings are already circles; leave them.
      if (e1.turningHead || e2.turningHead) continue;
      if (n.type === 'roundabout') continue;
      if (e1 === e2) continue;

      const back = e1.a === n.id ? e1.points[1] : e1.points[e1.points.length - 2];
      const fwd = e2.a === n.id ? e2.points[1] : e2.points[e2.points.length - 2];
      if (!back || !fwd) continue;

      let v1x = back.x - n.x, v1z = back.z - n.z;
      const l1 = Math.hypot(v1x, v1z);
      let v2x = fwd.x - n.x, v2z = fwd.z - n.z;
      const l2 = Math.hypot(v2x, v2z);
      if (l1 < 2 || l2 < 2) continue;
      v1x /= l1; v1z /= l1; v2x /= l2; v2z /= l2;

      // How far off straight. Two unit vectors pointing back and forward along
      // a straight road are opposite, so their dot product is -1.
      const dot = clamp(v1x * v2x + v1z * v2z, -1, 1);
      const turn = Math.PI - Math.acos(dot);
      if (turn < minTurn || turn > 2.6) continue;

      // Sharper bends get a bigger arc, but never more than a third of either
      // road: eating a whole short link would move its far junction.
      const r = Math.min(radius * clamp(turn / 0.9, 0.5, 1.8), l1 * 0.34, l2 * 0.34);
      if (r < 1.2) continue;

      const t1 = { x: n.x + v1x * r, z: n.z + v1z * r };
      const t2 = { x: n.x + v2x * r, z: n.z + v2z * r };
      const bez = (t) => {
        const u = 1 - t;
        return {
          x: u * u * t1.x + 2 * u * t * n.x + t * t * t2.x,
          z: u * u * t1.z + 2 * u * t * n.z + t * t * t2.z,
        };
      };

      const STEPS = 4;                       // per half of the arc
      const first = [], second = [];
      for (let k = 0; k <= STEPS; k++) first.push(bez((k / STEPS) * 0.5));
      for (let k = 0; k <= STEPS; k++) second.push(bez(0.5 + (k / STEPS) * 0.5));
      const mid = first[first.length - 1];

      // e1 runs into the node, e2 out of it -- but either may be stored in
      // reverse, so build each new polyline in that edge's own direction.
      const p1 = e1.points.slice(0, -1);
      const rebuilt1 = e1.a === n.id
        ? first.slice().reverse().concat(e1.points.slice(1))
        : p1.concat(first);
      const rebuilt2 = e2.a === n.id
        ? second.concat(e2.points.slice(1))
        : e2.points.slice(0, -1).concat(second.slice().reverse());

      this.setEdgePoints(e1, rebuilt1);
      this.setEdgePoints(e2, rebuilt2);
      n.x = mid.x; n.z = mid.z;
      made++;
    }
    return made;
  }

  /**
   * Round off the kinks *inside* an edge's own polyline.
   *
   * smoothBends deals with corners that happen to fall on a node; a generator
   * that lays a curve out as a handful of straight hops leaves the same kind of
   * corner between them, and those are just as visible. roundCorners already
   * knows how to fillet a polyline, and it leaves the endpoints alone, so the
   * edge still starts and ends exactly on its nodes.
   */
  smoothEdges(radius = 9) {
    for (const e of this.edges) {
      if (e.dead || e.turningHead || e.points.length < 3) continue;
      const rounded = roundCorners(e.points, radius);
      if (rounded.length !== e.points.length) this.setEdgePoints(e, rounded);
    }
    return this;
  }

  /** Call once the network is complete. */
  /**
   * Put a junction wherever two roads cross without one.
   *
   * The generators lay roads out independently -- a grid, a ring motorway,
   * slip roads, country roads striking out across all of it -- and nothing
   * made them agree about where they met. So a country road could cross the
   * motorway with no node in common, and since routing can only ever turn
   * between edges that share a node, the police *could not see the turn*. They
   * would drive over a crossroads that, as far as they were concerned, was not
   * there. On the city map eighteen crossings were like that, six of them onto
   * the motorway.
   *
   * Each crossing splits both edges and hands them a shared node. Where the
   * crossing lands near an end of one of them, that end's existing node is
   * reused instead of making a new one two metres away from it. `bridge` edges
   * are skipped: a crossing there is a grade separation, and the whole point of
   * one is that you cannot turn.
   *
   * Runs before the smoothing passes, so the new nodes get bends rounded off
   * like any other.
   */
  stitchCrossings(snap = 7) {
    const items = [];
    for (const e of this.edges) {
      if (e.dead) continue;
      for (const s of e.segs) items.push({ e, s });
    }

    // Buckets, because this is otherwise forty thousand segments squared. Each segment in every cell it
    // covers: filed only by the corner it starts in, and the cells either side searched, a segment longer
    // than a cell never met a road near its far end -- Wexbury's 507 m avenue crossed lanes and streets with no
    // junction (9 crossings), Ashfield City's long roads 16.
    const CELL = 60;
    const buckets = new Map();
    const cellsOf = (s, fn) => {
      const x0 = Math.floor(Math.min(s.a.x, s.b.x) / CELL), x1 = Math.floor(Math.max(s.a.x, s.b.x) / CELL);
      const z0 = Math.floor(Math.min(s.a.z, s.b.z) / CELL), z1 = Math.floor(Math.max(s.a.z, s.b.z) / CELL);
      for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) fn(`${cx},${cz}`);
    };
    items.forEach((it, i) => {
      cellsOf(it.s, (k) => {
        let b = buckets.get(k);
        if (!b) { b = []; buckets.set(k, b); }
        b.push(i);
      });
    });

    const cuts = new Map();
    const addCut = (e, along, node) => {
      let list = cuts.get(e);
      if (!list) { list = []; cuts.set(e, list); }
      list.push({ along, node });
    };

    const done = new Set();
    for (let i = 0; i < items.length; i++) {
      const A = items[i];
      if (A.e.bridge) continue;
      const near = new Set();
      cellsOf(A.s, (k) => { const b = buckets.get(k); if (b) for (const j of b) near.add(j); });
      for (const j of near) {
        if (j <= i) continue;
        const B = items[j];
        if (A.e === B.e || B.e.bridge) continue;
        if (A.e.a === B.e.a || A.e.a === B.e.b
          || A.e.b === B.e.a || A.e.b === B.e.b) continue;
        const key = A.e.id < B.e.id
          ? `${A.e.id}-${B.e.id}` : `${B.e.id}-${A.e.id}`;
        if (done.has(key)) continue;

        const hit = segmentCross(A.s, B.s);
        if (!hit) continue;
        done.add(key);

        const alongA = A.s.start + dist2(A.s.a.x, A.s.a.z, hit.x, hit.z);
        const alongB = B.s.start + dist2(B.s.a.x, B.s.a.z, hit.x, hit.z);

        // Reuse an existing end node if the crossing is near one, rather
        // than planting a second node a metre from it and leaving a stub.
        let node = null;
        if (alongA < snap) node = this.nodes[A.e.a];
        else if (A.e.length - alongA < snap) node = this.nodes[A.e.b];
        else if (alongB < snap) node = this.nodes[B.e.a];
        else if (B.e.length - alongB < snap) node = this.nodes[B.e.b];
        // Or a crossing either road already has within 3 m: two roads crossing a third a metre apart cut it
        // at two nodes, the second cut was thrown away as too short, and its road was left joined to nothing.
        if (!node) {
          for (const [e, along] of [[A.e, alongA], [B.e, alongB]]) {
            const c = (cuts.get(e) || []).find((c) => Math.abs(c.along - along) < 3);
            if (c) { node = c.node; break; }
          }
        }
        if (!node) node = this.addNode(hit.x, hit.z, 'cross');

        if (node !== this.nodes[A.e.a] && node !== this.nodes[A.e.b]) {
          addCut(A.e, alongA, node);
        }
        if (node !== this.nodes[B.e.a] && node !== this.nodes[B.e.b]) {
          addCut(B.e, alongB, node);
        }
      }
    }

    let made = 0;
    for (const [e, list] of cuts) {
      list.sort((p, q) => p.along - q.along);
      const opts = {
        width: e.width, lanes: e.lanes, speed: e.speed, bridge: e.bridge, y: e.y,
      };
      let prev = 0;
      let fromNode = this.nodes[e.a];
      const piece = (toNode, to) => {
        const pts = sliceLine(e.points, prev, to);
        const mid = pts && pts.length > 2 ? pts.slice(1, -1) : null;
        const ne = this.addEdge(fromNode, toNode, e.kind, mid, opts);
        if (e.turningHead) ne.turningHead = true;
        // And whatever the map generator tagged the road with -- which A-road
        // it is, which village it runs through -- or a split A-road is named
        // as a B-road and a split village street loses its pavement.
        for (const k of CARRIED) if (e[k] !== undefined) ne[k] = e[k];
        made++;
      };
      for (const c of list) {
        if (c.along - prev < 3 || e.length - c.along < 3) continue;
        if (c.node === fromNode || c.node === this.nodes[e.b]) continue;   // a road from a node to itself
        piece(c.node, c.along);
        prev = c.along;
        fromNode = c.node;
      }
      if (prev === 0) continue;            // every cut was rejected as too short
      piece(this.nodes[e.b], e.length);
      e.dead = true;
    }

    if (made) this.reindexEdges();
    return done.size;
  }

  finalise() {
    this.stitchCrossings();
    this.smoothBends();
    this.smoothEdges();
    // Again, because the smoothing moves geometry: a node shifted onto the
    // middle of an arc, or a polyline rounded off, can put two roads across
    // each other that were not crossing before it ran.
    this.stitchCrossings();
    // Where a map asks (`trimStubs`, m: Wexbury): the tails stitching leaves -- a road cut where another crosses it, its last few
    // metres out past the junction into the grass. "It needs to kind of stop when it reaches the pavement."
    if (this.trimStubs) {
      for (let pass = 0; pass < 4; pass++) {
        let any = false;
        const live = (n) => n.edges.filter((id) => !this.edges[id].dead).length;
        for (const e of this.edges) {
          if (e.dead || e.cut || e.turningHead || e.keep || e.length >= this.trimStubs) continue;
          if (live(this.nodes[e.a]) === 1 || live(this.nodes[e.b]) === 1) { e.dead = true; any = true; }
        }
        if (!any) break;
        this.reindexEdges();
      }
    }
    this.dropDuplicateEdges();
    for (const n of this.nodes) {
      this.bounds.minX = Math.min(this.bounds.minX, n.x);
      this.bounds.maxX = Math.max(this.bounds.maxX, n.x);
      this.bounds.minZ = Math.min(this.bounds.minZ, n.z);
      this.bounds.maxZ = Math.max(this.bounds.maxZ, n.z);
    }
    this._buildIndex();
    this._markChokepoints();
    // Junction geometry is a property of the network, not of the renderer:
    // the grip grid, the mesh builder and the traffic lights all want it, and
    // they run in that order.
    this.junctionPlan = planJunctions(this);
    // Scratch arrays for routing, allocated once.
    this._gScore = new Float64Array(this.nodes.length);
    this._fScore = new Float64Array(this.nodes.length);
    this._cameFrom = new Int32Array(this.nodes.length);
    this._visitStamp = new Int32Array(this.nodes.length);
    this._stamp = 0;
    return this;
  }

  /**
   * Once the map is built: every road of `ok` longer than 1.5 x `max` m made into lengths of about `max`, with a node between. The road
   * is as it was, its ground, its paint and all; the first length keeps its number. Everything that thinks in junctions -- a police car
   * sent after you, where one may come from, where a patrol goes -- had on Saltmouth's mountain nothing for 1.2 km at a time, and on the
   * Forest Road for 2.7: sent to the nearest junction, it went to the top or the bottom of the hairpins you were in the middle of.
   * Cut where the road is straightest near each length. Returns how many were added.
   */
  splitLong(max, ok = () => true) {
    let made = 0;
    for (const e of this.edges.slice()) {
      if (e.dead || e.cut || e.elevated || e.length <= max * 1.5 || !ok(e)) continue;
      // Not one whose far end has lights: they know it by its number and its end (trafficlights.js).
      if ((this.junctionPlan || []).some((j) => j.signal && j.node.id === e.b)) continue;
      const pts = e.points, n = Math.round(e.length / max), at = [];
      for (let k = 1; k < n; k++) {
        const want = e.length * k / n;
        let best = -1, bs = Infinity;
        for (let i = 1; i < pts.length - 1; i++) {
          const off = Math.abs(e.segs[i].start - want);
          if (off > max * 0.25) continue;
          const a = e.segs[i - 1], b = e.segs[i];
          const turn = Math.abs(Math.atan2((a.b.x - a.a.x) * (b.b.z - b.a.z) - (a.b.z - a.a.z) * (b.b.x - b.a.x), (a.b.x - a.a.x) * (b.b.x - b.a.x) + (a.b.z - a.a.z) * (b.b.z - b.a.z)));
          const s = turn * 400 + off;
          if (s < bs) { bs = s; best = i; }
        }
        if (best > 0 && best !== at[at.length - 1]) at.push(best);
      }
      if (!at.length) continue;
      const end = this.nodes[e.b], trimB = e.trimB;
      const nodes = at.map((i) => { const q = this.addNode(pts[i].x, pts[i].z, 'road'); q.midRoad = true; return q; });
      // The first length is the road itself, cut short.
      end.edges.splice(end.edges.indexOf(e.id), 1);
      this.setEdgePoints(e, pts.slice(0, at[0] + 1));
      e.b = nodes[0].id; nodes[0].edges.push(e.id);
      e.trimB = 0; e.coarse = undefined;
      for (let k = 0; k < at.length; k++) {
        const to = k + 1 < at.length ? at[k + 1] : pts.length - 1;
        const ne = this.addEdge(nodes[k], k + 1 < at.length ? nodes[k + 1] : end, e.kind, pts.slice(at[k] + 1, to), { width: e.width, lanes: e.lanes, speed: e.speed, bridge: e.bridge, y: e.y });
        for (const p of CARRIED) if (e[p] !== undefined) ne[p] = e[p];
        if (e.pave !== undefined) ne.pave = e.pave;
        ne.trimA = 0; ne.trimB = k + 1 < at.length ? 0 : trimB;
        made++;
      }
    }
    if (made) this.reindex();
    return made;
  }

  /**
   * After finalise(): roads laid once the rest of the map is built -- Haldon
   * Vale's quarry track and haul road (world/countryextras.js), which follow
   * rock that does not exist until then. The index and the routing scratch
   * are made again to take them; nothing else is (no smoothing, no junction
   * plan): they are dirt tracks to a dead end.
   */
  reindex() {
    this._buildIndex();
    this._gScore = new Float64Array(this.nodes.length);
    this._fScore = new Float64Array(this.nodes.length);
    this._cameFrom = new Int32Array(this.nodes.length);
    this._visitStamp = new Int32Array(this.nodes.length);
    return this;
  }

  /**
   * A grid cell's key. The hash is shared by cells a long way apart -- of Ashfield City's 4,225 cells there are
   * 3,541 keys -- so a third of the roads `edgesNear` gave back were nowhere near (up to 3 km), and `nearestEdge`,
   * out where no road was close, answered with one of those. `exactCells` (Ashfield City) has a key a cell. The
   * other maps keep the hash, and with it exactly how a day's challenge there plays.
   */
  _cell(cx, cz) {
    return this.exactCells ? (cx + 4096) * 8192 + (cz + 4096) : cx * 73856093 ^ cz * 19349663;
  }

  _buildIndex() {
    this.cells.clear();
    const cs = this.cellSize;
    for (const e of this.edges) {
      // A cut is not a road and must never be the answer to "which road is this":
      // see addCut.
      if (e.cut) continue;
      for (const s of e.segs) {
        const minX = Math.min(s.a.x, s.b.x), maxX = Math.max(s.a.x, s.b.x);
        const minZ = Math.min(s.a.z, s.b.z), maxZ = Math.max(s.a.z, s.b.z);
        for (let cx = Math.floor(minX / cs); cx <= Math.floor(maxX / cs); cx++) {
          for (let cz = Math.floor(minZ / cs); cz <= Math.floor(maxZ / cs); cz++) {
            const key = this._cell(cx, cz);
            let list = this.cells.get(key);
            if (!list) { list = []; this.cells.set(key, list); }
            if (list.indexOf(e.id) === -1) list.push(e.id);
          }
        }
      }
    }
  }

  /**
   * A chokepoint is somewhere a fleeing car has few ways out: a bridge or ramp,
   * or a junction whose roads are all narrow. These are where a blocking unit
   * is worth stationing.
   */
  _markChokepoints() {
    for (const n of this.nodes) {
      const es = n.edges.map((i) => this.edges[i]);
      if (es.some((e) => e.bridge || e.kind === 'ramp')) { n.chokepoint = true; continue; }
      if (es.length <= 2 && es.every((e) => e.width <= 10)) n.chokepoint = true;
    }
  }

  // ------------------------------------------------------------- spatial API

  /**
   * Every edge with any part inside `radius` of (x, z), via the spatial hash.
   * Used when placing scenery, which must not land on a road.
   */
  edgesNear(x, z, radius) {
    const cs = this.cellSize;
    const out = [];
    // Which edges are in `out` already, by a stamp a call rather than a Set a call (as nearestEdge): the same edges in
    // the same order. Asked some hundreds of thousands of times while a map is laid out, the Sets were garbage.
    if (!this._nearSeen || this._nearSeen.length < this.edges.length) {
      this._nearSeen = new Uint32Array(this.edges.length + 256);
      this._nearStamp = 0;
    }
    const seen = this._nearSeen, stamp = ++this._nearStamp;
    const cx0 = Math.floor((x - radius) / cs), cx1 = Math.floor((x + radius) / cs);
    const cz0 = Math.floor((z - radius) / cs), cz1 = Math.floor((z + radius) / cs);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = this.cells.get(this._cell(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const eid = list[i];
          if (seen[eid] === stamp) continue;
          seen[eid] = stamp;
          out.push(this.edges[eid]);
        }
      }
    }
    return out;
  }

  /**
   * True if any road corridor overlaps the given oriented box. The box is
   * inflated by each road's half width, then road centrelines are sampled
   * against it -- so a road never ends up running through a building.
   */
  overlapsRoad(px, pz, w, d, rot = 0, margin = 0, skip = null) {
    const reach = Math.hypot(w, d) * 0.5 + 18 + margin;
    const ca = Math.cos(-rot), sa = Math.sin(-rot);
    for (const e of this.edgesNear(px, pz, reach)) {
      if (skip && skip(e)) continue;
      const halfW = e.width * 0.5 + margin;
      const bx = w * 0.5 + halfW, bz = d * 0.5 + halfW, R = bx + bz + 1e-3;
      for (const s of e.segs) {
        // A piece of road wholly further off than any of its points could be and still be tested (below) has nothing
        // to say: passed over whole, rather than point by point. (A millimetre to spare, for where a point between
        // its ends is worked out a hair past them.)
        if (Math.min(s.a.x, s.b.x) - px > R || px - Math.max(s.a.x, s.b.x) > R
          || Math.min(s.a.z, s.b.z) - pz > R || pz - Math.max(s.a.z, s.b.z) > R) continue;
        const steps = Math.max(1, Math.ceil(s.len / 4));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const dx = (s.a.x + (s.b.x - s.a.x) * t) - px;
          const dz = (s.a.z + (s.b.z - s.a.z) * t) - pz;
          if (Math.abs(dx) > bx + bz || Math.abs(dz) > bx + bz) continue;
          const lx = dx * ca - dz * sa, lz = dx * sa + dz * ca;
          if (Math.abs(lx) < bx && Math.abs(lz) < bz) return true;
        }
      }
    }
    return false;
  }

  /** Nearest node by straight-line distance. Isolated nodes are never chosen. */
  nearestNode(x, z, y = null) {
    let best = null, bestD = Infinity;
    for (const n of this.nodes) {
      if (n.edges.length === 0) continue;
      let d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
      // A junction that knows its own height (Haldon Vale's quarry: the floor,
      // and, while there was a haul road, each ledge), asked about a point
      // that has one: a metre up or down counts as five across, so a car on a
      // ledge is near the junction on that ledge, not the one on the floor
      // under it.
      const qy = y !== null ? y : this.queryY;
      if (qy !== null && qy !== undefined && n.y !== undefined) d += (n.y - qy) * (n.y - qy) * 25;
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  /**
   * The closest point on the road network, with the edge it belongs to and how
   * far along that edge it sits. Used to snap cars onto the graph.
   */
  nearestEdge(x, z, maxRadius = 90) {
    // Called for every traffic car every frame and by half the game besides, so
    // nothing here allocates until the answer is known: a Set a call and an object a
    // segment was garbage by the thousand a second, and collecting it is a dropped
    // frame. "Try to stop it juddering so much." Same answer as closestOnSegment.
    const cs = this.cellSize;
    const cx0 = Math.floor((x - maxRadius) / cs), cx1 = Math.floor((x + maxRadius) / cs);
    const cz0 = Math.floor((z - maxRadius) / cs), cz1 = Math.floor((z + maxRadius) / cs);
    if (!this._seenEdge || this._seenEdge.length < this.edges.length) {
      this._seenEdge = new Uint32Array(this.edges.length);
      this._seenStamp = 0;
    }
    const seen = this._seenEdge, stamp = ++this._seenStamp;

    let bestE = null, bestS = null, bestD = Infinity, bestT = 0;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = this.cells.get(this._cell(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const eid = list[i];
          if (seen[eid] === stamp) continue;
          seen[eid] = stamp;
          const e = this.edges[eid], segs = e.segs;
          // Roads at two levels (Ashfield City's raised motorway over the streets): asked on behalf of a car
          // (`queryY`, set while its driver thinks -- see levelOn), not the road a few metres over or under it.
          if (this.queryY !== null && this.queryY !== undefined && this.levelGround && !this._atLevel(e, x, z, this.queryY)) continue;
          for (let k = 0; k < segs.length; k++) {
            const seg = segs[k], ax = seg.a.x, az = seg.a.z;
            const dx = seg.b.x - ax, dz = seg.b.z - az;
            const lenSq = dx * dx + dz * dz;
            let t = lenSq > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / lenSq : 0;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const px = ax + dx * t - x, pz = az + dz * t - z;
            const d = px * px + pz * pz;
            if (d < bestD) { bestD = d; bestE = e; bestS = seg; bestT = t; }
          }
        }
      }
    }
    // Fall back to a full scan if the car has left the map entirely.
    if (!bestE) {
      for (const e of this.edges) {
        for (const seg of e.segs) {
          const r = closestOnSegment(x, z, seg.a.x, seg.a.z, seg.b.x, seg.b.z);
          if (r.dist * r.dist < bestD) { bestD = r.dist * r.dist; bestE = e; bestS = seg; bestT = r.t; }
        }
      }
    }
    if (!bestE) return null;
    const a = bestS.a, b = bestS.b;
    return {
      edge: bestE, x: a.x + (b.x - a.x) * bestT, z: a.z + (b.z - a.z) * bestT,
      dist: Math.sqrt(bestD), along: bestS.start + bestT * bestS.len,
    };
  }

  /**
   * The height of a raised road's deck at (x, z) on it, or null if `e` is on the ground. A raised edge
   * carries `deck`: { s: [along...], y: [height...] }, sampled along its polyline.
   */
  levelOn(e, x, z) {
    if (!e || !e.deck) return null;
    let best = Infinity, along = 0;
    for (const sg of e.segs) {
      const dx = sg.b.x - sg.a.x, dz = sg.b.z - sg.a.z, l2 = dx * dx + dz * dz;
      let t = l2 > 1e-9 ? ((x - sg.a.x) * dx + (z - sg.a.z) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = sg.a.x + dx * t - x, pz = sg.a.z + dz * t - z, d = px * px + pz * pz;
      if (d < best) { best = d; along = sg.start + sg.len * t; }
    }
    const { s, y } = e.deck;
    let k = 0;
    while (k < s.length - 2 && s[k + 1] < along) k++;
    const u = Math.max(0, Math.min(1, (along - s[k]) / Math.max(1e-6, s[k + 1] - s[k])));
    return y[k] + (y[k + 1] - y[k]) * u;
  }

  /**
   * The nearest road to something that knows how high up it is ({ x, y, z }): the one at its level, where a map
   * has roads over roads. Asked without, a car up on Ashfield's motorway was on whatever street ran beneath it --
   * the blocks put in its way, the name of the road it was on, where it was headed.
   */
  nearestEdgeTo(p, maxRadius = 90) {
    const was = this.queryY;
    if (p.y !== undefined) this.queryY = p.y - 0.9;
    const r = this.nearestEdge(p.x, p.z, maxRadius);
    this.queryY = was;
    // Nothing at its level (in the air over a road, off a deck's end): whatever is nearest, as before.
    return r || this.nearestEdge(p.x, p.z, maxRadius);
  }

  /** Is `e` at about height `y` at (x, z)? The ground's height from `levelGround` (the map sets it). */
  _atLevel(e, x, z, y) {
    const level = e.deck ? this.levelOn(e, x, z) : this.levelGround(x, z);
    return Math.abs(level - y) < 5;
  }

  /** Unit direction of travel along an edge at distance `along`, toward node b. */
  edgeDirection(edge, along, out = { x: 0, z: 1 }) {
    let s = edge.segs[0];
    for (const seg of edge.segs) {
      if (along >= seg.start && along <= seg.start + seg.len) { s = seg; break; }
      s = seg;
    }
    const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z;
    const l = Math.hypot(dx, dz) || 1;
    out.x = dx / l; out.z = dz / l;
    return out;
  }

  other(edge, nodeId) { return edge.a === nodeId ? edge.b : edge.a; }

  /** Position and unit tangent at a distance along an edge. */
  pointAt(edge, along) {
    const a = clamp(along, 0, edge.length);
    let seg = edge.segs[0];
    for (const s of edge.segs) {
      if (a >= s.start && a <= s.start + s.len) { seg = s; break; }
      seg = s;
    }
    const t = seg.len > 1e-6 ? (a - seg.start) / seg.len : 0;
    const dx = seg.b.x - seg.a.x, dz = seg.b.z - seg.a.z;
    const l = Math.hypot(dx, dz) || 1;
    return { x: seg.a.x + dx * t, z: seg.a.z + dz * t, tx: dx / l, tz: dz / l };
  }

  /**
   * A drivable path from wherever a car actually is to a goal node.
   *
   * Routing alone returns a path starting at a graph *node*, which may be most
   * of an edge away -- on a long curving A-road, seventy metres away. A car
   * handed that path drives straight at its first waypoint, which means
   * straight across whatever lies between. So the route is prefixed with the
   * remainder of the edge the car is currently on.
   *
   * `speed` is how fast the car is going, in m/s. It only matters in a
   * junction: see _turnHere.
   */
  pathFromPosition(x, z, dirX, dirZ, goalId, laneOffset = 0, speedCap = Infinity, speed = 0,
    corner = 9, opts = null) {
    this._midSteep = !!(opts && opts.midSteep);
    const pts = this._pathFrom(x, z, dirX, dirZ, goalId, laneOffset, speedCap, speed, corner, opts);
    this._midSteep = false;
    return pts;
  }

  _pathFrom(x, z, dirX, dirZ, goalId, laneOffset, speedCap, speed, corner, opts) {
    const straight = this._pathAhead(x, z, dirX, dirZ, goalId, laneOffset, speedCap, corner, opts);
    const turn = this._turnHere(x, z, dirX, dirZ, goalId, laneOffset, speedCap, speed, corner, opts);
    let best = straight, bestT = straight.length ? pathTime(straight) : Infinity;
    if (turn && pathTime(turn) < bestT - TURN_BIAS) { best = turn; bestT = pathTime(turn); }
    // Or turn round where it is. The path ahead always runs on to the next
    // junction first, so a car pointing the wrong way went all the way there
    // and back: to the end of a dead-end farm track and out again, or three
    // hundred metres down the Ridgeway, with what it wanted behind it. A
    // driver turns round. Priced at what stopping, turning and getting back
    // up to speed costs, so it is only taken when it saves that and more;
    // Driver._turnRound does the turning. `window.__uTurn = false` turns it off.
    // Only from a crawl: tried at any speed, priced by it, it cost the chase
    // (keepup.js Haldon, 90 km/h: 114 -> 163 m behind) -- a unit at speed
    // turned round for a target that was only behind it for a moment.
    // `opts.noTurnHere`: not here, but at the junction ahead it may come back down this road (a fire engine: Responder._drive).
    if ((typeof window === 'undefined' || window.__uTurn !== false) && speed < UTURN_MAX && !(opts && (opts.noUTurn || opts.noTurnHere))) {
      const back = this._pathAhead(x, z, -dirX, -dirZ, goalId, laneOffset, speedCap, corner, opts);
      // `opts.uTurnCost`: priced higher (a fire engine going home: Responder._drive).
      const cost = opts && opts.uTurnCost !== undefined ? opts.uTurnCost : UTURN_COST;
      if (back.length && pathTime(back) + cost + speed * UTURN_PER_MS < bestT) best = back;
    }
    return best;
  }

  /**
   * A drivable path to a point part way along a road, not to a junction: a route to each end of the road `to` is on, then along it to
   * the point, whichever is the shorter. Routed only to the nearest junction, a car sent to a crash in the middle of a 220 m street got
   * to the junction and had nowhere left to go: the ambulance went round it 130 m short, and the police car sent with it wandered off
   * (tests/emergency.js hurt()). Falls back to the nearest junction when `to` is nowhere near a road.
   */
  pathToPoint(x, z, dirX, dirZ, to, laneOffset = 0, speedCap = Infinity, speed = 0, corner = 9, opts = null) {
    // The road it is on, where whoever asks knows (a spot to spray from): the nearest, up a flight of hairpins, may be the leg above.
    const snap = to.edge && !to.edge.dead && !window.__oldToPoint ? { edge: to.edge, along: to.along, ...this.pointAt(to.edge, to.along) }
      : this.nearestEdge(to.x, to.z, 40);
    if (!snap) {
      const n = this.nearestNode(to.x, to.z, to.y !== undefined ? to.y : null);
      return n ? this.pathFromPosition(x, z, dirX, dirZ, n.id, laneOffset, speedCap, speed, corner, opts) : [];
    }
    const e = snap.edge;
    if (!window.__oldToPoint) return this._toPoint(x, z, dirX, dirZ, snap, laneOffset, speedCap, speed, corner, opts);
    let best = null, bestL = Infinity;
    for (const end of [e.a, e.b]) {
      const pts = this.pathFromPosition(x, z, dirX, dirZ, end, laneOffset, speedCap, speed, corner, opts);
      if (pts.length < 2) continue;
      // Along the road from that end to the point.
      const line = end === e.a ? e.points : e.points.slice().reverse();
      const stop = end === e.a ? snap.along : e.length - snap.along;
      const out = pts.slice();
      let run = 0;
      for (let i = 1; i < line.length; i++) {
        run += Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
        if (run >= stop) break;
        out.push({ x: line[i].x, z: line[i].z });
      }
      out.push({ x: snap.x, z: snap.z });
      let L = 0;
      for (let i = 1; i < out.length; i++) L += Math.hypot(out[i].x - out[i - 1].x, out[i].z - out[i - 1].z);
      if (L < bestL) { bestL = L; best = out; }
    }
    return best || [];
  }

  /**
   * pathToPoint's route: to each end of the road and on along it, as one line, the quicker of the two; or, on that road already, straight
   * along it.
   *
   * The last stretch used to be the road's bare points put on the end of the route, with no road and no speed on them, so the driver took
   * it for open ground: it looked 26 m ahead instead of 6, and cut across every hairpin of the Carn Road, 1.2 km of it being "the last
   * stretch" to a fire half way up. "It was just doing circles in a bit of empty grass." And a car on the same road was sent to one end
   * of it and back.
   */
  _toPoint(x, z, dirX, dirZ, snap, laneOffset, speedCap, speed, corner, opts) {
    const e = snap.edge;
    this._midSteep = !!(opts && opts.midSteep);
    let best = null, bestT = Infinity;
    const take = (pts, extra = 0) => {
      if (pts.length < 2) return;
      const t = pathTime(pts) + extra;
      if (t < bestT) { bestT = t; best = pts; }
    };
    const here = this.nearestEdge(x, z);
    if (here && here.edge === e && here.dist < e.width * 0.5 + 12) {
      const sgn = snap.along >= here.along ? 1 : -1;
      const d = this.edgeDirection(e, here.along, { x: 0, z: 1 });
      const facing = (d.x * dirX + d.z * dirZ) * sgn >= 0;
      const turn = !facing && !(opts && (opts.noUTurn || opts.noTurnHere));
      if (facing || turn) {
        const back = Math.max(0, Math.min(e.length, here.along - sgn * 25));
        const pts = this._alongEdge(e, back, snap.along, laneOffset);
        this._midSteep = false;
        take(resample(roundCorners(simplify(pts, SIMPLIFY_TOL()), corner), 14),
          facing ? 0 : (opts && opts.uTurnCost !== undefined ? opts.uTurnCost : UTURN_COST) + speed * UTURN_PER_MS);
      }
    }
    for (const end of [e.a, e.b]) {
      take(this.pathFromPosition(x, z, dirX, dirZ, end, laneOffset, speedCap, speed, corner, { ...(opts || {}), tail: { edge: e, along: snap.along } }));
    }
    return best || [];
  }

  /** From node `id`, an end of `tail.edge`, along that road to `tail.along`: points as _rawPathPoints gives them. */
  _tailPoints(id, tail, laneOffset = 0) {
    const e = tail.edge;
    return this._alongEdge(e, e.a === id ? 0 : e.length, tail.along, laneOffset);
  }

  /** A road's points from one distance along it to another, either way, in the lane for that way. */
  _alongEdge(e, from, to, laneOffset = 0) {
    const sgn = to >= from ? 1 : -1;
    const off = this._laneOff(e, laneOffset);
    const at = [from];
    const inner = e.segs.map((s) => s.start).filter((s) => (s - from) * sgn > 0.5 && (to - s) * sgn > 0.5);
    if (sgn < 0) inner.reverse();
    at.push(...inner, to);
    return at.map((s) => {
      const p = this.pointAt(e, s), tx = p.tx * sgn, tz = p.tz * sgn;
      return { x: p.x + -tz * off * DRIVE_SIDE, z: p.z + tx * off * DRIVE_SIDE, speed: e.speed, edge: e };
    });
  }

  /**
   * A route that turns off at the junction the car is standing in, or null.
   *
   * The path above always starts at the junction *ahead*, which is right
   * everywhere except inside a junction. There, the nearest edge is as often
   * the road straight on as the road the car came in on, and "the junction
   * ahead" is then the next one along. A unit slowing into its turn got a
   * fresh route at that moment, found the new route began a block further on,
   * and went straight across -- then did the same at the next junction, and
   * the next. Measured on one 600 m trip across the city: four turns missed in
   * a row and never arrived. Police re-plan every second or so, and a car
   * braking for a corner spends a second or two inside the junction, so it
   * happened on most turns that were not made at speed.
   *
   * So when the car is inside a junction, also ask for a route that turns
   * there. Only turns the car can actually take: one it is already swinging
   * into, or any turn short of a U-turn when it is slow enough to make it.
   */
  _turnHere(x, z, dirX, dirZ, goalId, laneOffset, speedCap, speed, corner = 9, opts = null) {
    const snap = this.nearestEdge(x, z);
    if (!snap) return null;
    const e = snap.edge;
    const dir = this.edgeDirection(e, snap.along, { x: 0, z: 1 });
    const forward = (dir.x * dirX + dir.z * dirZ) >= 0;

    // Only the junction *behind* the car on its edge. If the junction is still
    // ahead, the ordinary path already runs to it and can turn there.
    const nodeId = forward ? e.a : e.b;
    const n = this.nodes[nodeId];
    if (!n || this.roadDegree(n) < 3 || nodeId === goalId) return null;
    let widest = 0;
    for (const eid of n.edges) widest = Math.max(widest, this.edges[eid].width);
    if (Math.hypot(n.x - x, n.z - z) > widest * 0.5 + 6) return null;

    const route = this.route(nodeId, goalId, speedCap, opts);
    if (!route || route.length < 2) return null;
    // Straight on is what the ordinary path already does.
    if (route[1] === (forward ? e.b : e.a)) return null;

    const first = this.edgeBetween(nodeId, route[1]);
    if (!first) return null;
    const probe = Math.min(12, first.length * 0.5);
    const p = this.pointAt(first, first.a === nodeId ? probe : first.length - probe);
    const node = this.nodes[nodeId];
    let lx = p.x - node.x, lz = p.z - node.z;
    const l = Math.hypot(lx, lz) || 1; lx /= l; lz /= l;
    const along = lx * dirX + lz * dirZ;

    // Already pointing down it, or slow enough to swing into anything that is
    // not back the way it came.
    if (!(along > 0.5 || (along > -0.2 && speed < TURN_SPEED))) return null;

    if (opts && opts.tail) {
      const raw = this._rawPathPoints(route, laneOffset).concat(this._tailPoints(goalId, opts.tail, laneOffset).slice(1));
      return raw.length >= 2 ? resample(roundCorners(simplify(raw, SIMPLIFY_TOL()), corner), 14) : null;
    }
    const pts = this.pathToPoints(route, laneOffset, true, corner);
    return pts.length >= 2 ? pts : null;
  }

  /**
   * Where a car at (x, z) heading (dx, dz) would be after `dist` metres if it
   * carried on: along the road it is on, and straight on through every
   * junction -- the way nearest its heading, round a corner where that is the
   * only way on, never back the way it came; at a dead end it stops there.
   * Returns { x, z, dx, dz }
   * with the heading it arrives on, or null off the network. For the unit
   * that follows a lost car on down its road (Dispatcher._trail).
   */
  walkAhead(x, z, dx, dz, dist) {
    const snap = this.nearestEdge(x, z, 60);
    if (!snap) return null;
    let e = snap.edge;
    const d0 = this.edgeDirection(e, snap.along, { x: 0, z: 1 });
    let fwd = d0.x * dx + d0.z * dz >= 0;
    let along = snap.along, left = dist;
    let hx = dx, hz = dz;
    for (let hop = 0; hop < 40; hop++) {
      const room = fwd ? e.length - along : along;
      if (left <= room) {
        const s = fwd ? along + left : along - left;
        const p = this.pointAt(e, s);
        const t = this.edgeDirection(e, s, { x: 0, z: 1 });
        return { x: p.x, z: p.z, dx: t.x * (fwd ? 1 : -1), dz: t.z * (fwd ? 1 : -1) };
      }
      left -= room;
      const nodeId = fwd ? e.b : e.a;
      const node = this.nodes[nodeId];
      const endDir = this.edgeDirection(e, fwd ? e.length : 0, { x: 0, z: 1 });
      hx = endDir.x * (fwd ? 1 : -1); hz = endDir.z * (fwd ? 1 : -1);
      let next = null, best = -0.5;
      for (const id of node.edges) {
        const o = this.edges[id];
        if (o === e || o.cut) continue;
        const out = o.a === nodeId;
        // Which way it leaves, from a point ten metres along it: the tangent
        // at the very end can be a stub of nothing.
        const q = this.pointAt(o, out ? Math.min(10, o.length) : Math.max(0, o.length - 10));
        let ox = q.x - node.x, oz = q.z - node.z;
        const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
        const dot = ox * hx + oz * hz;
        if (dot > best) { best = dot; next = { o, out }; }
      }
      if (!next) return { x: node.x, z: node.z, dx: hx, dz: hz };
      e = next.o; fwd = next.out; along = fwd ? 0 : e.length;
    }
    return null;
  }

  /** The path from a car's position via the junction ahead. See pathFromPosition. */
  _pathAhead(x, z, dirX, dirZ, goalId, laneOffset, speedCap, corner = 9, opts = null) {
    const snap = this.nearestEdge(x, z);
    if (!snap) return [];
    const e = snap.edge;

    const dir = this.edgeDirection(e, snap.along, { x: 0, z: 1 });
    const forward = (dir.x * dirX + dir.z * dirZ) >= 0;
    const aheadId = forward ? e.b : e.a;

    // Lead-in: follow the current carriageway to the junction ahead.
    const endAlong = forward ? e.length : 0;
    const sgn = forward ? 1 : -1;
    const off = this._midSteep && this.steepRoad(e) ? 0 : laneOffset === 0 ? 0 : Math.min(laneOffset, e.width * 0.5 - 1.6);
    // From a little way behind the car, not from the car. roundCorners keeps
    // a fillet under half the distance to the points either side of it, and the
    // first point was the car itself -- so as a unit closed on a junction and
    // re-planned, every new route turned tighter than the last: 4-6 m of radius
    // by the time it was there, whatever the corner setting, and the unit took
    // it at a crawl. Starting LEAD_BACK metres back along its own road keeps the
    // corner the same shape however late the route is drawn; the driver picks
    // the route up from wherever the car is (Driver._trackPath).
    // Goes with the driver's route clause, and `window.__routeArc = false`
    // turns both off.
    const back = OLD_CORNERS() || (typeof window !== 'undefined' && window.__routeArc === false)
      ? 0 : ((typeof window !== 'undefined' && window.__leadBack) || LEAD_BACK);
    const startAlong = forward ? Math.max(0, snap.along - back) : Math.min(e.length, snap.along + back);
    const span = Math.abs(endAlong - startAlong);
    const steps = Math.max(1, Math.ceil(span / 8));
    const lead = [];
    for (let i = 0; i <= steps; i++) {
      const s = startAlong + (endAlong - startAlong) * (i / steps);
      const p = this.pointAt(e, s);
      const tx = p.tx * sgn, tz = p.tz * sgn;
      lead.push({
        x: p.x + -tz * off * DRIVE_SIDE,
        z: p.z + tx * off * DRIVE_SIDE,
        speed: e.speed, edge: e,
      });
    }

    // `opts.tail`: on past the goal, part way along a road (pathToPoint), rounded with the rest as one line.
    const tail = opts && opts.tail;
    const asOne = (pts) => resample(roundCorners(simplify(pts, SIMPLIFY_TOL()), corner), 14);
    if (aheadId === goalId) return tail ? asOne(lead.concat(this._tailPoints(goalId, tail, laneOffset).slice(1))) : lead;
    // A car that never turns round may not go to the junction ahead and
    // straight back down this road either.
    const route = this.route(aheadId, goalId, speedCap, opts && opts.noUTurn ? { ...opts, noBack: e.id } : opts);
    if (!route || route.length < 2) return lead;
    if (OLD_CORNERS()) {
      const tail = this.pathToPoints(route, laneOffset, true, corner);
      // The tail's first point duplicates the lead's last.
      return lead.concat(tail.slice(1));
    }
    // Rounded as one path, not as two joined at the junction. The tail used to
    // be rounded on its own and then appended -- and its first point *is* the
    // junction ahead, which a fillet can never touch, because roundCorners only
    // rounds points with a neighbour on each side. Police re-plan every second
    // or so, so the junction ahead was the join every time, and every junction
    // they ever arrived at was a right angle: "I'll come to a junction, and
    // they'll do 90 degrees, instead of just kind of cutting the corner off."
    // Traced: the car sped up to 79 km/h into it with nothing on the path to
    // slow for, braked at 9 m, turned on full lock at an 8 m radius and ran
    // out onto the grass.
    const tailRaw = this._rawPathPoints(route, laneOffset);
    if (tail) tailRaw.push(...this._tailPoints(goalId, tail, laneOffset).slice(1));
    return asOne(lead.concat(tailRaw.slice(1)));
  }

  /**
   * The junction a car at (x, z) travelling in (dirX, dirZ) is heading toward.
   *
   * Routes must start here rather than at the nearest node, which is usually
   * the junction just *behind* the car. Starting behind makes the first
   * waypoint point backwards, and the driver responds by trying to turn round
   * in the middle of the road.
   */
  nodeAhead(x, z, dirX, dirZ) {
    const snap = this.nearestEdge(x, z);
    if (!snap) return this.nearestNode(x, z);
    const d = this.edgeDirection(snap.edge, snap.along, { x: 0, z: 1 });
    const forward = d.x * dirX + d.z * dirZ;
    const id = forward >= 0 ? snap.edge.b : snap.edge.a;
    const node = this.nodes[id];
    return node && node.edges.length ? node : this.nearestNode(x, z);
  }

  // ---------------------------------------------------------------- routing

  /**
   * Shortest-time route between two nodes. Returns an array of node ids, or
   * null. `speedCap` lets a slow unit plan realistically.
   */
  /** Coming to a jump the way it goes: turning round on the motorway for one, units stood across it. */
  _facing(e, prevId, curId, opts) {
    const p = e.points[0], q = e.points[1], n = this.nodes[curId];
    let dx, dz;
    if (prevId !== -1 && prevId !== undefined) { dx = n.x - this.nodes[prevId].x; dz = n.z - this.nodes[prevId].z; } else if (opts.head) { dx = opts.head.x; dz = opts.head.z; } else return false;
    const l = Math.hypot(dx, dz) * Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return (dx * (q.x - p.x) + dz * (q.z - p.z)) / l > 0.5;
  }

  route(startId, goalId, speedCap = Infinity, opts = null) {
    // Cuts are opt in. Everything that routed before this existed -- patrols,
    // roadblocks, responding units -- keeps to the roads, because a patrol car
    // threading somebody's garden looks like a bug whatever it saves.
    const cuts = !!(opts && opts.cuts);
    const minWidth = (opts && opts.minWidth) || 0;
    const noBack = opts && opts.noBack !== undefined ? opts.noBack : -1;
    // opts.weight(edge, the node it is driven from): a multiplier on what each road costs, 1 or more (the daily challenge's own
    // preferences, so that its routes are not always the quickest way: daily.js, pickRoute).
    const weight = (opts && opts.weight) || null;
    if (startId === goalId) return [startId];
    const N = this.nodes.length;
    const stamp = ++this._stamp;
    const g = this._gScore, f = this._fScore, from = this._cameFrom, seen = this._visitStamp;

    const goal = this.nodes[goalId];
    const h = (n) => dist2(n.x, n.z, goal.x, goal.z) / 40;

    // A binary heap keyed on fScore. Small enough that an array heap is fine.
    const heap = [startId];
    seen[startId] = stamp;
    g[startId] = 0;
    f[startId] = h(this.nodes[startId]);
    from[startId] = -1;
    const closed = new Set();

    const push = (id) => {
      heap.push(id);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (f[heap[p]] <= f[heap[i]]) break;
        const t = heap[p]; heap[p] = heap[i]; heap[i] = t;
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l;
          if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r;
          if (m === i) break;
          const t = heap[m]; heap[m] = heap[i]; heap[i] = t;
          i = m;
        }
      }
      return top;
    };

    let guard = 0;
    while (heap.length && guard++ < N * 4) {
      const cur = pop();
      if (cur === goalId) {
        const path = [cur];
        let c = cur;
        while (from[c] !== -1) { c = from[c]; path.push(c); }
        return path.reverse();
      }
      if (closed.has(cur)) continue;
      closed.add(cur);

      for (const eid of this.nodes[cur].edges) {
        const e = this.edges[eid];
        // Off the edge of a raised road (world/jumps.js): one way, and only who asks.
        if (e.jump) { if (!(opts && opts.jumps) || e.a !== cur || !this._facing(e, from[cur], cur, opts)) continue; } else if (e.cut && (!cuts || !this.cutsEnabled || e.width < minWidth)) continue;
        // Not straight back down the road it is leaving (opts.noBack: the
        // traffic, which never turns round).
        if (noBack === eid) continue;
        const nxt = this.other(e, cur);
        if (closed.has(nxt)) continue;
        // A cut costs its length at its own slow speed *and* a flat charge on top,
        // because taking one is not merely slow -- it is threading a gap between
        // two buildings at chase speed, and the scrapes are real. Without the
        // charge the router took marginal ones for small savings and the road rig
        // went from 14 contacts to 23 at a 150 km/h ghost for no gain in distance.
        // With it, a cut has to be worth taking before it is taken.
        const cost = (e.length / Math.min(e.speed, speedCap) + (e.cut && !e.jump ? CUT_PENALTY : e.jump ? 3 : 0)) * (weight ? weight(e, cur) : 1);
        const tentative = g[cur] + cost;
        if (seen[nxt] !== stamp || tentative < g[nxt]) {
          seen[nxt] = stamp;
          g[nxt] = tentative;
          f[nxt] = tentative + h(this.nodes[nxt]);
          from[nxt] = cur;
          push(nxt);
        }
      }
    }
    return null;
  }

  /** Estimated seconds to drive a route, at a fraction of the posted speed. */
  routeTime(path, speedFactor = 1) {
    if (!path || path.length < 2) return 0;
    let t = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const e = this.edgeBetween(path[i], path[i + 1]);
      if (e) t += e.length / (e.speed * speedFactor);
    }
    return t;
  }

  edgeBetween(aId, bId) {
    for (const eid of this.nodes[aId].edges) {
      const e = this.edges[eid];
      if (e.a === bId || e.b === bId) return e;
    }
    return null;
  }

  /**
   * Where could the target plausibly be in the next `horizon` seconds?
   *
   * A time-limited Dijkstra from the target's position, but biased: the first
   * step must continue roughly in the direction they are already travelling,
   * because a car at 130 km/h is not about to make a U-turn. Returns a Map of
   * nodeId -> { eta, viaNode } which the dispatcher turns into intercepts.
   */
  reachable(fromX, fromZ, dirX, dirZ, horizon = 22, speedFactor = 0.85, fromY = undefined) {
    const snap = this.nearestEdgeTo({ x: fromX, y: fromY, z: fromZ });
    const result = new Map();
    if (!snap) return result;

    const e = snap.edge;
    const dirTo = { x: 0, z: 0 };
    this.edgeDirection(e, snap.along, dirTo);
    // Which end of this edge are they heading toward?
    const forwardDot = dirTo.x * dirX + dirTo.z * dirZ;
    const aheadNode = forwardDot >= 0 ? e.b : e.a;
    const behindNode = forwardDot >= 0 ? e.a : e.b;

    const distAhead = forwardDot >= 0 ? e.length - snap.along : snap.along;
    const speed = e.speed * speedFactor;

    const open = [];
    const seed = (id, eta, via) => {
      if (eta > horizon) return;
      const prev = result.get(id);
      if (!prev || eta < prev.eta) {
        result.set(id, { eta, viaNode: via });
        open.push({ id, eta });
      }
    };

    seed(aheadNode, distAhead / speed, -1);
    // A doubling-back penalty rather than a hard ban -- handbrake turns happen.
    seed(behindNode, (e.length - distAhead) / speed + 6.5, -1);

    let guard = 0;
    while (open.length && guard++ < 4000) {
      // Small frontier; a linear scan beats heap bookkeeping here.
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].eta < open[bi].eta) bi = i;
      const cur = open.splice(bi, 1)[0];
      const rec = result.get(cur.id);
      if (!rec || cur.eta > rec.eta + 1e-6) continue;

      for (const eid of this.nodes[cur.id].edges) {
        const edge = this.edges[eid];
        const nxt = this.other(edge, cur.id);
        const eta = cur.eta + edge.length / (edge.speed * speedFactor);
        if (eta > horizon) continue;
        const prev = result.get(nxt);
        if (!prev || eta < prev.eta - 1e-6) {
          result.set(nxt, { eta, viaNode: cur.id });
          open.push({ id: nxt, eta });
        }
      }
    }
    return result;
  }

  /**
   * Unit direction a car leaves `nodeId` in along `edge`, measured over the
   * first dozen metres so a fillet's short segments do not decide it.
   * Arriving at the node along the same edge is the opposite direction.
   */
  leaveDirection(edge, nodeId) {
    if (!this._leaveCache) this._leaveCache = new Map();
    const key = edge.id * 2 + (edge.a === nodeId ? 0 : 1);
    let d = this._leaveCache.get(key);
    if (!d) {
      const n = this.nodes[nodeId];
      const span = Math.min(12, edge.length);
      const p = this.pointAt(edge, edge.a === nodeId ? span : edge.length - span);
      const dx = p.x - n.x, dz = p.z - n.z;
      const l = Math.hypot(dx, dz) || 1;
      d = { x: dx / l, z: dz / l };
      this._leaveCache.set(key, d);
    }
    return d;
  }

  /**
   * Where is this car likely to be in the next `horizon` seconds?
   *
   * `reachable` answers where it *could* be, and treats every junction as
   * equally likely and every road as driven at its limit. That is the right
   * question for putting a roadblock somewhere it cannot be avoided, and the
   * wrong one for sending a car to cut someone off: it spread the intercepts
   * over every side street, and at 200 km/h the target was through the
   * junction before the unit that was sent there had arrived.
   *
   * This follows the car's likely choices instead. Every junction splits the
   * probability between the ways on, weighted by how people drive away from
   * the police: straight on far more often than not (`straightShare`, which
   * the dispatcher learns from what this driver actually does), onto a road
   * at least as big as the one they are on in preference to a smaller one, and
   * almost never into a dead end or back the way they came. Time is the car's
   * own speed where that is faster than the road's, less what it would cost
   * to brake for a turn and get back up to speed -- which at motorway speed
   * is several seconds, and is a large part of why fast drivers go straight.
   *
   * Returns Map nodeId -> { eta, prob }: the chance the car passes through the
   * junction within the horizon, and when it would, on its most likely way
   * there.
   */
  predict(fromX, fromZ, dirX, dirZ, speed, straightShare = 0.65, horizon = 24) {
    const out = new Map();
    const snap = this.nearestEdge(fromX, fromZ);
    if (!snap) return out;
    const e = snap.edge;
    const dir = { x: 0, z: 0 };
    this.edgeDirection(e, snap.along, dir);
    const fwd = dir.x * dirX + dir.z * dirZ >= 0;
    const ahead = fwd ? e.b : e.a;
    const behind = fwd ? e.a : e.b;
    const distAhead = fwd ? e.length - snap.along : snap.along;
    const v0 = Math.max(6, speed);
    const share = clamp(straightShare, 0.3, 0.9);
    // Weight of the straight-on option, set so that at an ordinary crossroads
    // -- straight, left, right -- straight on gets `share` of the probability.
    const straightW = (2 * share) / (1 - share);

    // How fast the car covers an edge: its own speed where that is quicker
    // than the road, the road's otherwise.
    const cruise = (edge) => Math.max(edge.speed * 0.88, Math.min(v0, 70));

    // Seconds lost braking for a turn of `cos` (1 = straight on) at speed `v`
    // and getting back up: 8 m/s^2 down, about 5 back up.
    const turnCost = (cos, v) => {
      if (cos > 0.82) return 0;                       // under ~35 degrees
      const deg = Math.acos(clamp(cos, -1, 1)) * 57.3;
      const vt = clamp(27 - deg * 0.19, 8, 22);
      if (v <= vt) return 0;
      return ((v - vt) * (v - vt)) / (2 * v) * (1 / 8 + 1 / 5);
    };

    const add = (id, eta, prob) => {
      const rec = out.get(id);
      if (!rec) out.set(id, { eta, prob: Math.min(1, prob), best: prob });
      else {
        rec.prob = Math.min(1, rec.prob + prob);
        if (prob > rec.best) { rec.best = prob; rec.eta = eta; }
      }
    };

    // States: at a node, having arrived along an edge, with a probability.
    const open = [
      { node: ahead, via: e, eta: distAhead / cruise(e), prob: 0.94, v: v0 },
      // Turning round is possible -- handbrake turns happen -- but rare.
      { node: behind, via: e, eta: (e.length - distAhead) / Math.min(cruise(e), 18) + 5, prob: 0.06, v: 12 },
    ];
    let guard = 0;
    while (open.length && guard++ < 3000) {
      // Most probable first, so the cap keeps the states that matter.
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].prob > open[bi].prob) bi = i;
      const s = open.splice(bi, 1)[0];
      if (s.eta > horizon || s.prob < 0.012) continue;
      add(s.node, s.eta, s.prob);

      const node = this.nodes[s.node];
      const arriving = this.leaveDirection(s.via, s.node);   // points back where it came from
      const options = [];
      let total = 0;
      for (const eid of node.edges) {
        const edge = this.edges[eid];
        if (!edge || edge.dead || edge === s.via) continue;
        if (edge.cut && !(this.cutsEnabled && this.cutsPredict)) continue;
        // Cuts count here, deliberately. Where the car might go is exactly the
        // question a gap between two buildings is an answer to -- predicting only
        // along roads is why units were sent to junctions the car went past 11% of
        // the time. A cut is weighted like any other way out, by how straight on
        // it is; it gets no bonus for being fast because it is not, and the
        // crossing speed comes out of the driver's own pace rather than the
        // edge's, which is right: people do not slow down for these.
        const leave = this.leaveDirection(edge, s.node);
        const cos = -(arriving.x * leave.x + arriving.z * leave.z);
        let w = cos > 0.82 ? straightW : cos > -0.5 ? 1 : 0.35;
        if (edge.speed >= s.via.speed) w *= 1.35;
        const far = this.nodes[this.other(edge, s.node)];
        if (this.roadDegree(far) <= 1) w *= 0.25;         // a dead end
        options.push({ edge, cos, w });
        total += w;
      }
      if (!options.length) continue;
      for (const o of options) {
        const prob = s.prob * (o.w / total);
        if (prob < 0.012) continue;
        const loss = turnCost(o.cos, s.v);
        const vOut = loss > 0 ? Math.min(s.v, cruise(o.edge)) : s.v;
        const eta = s.eta + loss + o.edge.length / cruise(o.edge);
        open.push({ node: this.other(o.edge, s.node), via: o.edge, eta, prob, v: vOut });
      }
    }
    for (const rec of out.values()) delete rec.best;
    return out;
  }

  /**
   * Turn a node path into a drivable polyline, offset into the correct lane.
   * `laneOffset` is in metres from the centreline, positive toward the driving
   * side; passing 0 gives the centreline, which is what a pursuing unit uses
   * when it stops caring about lane discipline.
   */
  /**
   * `corner` is how far back from a junction the turn starts -- the tangent
   * length of the fillet, in metres. It decides the line a car takes through
   * the corner and therefore how fast it may take it: the speed planner reads
   * the radius straight off these points. Nine metres is a car keeping to its
   * lane; a unit allowed to use the width of the road takes a longer one and
   * carries the speed through, the way a driver in a hurry does.
   */
  pathToPoints(path, laneOffset = 0, smooth = true, corner = 9) {
    const raw = this._rawPathPoints(path, laneOffset);
    if (!smooth || raw.length < 3) return raw;
    // Junction corners must be rounded before the points are resampled, or the
    // AI reads a right-angle turn as a 50 m radius sweep, carries motorway
    // speed into it and puts the car through a shop window.
    return resample(roundCorners(OLD_CORNERS() ? raw : simplify(raw, SIMPLIFY_TOL()), corner), 14);
  }

  /**
   * How far over to its side a route runs on `e`. With `opts.midSteep` (a fire engine: Responder), down the middle of a mountain road,
   * where there is no traffic: in its lane the inside of the Carn Road's hairpins is an 11 m bend, and it stopped and backed at each.
   */
  _laneOff(e, laneOffset) {
    if (laneOffset === 0 || e.cut || (this._midSteep && this.steepRoad(e))) return 0;
    return Math.max(0, Math.min(laneOffset, e.width * 0.5 - 1.6));
  }

  _rawPathPoints(path, laneOffset = 0) {
    const out = [];
    if (!path || path.length < 2) return out;

    for (let i = 0; i < path.length - 1; i++) {
      const e = this.edgeBetween(path[i], path[i + 1]);
      if (!e) continue;
      const forward = e.a === path[i];
      const pts = forward ? e.points : e.points.slice().reverse();
      // Down the middle of a cut, and never past the middle of any narrow edge.
      // There is no left-hand side of a gap between two houses, and a three-metre
      // one would otherwise be driven on the wrong side of itself.
      const off = this._laneOff(e, laneOffset);

      for (let j = 0; j < pts.length; j++) {
        if (i > 0 && j === 0) continue;   // avoid duplicating junction points
        const p = pts[j];
        if (off === 0) {
          out.push({ x: p.x, z: p.z, speed: e.speed, edge: e });
        } else {
          const prev = pts[Math.max(0, j - 1)];
          const next = pts[Math.min(pts.length - 1, j + 1)];
          let dx = next.x - prev.x, dz = next.z - prev.z;
          const l = Math.hypot(dx, dz) || 1;
          dx /= l; dz /= l;
          out.push({
            x: p.x + -dz * off * DRIVE_SIDE,
            z: p.z + dx * off * DRIVE_SIDE,
            speed: e.speed,
            edge: e,
          });
        }
      }
    }
    return out;
  }

  /** A road up a mountain: one the map lets climb at 10% or more, not a street in a town on a hill. */
  steepRoad(e) { return (e.maxGrade || 0) >= 0.1 && !e.inTown; }

  /** A road a patrol has any business on: no dirt track, farm track or mountain hairpins, nothing the traffic is kept off. */
  beatRoad(e) { return !e.cut && !e.noTraffic && !e.quarry && e.kind !== 'dirt' && e.kind !== 'track' && !(this.steepRoad(e) && !e.inTown); }
  /** A junction on somebody's beat: two such roads or more, so not the end of one at the foot of a mountain. */
  beatNode(n) { let k = 0; if (!n.quarry) for (const id of n.edges) if (this.beatRoad(this.edges[id])) k++; return k > 1; }

  /** Saltmouth's old town: an alley or a lane a car only just fits down. */
  tightLane(e) { return !!e.inTown && (e.kind === 'alley' || e.width < 6); }

  /** A random node, weighted toward a given road kind. Used to seed patrols. */
  randomNode(rng, kindFilter = null) {
    // Not in the quarry: somewhere to send traffic or a patrol at random is
    // not down a haul road to a dead end.
    const live = this.nodes.filter((n) => n.edges.length > 0 && !n.quarry);
    const pool = kindFilter
      ? live.filter((n) => n.edges.some((i) => this.edges[i].kind === kindFilter))
      : live;
    const src = pool.length ? pool : live;
    return src[Math.floor(rng() * src.length) % src.length];
  }
}
