// The list of 2026-12-23: gentle touches on police cars, the car half known at a fire, false dangerous-driving calls, the station's
// interceptor, a unit answering Control, boats about on the sea.
//   const m = await import('/tests/smallthings.js');  m.touch('side', 1)  m.fire('half')  m.drive(60)  m.station(2)  m.answer()  m.sea(60)
const G = () => window.__game;
const still = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
const err = (g) => (g.updateErrors ? String(g.updateError && (g.updateError.stack || g.updateError)).slice(0, 300) : 0);

function clean(g) {
  const p = g.player;
  g.paused = true;
  g.crashes.reset(); g.heat.reset(); g.known.reset(); g.outcome = null; if (p.repair) p.repair();
  for (const c of g.traffic.cars.slice()) g.traffic._remove(c);
  for (const u of g.dispatcher.units.slice()) g.dispatcher.retire(u);
  p.teleport(g.startPlace.position, g.startPlace.heading); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
}

/** A police car standing (or going at `theirs`) and you into it at `speed` m/s: 'side' (alongside, drifting into it), 'rear', 'push' (up
 * against it, foot down), 'theirs' (you standing, it into you), 'by' (past it, not touching). How long till a star, s, and the knock. */
export function touch(how = 'side', speed = 1, theirs = 0) {
  const g = G(), p = g.player;
  clean(g);
  const u = g.spawnPoliceNear(p.position, 1), v = u.vehicle, h = g.startPlace.heading;
  g.dispatcher.adopt(u);
  for (const o of g.dispatcher.units.slice()) if (o !== u) g.dispatcher.retire(o);
  g.heat.reset();
  const f = p.forward.clone(), r = { x: f.z, z: -f.x };
  const side = how === 'side' || how === 'by', gap = side ? (how === 'by' ? 3.2 : 2.6) : 5.6;
  const d = side ? r : f;
  v.teleport({ x: p.position.x + d.x * gap, y: p.position.y + 0.05, z: p.position.z + d.z * gap }, h);
  u.update = () => { v.setControls(still); };
  const along = side ? 10 : 0;
  p.setVelocity({ x: f.x * along + (how === 'side' ? r.x : f.x) * (how === 'by' || how === 'theirs' ? 0 : speed), y: 0, z: f.z * along + (how === 'side' ? r.z : f.z) * (how === 'by' || how === 'theirs' ? 0 : speed) });
  v.setVelocity(how === 'theirs' ? { x: -f.x * speed, y: 0, z: -f.z * speed } : { x: f.x * (along || theirs), y: 0, z: f.z * (along || theirs) });
  p._readState(); v._readState();
  p.lastImpact = 0; g._lastRamImpact = p.lastImpactAt;
  let at = null, top = 0, hit = null;
  for (let i = 0; i < 180; i++) {
    // Drifted into it, or crept up on it: held at that, as a wheel and a pedal would.
    if (!hit && (how === 'side' || how === 'rear')) { const n = how === 'side' ? r : f, y = p.linvel.y; p.setVelocity({ x: f.x * along + n.x * speed, y, z: f.z * along + n.z * speed }); if (along) v.setVelocity({ x: f.x * along, y: v.linvel.y, z: f.z * along }); }
    if (!hit && how === 'theirs') v.setVelocity({ x: -f.x * speed, y: v.linvel.y, z: -f.z * speed });
    let near = false; g.world.contactPair(p.collider, v.collider, (m) => { if (m.numContacts() > 0) near = true; }); if (near && hit === null) hit = +(i / 60).toFixed(2);
    g.stepHeadless(1 / 60, how === 'push' ? { throttle: 0.25, brake: 0, steer: 0, handbrake: 0 } : how === 'theirs' ? still : { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    top = Math.max(top, p.lastImpact || 0);
    if (at === null && g.heat.value > 0) { at = +(i / 60).toFixed(2); break; }
  }
  return { how, speed, touched: hit, star: at, knock: +top.toFixed(1), err: err(g) };
}

/** A car at a fire (one of its cordon's) and you stopped `gap` m from it, on file: 'full' as you are, 'half' resprayed, 'none' not on file. */
export function fire(what = 'half', gap = 9) {
  const g = G(), p = g.player;
  clean(g);
  const f = p.forward.clone();
  const v = g.createVehicle('patrol', 'patrol', { x: p.position.x + f.x * gap, y: p.position.y + 0.3, z: p.position.z + f.z * gap }, g.startPlace.heading, { police: true, spawn: true });
  if (!v) return 'no room';
  const k = { v, cones: [], state: 'block', scene: {}, said: true };
  g.emergency.cordons = [k];
  const upd = g.emergency._cordonUpdate;
  g.emergency._cordonUpdate = function (dt) { for (const q of this.cordons) if (q.v) this._cordonCar(q, dt); };
  const was = p.paint;
  p.paint = undefined;
  if (what !== 'none') g.known.onFile({ kind: p.specKey, colour: `o${p.ownColour ?? p.specKey}` + (p.looksKey ? `+${p.looksKey}` : '') }, 'chase');
  if (what === 'half') p.paint = 0x123456;
  let handed = null, star = null;
  for (let i = 0; i < 60 && star === null; i++) {
    g.stepHeadless(0.25, still);
    if (handed === null && !k.v) handed = i / 4;
    if (g.heat.value > 0) star = i / 4;
  }
  g.emergency._cordonUpdate = upd; g.emergency.cordons = [];
  p.paint = was;
  const e = err(g);
  clean(g);
  if (!v.removed) { v.removed = true; g.removeVehicle(v); }
  return { what, gap, lookFrom: handed, star, err: e };
}

/** You driven round the roads at pace by a police driver for `secs`: seconds of it that a passing driver could phone in, by each rule. */
export async function drive(secs = 40, pace = 22) {
  const g = G(), p = g.player;
  const { Driver, SKILL } = await import('/src/ai/driver.js');
  if (!window.__dr || window.__dr.g !== g) {
    clean(g);
    window.__dr = { g, d: new Driver(p, SKILL.pursuit), t: 0, was: 0, now: 0, hits: 0, off: 0 };
    g.crashes.witnessed = () => false;
  }
  const s = window.__dr;
  for (let i = 0; i < secs * 30; i++) {
    // Along the roads, straight on at each junction.
    if (!s.d.hasPath || s.d.remaining(80) < 80) {
      const pts = [{ x: p.position.x, z: p.position.z }];
      let x = p.position.x, z = p.position.z, dx = p.forward.x, dz = p.forward.z;
      for (let k = 0; k < 40; k++) { const w = g.graph.walkAhead(x, z, dx, dz, 8); if (!w || Math.hypot(w.x - x, w.z - z) < 1) break; pts.push({ x: w.x, z: w.z }); ({ x, z, dx, dz } = w); }
      if (pts.length > 4) s.d.setPath(pts);
    }
    const c = s.d.hasPath ? s.d.followPath(1 / 30, pace) : still;
    g.heat.reset();
    g.stepHeadless(1 / 30, c);
    s.t += 1 / 30;
    if (p.lastHit && p.lastHit.at !== s.h) { s.h = p.lastHit.at; if (!p.lastHit.ground) s.hits++; }
    window.__oldDanger = true; if (g._recklessApartFromSpeed(p)) s.was += 1 / 30;
    window.__oldDanger = false; if (g._recklessApartFromSpeed(p)) s.now += 1 / 30;
    const W = s.why || (s.why = { slide: 0, off: 0, pave: 0, prop: 0, hit: 0 });
    const W0 = s.whyWas || (s.whyWas = { slide: 0, verge: 0, bump: 0 });
    if (p.isDrifting) W0.slide++; if (p._onLoose() && Math.abs(p.forwardSpeed) > 8) W0.verge++; if (p.lastImpactAt && performance.now() - p.lastImpactAt < 2000 && p.lastImpact > 2) W0.bump++;
    if (g._slideFor >= 0.7) W.slide++; if (g._looseFor >= 1.2) W.off++; if (g._paveFor >= 0.8) W.pave++; if (p.propHitAt !== undefined && g.clock - p.propHitAt < 2.5) W.prop++;
    if (p.lastHit && !p.lastHit.ground && !p.lastHit.edge && performance.now() - p.lastHit.at < 2000) W.hit++;
    if (p.speed < 1) { s.stuck = (s.stuck || 0) + 1 / 30; if (s.stuck > 3) { s.stuck = 0; const e = g.graph.edges.filter((q) => !q.dead && q.length > 80)[Math.floor(Math.random() * 100)], q = g.graph.pointAt(e, e.length / 2); p.teleport({ x: q.x, y: (g.roadY ? g.roadY(q.x, q.z, e) : g.groundAt(q.x, q.z)) + 0.8, z: q.z }, Math.atan2(q.tx, q.tz)); } } else s.stuck = 0;
  }
  return { driven: +s.t.toFixed(0), dangerWas: +s.was.toFixed(1), dangerNow: +s.now.toFixed(1), realHits: s.hits, whyWas: JSON.stringify(s.whyWas), why: JSON.stringify(s.why), speed: +p.speed.toFixed(1), err: err(g) };
}

/** Wanted at `stars` outside the police station: which of its cars have come out after 12 s. */
export function station(stars = 1) {
  const g = G(), p = g.player, sc = g.stationCars || g.station;
  clean(g);
  const s = sc.station.site;
  const q = g.graph.nearestEdge(s.cx, s.cz, 200);
  p.teleport({ x: q.x, y: g.groundAt(q.x, q.z) + 0.8, z: q.z }, 0); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  for (const c of sc.cars) if (!c.v) sc._park(c);
  g.heat.value = stars + 0.05;
  for (let i = 0; i < 48; i++) { g.heat.value = Math.max(g.heat.value, stars + 0.05); g.stepHeadless(0.25, still); g.outcome = null; }
  const r = { stars, out: sc.cars.filter((c) => !c.v).map((c) => c.kind), err: err(g) };
  clean(g);
  return r;
}

/** A search, and Control asking after it: what is said, and how near the unit that answered gets to where it said, m. */
export function answer() {
  const g = G(), p = g.player, c = g.commentary, d = g.dispatcher;
  clean(g);
  g.heat.value = 2.05;
  for (let i = 0; i < 16; i++) g.stepHeadless(0.25, still);
  const said = [], radio = g.radio;
  g.radio = function (t, ...a) { said.push(`${Math.round(g.clock)} ${t}`); return radio.call(this, t, ...a); };
  // Gone: nobody sees you, and it is a while since.
  const D = d.constructor.prototype, vis = d._visibleTo, up = d.knowledge;
  void D; void vis;
  up.position.copy(p.position);
  p.teleport({ x: p.position.x, y: p.position.y + 0.1, z: p.position.z }, g.startPlace.heading);
  const at = p.position.clone();
  const los = Object.getOwnPropertyDescriptor(up, 'seen'); void los;
  let asked = false, to = null, u = null, best = 1e9, there = null;
  const t0 = g.clock;
  // Far out of the way on the other side of the map, so the search stays where it is.
  const e = g.graph.edges.filter((q) => !q.dead && q.length > 60).reduce((b, q) => { const m = g.graph.pointAt(q, 5); const s = Math.hypot(m.x - at.x, m.z - at.z); return s > b.s ? { q, s, m } : b; }, { s: 0 });
  p.teleport({ x: e.m.x, y: g.groundAt(e.m.x, e.m.z) + 0.8, z: e.m.z }, 0); p.setVelocity({ x: 0, y: 0, z: 0 });
  for (let i = 0; i < 4 * 60; i++) {
    g.heat.value = Math.max(g.heat.value, 2.05); g.outcome = null;
    g.stepHeadless(0.25, still);
    if (!asked && c.controlLostCalled) { asked = true; c.searchTimer = -1e9; c.answerIn = 1; }
    if (!u) { u = d.units.find((x) => x._sentTo); if (u) { to = { ...u._sentTo }; to.from = Math.round(Math.hypot(u.position.x - to.x, u.position.z - to.z)); } }
    else { const q = Math.hypot(u.position.x - to.x, u.position.z - to.z); if (q < best) best = q; if (q < 45 && there === null) there = Math.round(g.clock - t0); if (there !== null) break; }
  }
  g.radio = radio;
  const r = { units: d.units.length, said: said.slice(-8), from: to && to.from, nearest: Math.round(best), thereAfter: there, err: err(g) };
  clean(g);
  return r;
}

/** `secs` by the harbour: the boats about, how far each has gone, and the slowest they have been. */
export function sea(secs = 20) {
  const g = G(), b = g.boats;
  if (!window.__sea || window.__sea.g !== g) {
    clean(g);
    const m = b.mouth || (b.map.waterLine && b.map.waterLine[Math.floor(b.map.waterLine.length / 2)]);
    const q = g.graph.nearestEdge(m.x, m.z, 600);
    g.player.teleport({ x: q.x, y: g.groundAt(q.x, q.z) + 0.8, z: q.z }, 0);
    window.__sea = { g, seen: new Map(), ms: 0, n: 0 };
  }
  const S = window.__sea;
  for (let i = 0; i < secs * 4; i++) {
    g.heat.reset(); g.outcome = null;
    const t = performance.now(); g.stepHeadless(0.25, still); S.ms += performance.now() - t; S.n++;
    for (const s of b.sea) {
      const o = S.seen.get(s.v) || { kind: s.v.isBoat, d: 0, slow: 0, t: 0, x: s.v.position.x, z: s.v.position.z, dry: 0 };
      o.d += Math.hypot(s.v.position.x - o.x, s.v.position.z - o.z); o.x = s.v.position.x; o.z = s.v.position.z; o.t += 0.25;
      if (s.v.speed < 1) o.slow += 0.25;
      if ((s.v.boatWet || 0) < 3) o.dry += 0.25;
      S.seen.set(s.v, o);
    }
  }
  return { about: b.sea.length, boats: [...S.seen.values()].map((o) => `${o.kind} ${o.t.toFixed(0)}s ${o.d.toFixed(0)}m slow ${o.slow} dry ${o.dry}`), err: err(g) };
}
