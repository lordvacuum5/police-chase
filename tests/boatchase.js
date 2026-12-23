// Wanted, in a stolen boat: how long you last, the police boats, the leak, the cars along the shore, and getting ashore.
//   const m = await import('/tests/boatchase.js');  m.start('launch', 3)  then  m.go(20)  (again till done);  m.ashore()
// Runs away from the nearest police boat through open water. window.__oldPoliceBoat / __oldBoatHull / __oldShore / __noLeak: as before.
import { board } from '/tests/boats.js';

export function start(kind = 'launch', stars = 3) {
  const g = window.__game;
  g.paused = true;
  if (g.outcome || g.player.isBoat) g.restart();
  g.boats.reset && g.boats.reset();
  const got = board(kind), p = g.player, m = g.boats.map;
  // Out in open water, clear of the harbour.
  const s = g.boats.spots[0];
  let to = null;
  for (let r = 60; r < 400 && !to; r += 20) for (let a = 0; a < 16 && !to; a++) { const x = s.x + Math.cos(a * 0.393) * r, z = s.z + Math.sin(a * 0.393) * r; if (g.boats._seaSpot(x, z)) to = { x, z }; }
  p.teleport({ x: to.x, y: m.waterAt(to.x, to.z) + 0.4, z: to.z }, s.heading); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  g.heat.value = stars + 0.05;
  window.__bc = { kind, got, stars, t: 0, hits: 0, last: null, leakAt: null, end: null, first: null, max: 0, top: 0, topThem: 0, goal: null, shore: [], wet: 0 };
  return got;
}

export function go(secs = 20) {
  const g = window.__game, p = g.player, S = window.__bc, b = g.boats;
  for (let i = 0; i < secs * 10 && !g.outcome; i++) {
    g.heat.value = Math.max(g.heat.value, S.stars + 0.05);
    if (!S.goal || Math.hypot(S.goal.x - p.position.x, S.goal.z - p.position.z) < 35 || i % 80 === 79) {
      // The furthest from them of a few places to go.
      const f = b.force.filter((q) => !q.v.disabled).map((q) => q.v.position);
      let best = null, bs = -1e9;
      for (let k = 0; k < 8; k++) { const q = b._seaNext(p.position, p.forward.x, p.forward.z); if (!q) continue; const s = Math.min(400, ...f.map((o) => Math.hypot(o.x - q.x, o.z - q.z))); if (s > bs) { bs = s; best = q; } }
      if (best) S.goal = best;
    }
    const w = b.map.waterWay && S.goal ? b.map.waterWay(p.position.x, p.position.z, S.goal.x, S.goal.z) : S.goal || p.position;
    let e = Math.atan2(w.x - p.position.x, w.z - p.position.z) - Math.atan2(p.forward.x, p.forward.z); e = Math.atan2(Math.sin(e), Math.cos(e));
    g.stepHeadless(0.1, { throttle: 1, brake: 0, steer: Math.max(-1, Math.min(1, e * 1.6)), handbrake: 0 });
    S.t += 0.1;
    if (p.lastImpactAt !== S.last && (p.lastImpact || 0) > 2.6) { S.last = p.lastImpactAt; S.hits++; }
    if (S.leakAt === null && p.leakT) S.leakAt = +S.t.toFixed(1);
    if (S.first === null && b.force.length) S.first = +S.t.toFixed(1);
    S.max = Math.max(S.max, b.force.length); S.top = Math.max(S.top, p.speed); for (const q of b.force) S.topThem = Math.max(S.topThem, q.v.speed);
    if (Math.round(S.t * 10) % 100 === 0) {
      const u = g.dispatcher.units.filter((q) => !q.vehicle.disabled), d = u.map((q) => Math.round(q.distanceTo(p.position))).sort((x, y) => x - y);
      S.shore.push(d.slice(0, 3).join('/') + ' wet ' + u.filter((q) => q.vehicle.wet).length + ' of ' + u.length);
    }
  }
  return { kind: S.kind, stars: S.stars, t: +S.t.toFixed(1), outcome: g.outcome, how: g.drowned, damage: +p.damage.toFixed(2), leakAt: S.leakAt, left: p.leakT ? +(30 - p.leakT).toFixed(1) : null, hits: S.hits,
    boats: S.max, firstBoat: S.first, you: +S.top.toFixed(1), them: +S.topThem.toFixed(1), nearestCars: S.shore, errors: g.updateErrors || 0, error: g.updateError ? String(g.updateError.stack || g.updateError).slice(0, 300) : null };
}

/** Holed near the shore: to the nearest land, F, and into a car. */
export function ashore(secs = 40, stars = 2) {
  const g = window.__game, p0 = g.player, b = g.boats;
  p0.damage = 1;
  const roads = b.shoreRoads(), near = roads.map((q) => ({ q, d: Math.hypot(q.x - p0.position.x, q.z - p0.position.z) })).sort((x, y) => x.d - y.d)[0];
  let t = 0, tried = 0, landed = null, asked = null; const seen = [];
  for (; t < secs && g.player === p0 && !g.outcome; t += 0.1) {
    g.heat.value = Math.max(g.heat.value, stars + 0.05);
    const p = p0, can = g.steal._ashore();
    const cs = g.traffic.cars.map((c) => Math.round(Math.hypot(c.v.position.x - p.position.x, c.v.position.z - p.position.z))).sort((x, y) => x - y); if (Math.round(t * 10) % 20 === 0) seen.push(cs.slice(0, 3).join('/') + (can ? 'A' : '') + ' wet' + p.boatWet + ' v' + p.speed.toFixed(1) + ' cop' + Math.round(Math.min(...g.dispatcher.units.map((u) => u.distanceTo(p.position)))));
    if (can && landed === null) landed = +t.toFixed(1);
    let e = Math.atan2(near.q.x - p.position.x, near.q.z - p.position.z) - Math.atan2(p.forward.x, p.forward.z); e = Math.atan2(Math.sin(e), Math.cos(e));
    const stop = can && (p.boatAground > 0 || g.steal.job || g.steal.can);
    if (stop && p.speed < 1.4 && !g.steal.job && g.steal.target()) { if (asked === null) asked = +t.toFixed(1); g.steal.press(); tried++; }
    g.stepHeadless(0.1, stop ? { throttle: 0, brake: p.speed > 1 && !g.steal.job ? 1 : 0.6, steer: 0, handbrake: 0.6 } : { throttle: 0.8, brake: 0, steer: Math.max(-1, Math.min(1, e * 1.6)), handbrake: 0 });
  }
  return { from: Math.round(near.d), landed, asked, tried, seen, in: g.player !== p0 ? g.player.specKey : null, t: +t.toFixed(1), outcome: g.outcome, how: g.drowned, leakT: +(p0.leakT || 0).toFixed(1), errors: g.updateErrors || 0, error: g.updateError ? String(g.updateError.stack || g.updateError).slice(0, 300) : null };
}

/** Along the coast `off` m out, for `secs`: the nearest police cars to you, how many stand in place, how many in the water. */
export function coast(secs = 20, stars = 3, off = 45) {
  const g = window.__game, p = g.player, b = g.boats, m = b.map, S = window.__co && window.__co.g === g ? window.__co : (window.__co = { g, dir: 1, rows: [], t: 0 });
  const dry = (x, z) => { const l = m.waterAt(x, z); return l === null || b.ground(x, z) > l - 1; };
  for (let i = 0; i < secs * 10 && !g.outcome; i++) {
    g.heat.value = Math.max(g.heat.value, stars + 0.05); p.damage = 0;
    // Keep the land on one side: steer off it nearer than `off`, to it further.
    const h = Math.atan2(p.forward.x, p.forward.z); let near = 200, side = 0;
    for (let k = -8; k <= 8; k++) for (let r = 10; r < near; r += 10) { const a = h + k * 0.2; if (dry(p.position.x + Math.sin(a) * r, p.position.z + Math.cos(a) * r)) { near = r; side = k; break; } }
    const st = near < off ? -Math.sign(side || 1) * 0.6 : near > off * 1.8 ? Math.sign(side) * 0.3 : 0;
    g.stepHeadless(0.1, { throttle: 0.6, brake: 0, steer: st, handbrake: 0 }); S.t += 0.1;
    if (Math.round(S.t * 10) % 40 === 0) { const u = g.dispatcher.units.filter((q) => !q.vehicle.disabled), d = u.map((q) => Math.round(q.distanceTo(p.position))).sort((x, y) => x - y); S.rows.push(`land ${near} cars ${d.slice(0, 4).join('/')} stood ${u.filter((q) => q._atMajor).length} wet ${u.filter((q) => q.vehicle.wet).length} of ${u.length}`); }
  }
  return { t: Math.round(S.t), rows: S.rows, outcome: g.outcome, errors: g.updateErrors || 0, error: g.updateError ? String(g.updateError.stack || g.updateError).slice(0, 300) : null };
}
