// Police cars flung sideways off a hill, step by step.
//
// "In the countryside map, police cars do, when they're going up a hill, they do sometimes just almost hit invisible
// barrier and then fly sideways and go flying ... It's in different locations ... not just in that map, it's also in the
// UK map. When you're about to go on the canal ... the river ... that uphill bit ... especially steep hills it happens on."
//
// hillcharge.js and hillwall.js drive a car straight up a slope with nobody steering. This has the real police driver do
// the climbing: a ghost target (the player's car, carried along a path at a set speed, as keepup.js does) goes up a hill
// and one AI police car chases it, steering, cutting, leaving the road as it likes. Every physics step of that police car
// is watched, and a step that changes its velocity more than any tyre or spring could (FLING_*) is an incident:
//
//   ground   only the ground (hill heightfield, the plate) or nothing was touched: the bug
//   object   a tree, a wall, a car: a real thing in the way
//
// For each one: which way it was thrown (sideways / up / back, m/s in that step), what the solver did against what the
// car's own after-step corrections (_rideUpHill, _keelKick, _keepLanding) then did, every contact with its normal next to
// the hill's own surface normal there, the wheels, and whether the car then went flying (off its wheels FLY_AIR s or
// more, or rolled past 60 degrees).
//
// Climbs, on whatever map is loaded:
//   slopes   the steepest open slopes (hillwall.js steepSlopes), each at 0 and +-35 degrees to the fall line
//   roads    the steepest stretch of road there is, each way
//   bridges  Wexbury: up each road bridge's approach onto the deck, each way
//
//   const m = await import('/tests/hillfling.js');
//   m.begin({ kph: 150, kinds: ['slopes', 'roads', 'bridges'], lead: 30 });
//   m.run(20000)            // run climbs for up to 20 s of wall time; call again until it says done
//   m.report()              // window.__fling
//
// Same climbs every time (fixed seeds, no game rng). Reload between settings: see CLAUDE.md.
import { GROUP } from '../src/physics/world.js';
import { steepSlopes } from './hillwall.js';

/** A step that changes the velocity this much is a collision, not a tyre: m/s sideways, m/s upward, m/s lost forward. */
const FLING_SIDE = 2.0, FLING_UP = 3.0, FLING_BACK = 4.0;
/** And a roll or pitch rate change this big in one step, rad/s. */
const FLING_TWIST = 2.5;
/** Then it went flying: this long with no wheel down, s. */
const FLY_AIR = 0.35;

const gname = (m) => Object.entries(GROUP).filter(([, b]) => m & b).map(([k]) => k).join('+') || 'none';
const r2 = (x) => Math.round(x * 100) / 100;
const r1 = (x) => Math.round(x * 10) / 10;

function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** The hill's own surface normal at (x, z): the heightfield the bodywork meets (terrainAt, no kerbs). */
function hillNormal(g, x, z) {
  const T = g.sim.terrainAt || g.sim.heightAt, e = 0.5;
  const gx = (T(x + e, z) - T(x - e, z)) / (2 * e), gz = (T(x, z + e) - T(x, z - e)) / (2 * e);
  const l = Math.hypot(gx, 1, gz);
  return { x: -gx / l, y: 1 / l, z: -gz / l };
}

/** A path as points every 2 m, with the length run along it. */
function resample(pts, step = 2) {
  const out = [{ x: pts[0].x, z: pts[0].z, s: 0 }];
  let s = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 1e-6) continue;
    const n = Math.max(1, Math.ceil(L / step));
    for (let m = 1; m <= n; m++) { const t = m / n; s += L / n; out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s }); }
  }
  return out;
}

/** A route through the road graph along edge `e0` (from its `a` end if `fromA`) and on for `len` m, never back the way it came. */
function walkRoad(g, e0, fromA, len, rnd) {
  const gr = g.graph, pts = [];
  let e = e0, a = fromA, total = 0;
  for (let leg = 0; leg < 12 && total < len; leg++) {
    const line = a ? e.points : e.points.slice().reverse();
    for (let k = pts.length ? 1 : 0; k < line.length; k++) pts.push({ x: line[k].x, z: line[k].z });
    total = resample(pts).at(-1).s;
    const end = gr.nodes[a ? e.b : e.a];
    const next = end.edges.map((id) => gr.edges[id]).filter((x) => x && x !== e && !x.jump);
    if (!next.length) break;
    // The straightest way on: a chase holds its line over a crest.
    const hx = line.at(-1).x - line.at(-2).x, hz = line.at(-1).z - line.at(-2).z, hl = Math.hypot(hx, hz) || 1;
    next.sort((p, q) => {
      const d = (x) => { const l2 = x.a === end.id ? x.points : x.points.slice().reverse(); const dx = l2[1].x - l2[0].x, dz = l2[1].z - l2[0].z; return -(dx * hx + dz * hz) / ((Math.hypot(dx, dz) || 1) * hl); };
      return d(p) - d(q);
    });
    e = next[rnd() < 0.8 ? 0 : Math.floor(rnd() * next.length)];
    a = e.a === end.id;
  }
  return pts;
}

/** Back along the road from where a climb starts (the edge run the other way), so the chase arrives at it at speed. */
function extendBack(g, e, fromA, back) {
  return walkRoad(g, e, !fromA, back, seeded(7));
}

/** Paths: arrays of {x, z} uphill, with a label and where the steep part is (s, metres along). */
function slopeClimbs(g, spots) {
  const out = [];
  for (const a of steepSlopes(g, spots, 91)) {
    for (const deg of [0, 35, -35]) {
      const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
      const ux = a.ux * c - a.uz * s, uz = a.ux * s + a.uz * c;
      out.push({ label: `slope ${Math.round(a.x)},${Math.round(a.z)} ${Math.round(a.s * 100)}% ${deg}deg`, kind: 'slopes',
        pts: [{ x: a.x - ux * 120, z: a.z - uz * 120 }, { x: a.x + ux * 80, z: a.z + uz * 80 }], steepAt: 120 });
    }
  }
  return out;
}

function roadClimbs(g, count) {
  const H = g.sim.heightAt, gr = g.graph, cand = [];
  for (const e of gr.edges) {
    if (!e || e.jump || !e.points || e.points.length < 2) continue;
    const P = resample(e.points);
    if (P.length < 12) continue;
    for (const dir of [1, -1]) {
      const Q = dir > 0 ? P : P.slice().reverse().map((p) => ({ x: p.x, z: p.z, s: P.at(-1).s - p.s }));
      let best = -1, at = 0;
      for (let k = 0; k + 10 < Q.length; k++) {
        const gr2 = (H(Q[k + 10].x, Q[k + 10].z) - H(Q[k].x, Q[k].z)) / (Q[k + 10].s - Q[k].s);
        if (gr2 > best) { best = gr2; at = k; }
      }
      if (best > 0.04) cand.push({ e, dir, grade: best, x: Q[at].x, z: Q[at].z, s: Q[at].s });
    }
  }
  cand.sort((p, q) => q.grade - p.grade);
  const pick = [];
  for (const c of cand) {
    if (pick.length >= count) break;
    if (pick.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 80)) continue;
    pick.push(c);
  }
  const out = [];
  for (const c of pick) {
    const fromA = c.dir > 0;
    const back = extendBack(g, c.e, fromA, 140 + c.s);
    // `back` runs from the edge's start away from it; reversed it arrives at the start.
    const before = back.slice().reverse();
    const ahead = walkRoad(g, c.e, fromA, c.s + 140, seeded(11));
    const pts = before.concat(ahead.slice(1));
    const sAt = resample(before).at(-1).s + c.s;
    out.push({ label: `road ${Math.round(c.x)},${Math.round(c.z)} ${Math.round(c.grade * 100)}%`, kind: 'roads', pts, steepAt: sAt });
  }
  return out;
}

function bridgeClimbs(g) {
  const spans = (g.map && g.map.spans) || (g.world.__map && g.world.__map.spans) || [];
  const gr = g.graph, out = [];
  for (const sp of spans) {
    if (sp.rail) continue;
    // The road over it: the edge that passes nearest the deck's middle.
    let best = null, bd = Infinity;
    for (const e of gr.edges) {
      if (!e || !e.points) continue;
      for (const p of resample(e.points, 4)) { const d = Math.hypot(p.x - sp.x, p.z - sp.z); if (d < bd) { bd = d; best = e; } }
    }
    if (!best || bd > 12) continue;
    for (const fromA of [true, false]) {
      // From 160 m before the bridge's middle to 80 m past it, along the road.
      const line = resample(fromA ? best.points : best.points.slice().reverse());
      let k0 = 0, kd = Infinity;
      line.forEach((p, k) => { const d = Math.hypot(p.x - sp.x, p.z - sp.z); if (d < kd) { kd = d; k0 = k; } });
      const sMid = line[k0].s;
      const back = extendBack(g, best, fromA, 260).slice().reverse();
      const ahead = walkRoad(g, best, fromA, sMid + 120, seeded(13));
      const pts = back.concat(ahead.slice(1));
      const sAt = resample(back).at(-1).s + sMid;
      // On its line and a lane either side of it: the chase is not always down the middle.
      for (const offset of [0, -3, 3]) out.push({ label: `bridge ${Math.round(sp.x)},${Math.round(sp.z)} ${fromA ? 'a' : 'b'} ${offset}`, kind: 'bridges', pts, steepAt: sAt, offset });
    }
  }
  return out;
}

/** Wexbury: across the river and up the far bank, every `every` m along it, square and at 35 degrees. */
function riverClimbs(g, every = 160) {
  const M = g.world.__map, riv = M && M.minimapWater && M.minimapWater.rivers && M.minimapWater.rivers[0];
  if (!riv) return [];
  const P = resample(riv.points, 4), out = [];
  for (let s = every / 2; s < P.at(-1).s - every / 2; s += every) {
    const k = P.findIndex((p) => p.s >= s), a = P[Math.max(0, k - 2)], b = P[Math.min(P.length - 1, k + 2)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / L, nz = (b.x - a.x) / L;
    const c = P[k];
    // Not out by the wall round the map.
    if (M.bounds && Math.max(Math.abs(c.x), Math.abs(c.z)) > M.bounds - 260) continue;
    // Not where a bridge is: that is the bridges' own climb.
    const spans = (M.spans || []);
    if (spans.some((sp) => Math.hypot(sp.x - c.x, sp.z - c.z) < 60)) continue;
    for (const side of [1, -1]) {
      for (const deg of [0, 35]) {
        const t = (deg * Math.PI) / 180, ux = (nx * Math.cos(t) - nz * Math.sin(t)) * side, uz = (nx * Math.sin(t) + nz * Math.cos(t)) * side;
        out.push({ label: `river ${Math.round(c.x)},${Math.round(c.z)} ${side > 0 ? 'n' : 's'} ${deg}deg`, kind: 'river',
          pts: [{ x: c.x - ux * 150, z: c.z - uz * 150 }, { x: c.x + ux * 100, z: c.z + uz * 100 }], steepAt: 165 });
      }
    }
  }
  return out;
}

/** The path cut to start `before` m ahead of the steep part and end `after` m past it. */
function window_(c, before, after) {
  const P = resample(c.pts);
  const s0 = Math.max(0, c.steepAt - before), s1 = Math.min(P.at(-1).s, c.steepAt + after);
  return P.filter((p) => p.s >= s0 && p.s <= s1).map((p) => ({ x: p.x, z: p.z, s: p.s - s0 }));
}

function contactsOf(g, v) {
  const out = [];
  for (const c of v.keel ? [v.collider, v.keel] : [v.collider]) {
    g.world.contactPairsWith(c, (o) => {
      if (o === v.collider || o === v.keel) return;
      g.world.contactPair(c, o, (m, flipped) => {
        const n = m.numContacts();
        if (!n) return;
        let depth = 0;
        for (let i = 0; i < n; i++) depth = Math.min(depth, m.contactDist(i));
        const nn = m.normal();
        // Rapier's normal points from the first collider to the second; the push on the car is the other way.
        const sgn = flipped ? 1 : -1;
        const push = { x: nn.x * sgn, y: nn.y * sgn, z: nn.z * sgn };
        let pt = null;
        if (m.numSolverContacts && m.numSolverContacts() > 0) { const q = m.solverContactPoint(0); pt = { x: q.x, y: q.y, z: q.z }; }
        const grp = (o.collisionGroups() >>> 16) & 0xFFFF;
        // Which thing: its shape and where it is, to find it again (a trimesh is a bridge's parapet or a ramp).
        let shape = null;
        try {
          const t = o.translation(), sh = o.shape;
          shape = { type: sh.type, at: [Math.round(t.x), Math.round(t.y * 10) / 10, Math.round(t.z)] };
          if (sh.halfExtents) shape.half = [r1(sh.halfExtents.x), r1(sh.halfExtents.y), r1(sh.halfExtents.z)];
        } catch (e) { /* no shape */ }
        out.push({ on: c === v.keel ? 'keel' : 'body', what: o.__vehicle ? 'CAR' : gname(grp), n, depth: r2(depth), push: { x: r2(push.x), y: r2(push.y), z: r2(push.z) }, pt, shape });
      });
    });
  }
  return out;
}

const groundOnly = (cs) => cs.every((c) => /HILL|TERRAIN/.test(c.what) && c.what !== 'CAR');

export function begin(opts = {}) {
  const g = window.__game;
  const o = Object.assign({ kph: 150, kinds: ['slopes', 'roads', 'bridges', 'river'], lead: 30, spots: 16, roads: 12, kind: 'interceptor', seconds: 9 }, opts);
  g.paused = true;
  if (!g.__idleHold) g.__idleHold = setInterval(() => { if (g.idleCam) g.idleCam.lastInput = performance.now(); }, 500);
  const climbs = [];
  if (o.kinds.includes('slopes')) climbs.push(...slopeClimbs(g, o.spots));
  if (o.kinds.includes('roads')) climbs.push(...roadClimbs(g, o.roads));
  if (o.kinds.includes('bridges')) climbs.push(...bridgeClimbs(g));
  if (o.kinds.includes('river')) climbs.push(...riverClimbs(g));
  window.__fling = { opts: o, map: g.mapDef.id, climbs: climbs.map((c) => c.label), i: 0, rows: [], incidents: [], done: false, stepsWatched: 0 };
  window.__flingClimbs = climbs;
  return `${climbs.length} climbs on ${g.mapDef.id}: ` + ['slopes', 'roads', 'bridges', 'river'].map((k) => `${k} ${climbs.filter((c) => c.kind === k).length}`).join(', ');
}

function oneClimb(c, o) {
  const g = window.__game, F = window.__fling;
  const { SKILL, ROLE, Officer } = window.__modules;
  g.onBusted = () => { g.outcome = null; g.heat.bustTimer = 0; };
  g.onEscaped = () => { g.outcome = null; };
  for (const u of g.dispatcher.units.slice()) if (!u.human) g.despawnPolice(u);
  if (g.traffic && g.traffic.clear) g.traffic.clear();
  g.heat.value = 0;
  const path = window_(c, 150, 90);
  if (path.length < 10) return { label: c.label, skipped: 'short' };
  const speed = o.kph / 3.6, p = g.player;
  p.repair();
  const gy = (x, z) => g.groundAt(x, z);
  const at = (s) => {
    let k = 0;
    while (k < path.length - 2 && path[k + 1].s < s) k++;
    const a = path[k], b = path[k + 1], L = (b.s - a.s) || 1, t = Math.max(0, Math.min(1, (s - a.s) / L));
    const hx = (b.x - a.x) / L, hz = (b.z - a.z) / L, off = c.offset || 0;
    return { x: a.x + (b.x - a.x) * t + hz * off, z: a.z + (b.z - a.z) * t - hx * off, hx, hz };
  };
  // The unit starts at the start, the ghost `lead` m on.
  const s0 = at(0);
  const car = g.createVehicle(o.kind, o.kind, { x: s0.x, y: gy(s0.x, s0.z) + 0.95, z: s0.z }, Math.atan2(s0.hx, s0.hz), { police: true });
  if (!car) return { label: c.label, skipped: 'no car' };
  const off = new Officer(g, car, { skill: SKILL.pursuit, kind: o.kind });
  off.setRole(ROLE.PURSUE);
  off.driver.allowOffRoad = true;
  car.assist.shielded = false;
  car.setVelocity({ x: s0.hx * speed, y: 0, z: s0.hz * speed });
  car._readState();
  // Watch it: before the solver, after it, after the car's own corrections.
  const v = car, ow = g.world.step.bind(g.world);
  let pre = null, raw = null;
  g.world.step = (...a) => {
    const lv = v.body.linvel(), av = v.body.angvel();
    pre = { x: lv.x, y: lv.y, z: lv.z, ax: av.x, ay: av.y, az: av.z };
    ow(...a);
    const l2 = v.body.linvel();
    raw = { x: l2.x, y: l2.y, z: l2.z };
  };
  const op = Object.getPrototypeOf(v).postStep;
  const res = { label: c.label, kind: c.kind, incidents: 0, ground: 0, object: 0, flew: 0, rolled: 0, half: 0, maxKph: 0, steps: 0 };
  let cool = 0, follow = null;
  const hist = [];
  v.postStep = function (dt) {
    op.call(this, dt);
    if (!pre) return;
    F.stepsWatched++;
    res.steps++;
    const lv = v.body.linvel(), av = v.body.angvel();
    const hs0 = Math.hypot(pre.x, pre.z);
    res.maxKph = Math.max(res.maxKph, Math.round(Math.hypot(lv.x, lv.z) * 3.6));
    const ux = hs0 > 0.1 ? pre.x / hs0 : 0, uz = hs0 > 0.1 ? pre.z / hs0 : 0;
    const dx = lv.x - pre.x, dz = lv.z - pre.z;
    const fwd = dx * ux + dz * uz, side = -dx * uz + dz * ux, up = lv.y - pre.y;
    const rdx = raw.x - pre.x, rdz = raw.z - pre.z;
    const rawSide = -rdx * uz + rdz * ux, rawUp = raw.y - pre.y, rawFwd = rdx * ux + rdz * uz;
    // Roll and pitch rate change, in the car's own frame (yaw left out: spins are another rig's).
    const dax = av.x - pre.ax, day = av.y - pre.ay, daz = av.z - pre.az;
    const f = v.forward, l = v.left;
    const dRoll = dax * f.x + day * f.y + daz * f.z, dPitch = dax * l.x + day * l.y + daz * l.z;
    const T = g.sim.heightAt;
    const above = v.position.y - T(v.position.x, v.position.z);
    hist.push({ side: r1(side), up: r1(up), fwd: r1(fwd), w: v.grounded, above: r2(above), half: !!v._half });
    if (hist.length > 12) hist.shift();
    if (follow) {
      follow.t += dt;
      if (v.grounded === 0) follow.air += dt; else follow.air = 0;
      follow.maxAir = Math.max(follow.maxAir, follow.air);
      follow.maxAbove = Math.max(follow.maxAbove, above);
      follow.minUp = Math.min(follow.minUp, v.up.y);
      if (follow.t > 2) {
        const e = follow.e;
        e.flew = follow.maxAir >= FLY_AIR;
        e.rolled = follow.minUp < 0.5;
        e.after = { air: r2(follow.maxAir), above: r2(follow.maxAbove), minUp: r2(follow.minUp) };
        if (e.flew && e.cls === 'ground') res.flew++;
        if (e.rolled && e.cls === 'ground') res.rolled++;
        follow = null;
      }
    }
    if (cool > 0) { cool -= dt; return; }
    if (hs0 < 10) return;
    const hit = Math.abs(side) > FLING_SIDE || up > FLING_UP || fwd < -FLING_BACK || Math.abs(dRoll) > FLING_TWIST || Math.abs(dPitch) > FLING_TWIST;
    if (!hit) return;
    cool = 0.5;
    const cs = contactsOf(g, v);
    const cls = groundOnly(cs) ? 'ground' : 'object';
    const nH = hillNormal(g, v.position.x, v.position.z);
    // How far each ground contact's push is from the hill's own normal there, degrees: a face is near 0; an edge caught is not.
    for (const k of cs) {
      if (!/HILL|TERRAIN/.test(k.what)) continue;
      const nh = k.pt ? hillNormal(g, k.pt.x, k.pt.z) : nH;
      k.offFace = Math.round(Math.acos(Math.max(-1, Math.min(1, k.push.x * nh.x + k.push.y * nh.y + k.push.z * nh.z))) * 57.3);
    }
    const sl = hillNormal(g, v.position.x, v.position.z);
    const e = {
      climb: c.label, cls, kph: Math.round(hs0 * 3.6),
      side: r1(side), up: r1(up), fwd: r1(fwd), roll: r1(dRoll), pitch: r1(dPitch),
      solver: { side: r1(rawSide), up: r1(rawUp), fwd: r1(rawFwd) },
      contacts: cs.map((k) => `${k.on}:${k.what} n${k.n} d${k.depth} push(${k.push.x},${k.push.y},${k.push.z})${k.offFace !== undefined ? ' off' + k.offFace : ''}`),
      things: cs.filter((k) => !/HILL|TERRAIN/.test(k.what)).map((k) => k.shape),
      wheels: v.wheels.map((w) => (w.grounded ? r2(w.compression / v.spec.suspension.travel) : '-')).join(' '),
      upY: r2(v.up.y), above: r2(above), slope: Math.round(Math.hypot(sl.x, sl.z) / sl.y * 100),
      half: !!v._half, at: [Math.round(v.position.x), Math.round(v.position.z)], hist: hist.slice(0, -1).slice(-6),
      surf: g.sim.surfaceAt ? g.sim.surfaceAt(v.position.x, v.position.z) : null,
    };
    res.incidents++;
    res[cls]++;
    if (e.half) res.half++;
    F.incidents.push(e);
    follow = { e, t: 0, air: 0, maxAir: 0, maxAbove: above, minUp: v.up.y };
  };
  let s = o.lead;
  const n = Math.round(Math.min(o.seconds, (path.at(-1).s - o.lead) / speed) * 60);
  try {
    for (let i = 0; i < n; i++) {
      s += speed / 60;
      const q = at(s);
      const head = Math.atan2(q.hx, q.hz);
      p.teleport({ x: q.x, y: 0.9 + gy(q.x, q.z), z: q.z }, head);
      p.setVelocity({ x: q.hx * speed, y: 0, z: q.hz * speed });
      p._readState();
      g.heat.value = 5;
      const k = g.dispatcher.knowledge;
      k.seen = true;
      k.position.copy(p.position);
      k.velocity.set(q.hx * speed, 0, q.hz * speed);
      k.confidence = 1;
      // Taken off the map by the game (fallen through, drowned): its colliders are gone, and touching them panics Rapier.
      if (!g.vehicles.includes(v)) { res.removed = true; break; }
      off.update(1 / 60, p);
      g.stepHeadless(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
      if (v.disabled) break;
    }
  } finally {
    g.world.step = ow;
    delete v.postStep;
    // Through despawnPolice, as keepup.js: the callsign goes back in the pool.
    if (g.vehicles.includes(v)) { try { g.despawnPolice(off); } catch (e) { /* gone */ } }
  }
  return res;
}

export function run(ms = 20000) {
  const F = window.__fling, climbs = window.__flingClimbs;
  if (!F) return 'begin first';
  const t0 = performance.now();
  // One police car and nobody else: the force's own spawns and roadblocks off while the rig runs.
  const g = window.__game, d = g.dispatcher;
  // The dispatcher not run at all: it has a dozen ways to add a unit (cut-offs, blocks, rhinos), and a unit it adds
  // between two climbs is despawned by the next one under its feet -- Rapier's "unreachable".
  const keep = { roster: d._manageRoster, near: g.spawnPoliceNear, point: g.spawnPoliceNearPoint, update: d.update };
  d._manageRoster = () => {};
  d.update = () => {};
  g.spawnPoliceNear = () => null;
  g.spawnPoliceNearPoint = () => null;
  try {
    while (F.i < climbs.length && performance.now() - t0 < ms) {
      let r;
      try { r = oneClimb(climbs[F.i], F.opts); } catch (e) { r = { label: climbs[F.i].label, skipped: 'EX ' + e.message, stack: (e.stack || '').slice(0, 900) }; }
      F.rows.push(r);
      F.i++;
    }
  } finally {
    delete d._manageRoster;
    delete d.update;
    delete g.spawnPoliceNear;
    delete g.spawnPoliceNearPoint;
    if (d._manageRoster !== keep.roster) d._manageRoster = keep.roster;
  }
  F.done = F.i >= climbs.length;
  return `${F.i}/${climbs.length}` + (F.done ? ' done' : '');
}

export function report(full = false) {
  const F = window.__fling;
  if (!F) return 'nothing';
  const rows = F.rows.filter((r) => !r.skipped);
  const by = {};
  for (const r of rows) {
    const b = by[r.kind] || (by[r.kind] = { climbs: 0, flung: 0, ground: 0, object: 0, flew: 0, rolled: 0, half: 0 });
    b.climbs++;
    if (r.ground) b.flung++;
    if (r.removed) b.removed = (b.removed || 0) + 1;
    b.ground += r.ground; b.object += r.object; b.flew += r.flew; b.rolled += r.rolled; b.half += r.half;
  }
  const out = [`${F.map} ${F.opts.kind} at ${F.opts.kph} km/h, lead ${F.opts.lead} m: ${rows.length} climbs (${F.rows.length - rows.length} skipped), ${F.stepsWatched} steps`];
  for (const [k, b] of Object.entries(by)) out.push(`  ${k}: climbs ${b.climbs}, with a ground fling ${b.flung}; ground ${b.ground} (flew ${b.flew}, rolled ${b.rolled}), object ${b.object}, half-rate ${b.half}, taken off ${b.removed || 0}`);
  const gi = F.incidents.filter((e) => e.cls === 'ground');
  // Which way the ground pushed: off the hill's face by more than 45 degrees is an edge or a side, not the slope.
  const edge = gi.filter((e) => e.contacts.some((c) => { const m = / off(\d+)/.exec(c); return m && +m[1] > 45; })).length;
  const side = gi.filter((e) => Math.abs(e.side) > FLING_SIDE).length, up = gi.filter((e) => e.up > FLING_UP).length;
  const twist = gi.filter((e) => Math.abs(e.roll) > FLING_TWIST || Math.abs(e.pitch) > FLING_TWIST).length;
  const sideSolver = gi.filter((e) => Math.abs(e.solver.side) > FLING_SIDE).length, upSolver = gi.filter((e) => e.solver.up > FLING_UP).length;
  out.push(`  ground: thrown sideways ${side} (by the solver ${sideSolver}), up ${up} (by the solver ${upSolver}), twisted ${twist}; a contact more than 45 deg off the hill's face ${edge}`);
  // The player's words, counted: a wall that is not there (the solver took over 8 m/s on in one step, the ground alone),
  // then thrown sideways (over FLING_SIDE across, after the car's own corrections).
  const wall = gi.filter((e) => e.solver.fwd < -8);
  const climbsWith = new Set(gi.filter((e) => e.solver.fwd < -8 || Math.abs(e.side) > FLING_SIDE).map((e) => e.climb)).size;
  out.push(`  invisible wall ${wall.length} (then thrown sideways ${wall.filter((e) => Math.abs(e.side) > FLING_SIDE).length}, worst sideways ${Math.max(0, ...gi.map((e) => Math.abs(e.side)))} m/s); climbs with a wall or a sideways throw ${climbsWith} of ${rows.length}`);
  const cnt = {};
  for (const e of gi) for (const c of e.contacts.length ? e.contacts : ['nothing']) { const k = c.split(' ')[0]; cnt[k] = (cnt[k] || 0) + 1; }
  out.push('  ground incidents touching: ' + JSON.stringify(cnt));
  const show = full ? gi : gi.slice().sort((a, b) => Math.hypot(b.side, b.up) - Math.hypot(a.side, a.up)).slice(0, 8);
  for (const e of show) out.push('  ' + JSON.stringify(e));
  window.__flingReport = out.join('\n');
  return window.__flingReport;
}
