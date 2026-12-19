// Police cars on patrol, and sent from one end of the map to the other: do they hold the road?
//
// "Same with the police cars and also the routing system when they're like patrolling with the police cars in the towns and especially on
// the windy roads, they aren't very good."
//
//   const m = await import('/tests/beat.js');
//   m.beat({ at: [[x, z], ...], seconds: 90 })     nobody wanted, the player parked off the road near each place in turn: every patrol there
//   m.trips({ legs: [[[x, z], [x, z]], ...] })     one patrol car set down on the road at the first, given the second to drive to
//   m.chase({ from: [x, z], to: [x, z], kph: 70 })  you carried along the road from one to the other at `kph`, `star` stars, police after you
//   then read window.__beat (window.__beatNow while it runs). Reload between runs.
//
// Per place or trip: car-seconds, km/h, % of time stopped for no reason (no red light, no car in front), off the road (its middle past the
// edge), on the wrong side, knocks, s in reverse, turned round on itself (360 degrees in 20 s within 40 m), and where it went wrong.
export function beat(opts = {}) { window.__beat = null; runBeat(opts).then((r) => { window.__beat = r; }, (e) => { window.__beat = { error: e.stack }; }); return 'started'; }
export function trips(opts = {}) { window.__beat = null; runTrips(opts).then((r) => { window.__beat = r; }, (e) => { window.__beat = { error: e.stack }; }); return 'started'; }

export function chase(opts = {}) { window.__beat = null; runChase(opts).then((r) => { window.__beat = r; }, (e) => { window.__beat = { error: e.stack }; }); return 'started'; }
function setUp(g) {
  g.paused = true; g.fpsTimer = -1e9; g.onBusted = () => { g.outcome = null; };
  g.heat.value = 0;
  if (g.emergency) { g.emergency.nextFire = 1e9; g.emergency._ambientUpdate = () => {}; }
  if (g.planeCrash) g.planeCrash.update = () => {};
  // Or a patrol is sent to a bump, off the dispatcher's list, and is left standing in the road for the next one to hit.
  if (g.crashes) g.crashes.update = () => {};
}
const fresh = () => ({ n: 0, v: 0, stopped: 0, off: 0, wrong: 0, lane: 0, hits: 0, rev: 0, circles: 0, km: 0, bad: [] });
function watch(g, s, cars, u, t) {
  const gr = g.graph, v = u.vehicle, p = v.position;
  let c = cars.get(u);
  if (!c) { c = { still: 0, offFor: 0, hist: [], turned: 0, h: Math.atan2(v.forward.x, v.forward.z), x: p.x, z: p.z, cool: 0, hitAt: v.lastImpactAt }; cars.set(u, c); }
  gr.queryY = p.y - 0.9;
  const ne = gr.nearestEdge(p.x, p.z, 80);
  gr.queryY = null;
  s.n++; s.v += v.speed;
  const hd = Math.atan2(v.forward.x, v.forward.z);
  c.turned += Math.atan2(Math.sin(hd - c.h), Math.cos(hd - c.h)); c.h = hd;
  s.km += Math.hypot(p.x - c.x, p.z - c.z) / 1000; c.x = p.x; c.z = p.z;
  const note = (what) => { if (s.bad.length < 60) s.bad.push([what, u.callsign, Math.round(t), Math.round(p.x), Math.round(p.z), Math.round(p.y), ne && ne.edge.name]); };
  const red = u._signalCap && u._signalCap() < 1;
  const front = u.driver.carInWay(g.vehicles, 14);
  if (v.speed < 1 && !red && !front && !u.driver.heldBy) { s.stopped++; c.still += 0.25; if (c.still === 4) note('stopped'); } else c.still = 0;
  if (v.forwardSpeed < -0.5) s.rev += 0.25;
  if (ne) {
    const e = ne.edge, dir = gr.edgeDirection(e, ne.along, { x: 0, z: 1 }), fwd = dir.x * v.forward.x + dir.z * v.forward.z >= 0 ? 1 : -1;
    const tx = dir.x * fwd, tz = dir.z * fwd, lat = (p.x - ne.x) * -tz + (p.z - ne.z) * tx, half = e.width * 0.5;
    const mid = Math.min(3, half - 1.6) * (window.__driveSide || g.driveSide || 1);
    s.lane += Math.abs(lat - mid);
    if (Math.sign(lat) !== Math.sign(mid) && Math.abs(lat) > 1) s.wrong++;
    if (ne.dist > half + 0.3) { s.off++; c.offFor += 0.25; if (c.offFor === 1) note(`off ${(ne.dist - half).toFixed(1)}`); } else c.offFor = 0;
  }
  if (v.lastImpactAt && v.lastImpactAt !== c.hitAt) { c.hitAt = v.lastImpactAt; if (v.lastImpact > 2.6) { s.hits++; note(`hit ${v.lastImpact.toFixed(1)}`); } }
  c.hist.push([p.x, p.z, c.turned]); if (c.hist.length > 80) c.hist.shift();
  c.cool -= 0.25;
  const o = c.hist[0];
  if (c.cool <= 0 && Math.abs(c.turned - o[2]) > Math.PI * 2 && Math.hypot(p.x - o[0], p.z - o[1]) < 40) { s.circles++; c.cool = 15; note('circle'); }
}
// What is holding it: off its route, m; steering, throttle, brake; the speed limits under 25 m/s; R reversing, T turning round, G making for the road.
const detail = (u) => { const d = u.driver, c = u.vehicle.controls || {}; return [+(d.crossTrack || 0).toFixed(1), +(c.steer || 0).toFixed(2), +(c.throttle || 0).toFixed(1), +(c.brake || 0).toFixed(1), Object.entries(d.caps || {}).filter(([, x]) => typeof x === 'number' && x < 25).map(([k, x]) => k + x.toFixed(0)).join(' '), [d.avoidBias, d.wallBias].map((x) => Math.round((x || 0) * 57)).join('/') + ' r' + [d.roomLeft, d.roomRight].map((x) => (x === undefined ? '-' : Math.round(x * 10) / 10)).join('/'), d.reverseTimer > 0 ? 'R' : d.turnRoundState ? 'T' : u.offRoadFor > 0 ? 'G' : '']; };
const sum = (s) => ({ secs: Math.round(s.n / 4), kmh: Math.round(s.v / Math.max(1, s.n) * 3.6), km: +s.km.toFixed(1), stopped: Math.round(100 * s.stopped / Math.max(1, s.n)), off: +(100 * s.off / Math.max(1, s.n)).toFixed(1), wrong: Math.round(100 * s.wrong / Math.max(1, s.n)), lane: +(s.lane / Math.max(1, s.n)).toFixed(2), hits: s.hits, lost: s.lost || 0, rev: Math.round(s.rev), circles: s.circles, bad: s.bad.map((b) => b.join(' ')) });
async function runBeat({ at, seconds = 90, seed = 1 } = {}) {
  const g = window.__game, gr = g.graph, p = g.player, { ROLE } = window.__modules;
  setUp(g);
  const out = [];
  for (const [x, z] of at) {
    for (const u of g.dispatcher.units.slice()) if (!u.human) g.dispatcher.retire(u);
    if (g.traffic) g.traffic.clear();
    // Parked off the road by it, so no patrol queues behind it all the while.
    let park = null;
    for (let r = 14; r < 60 && !park; r += 6) for (let a = 0; a < 6.2 && !park; a += 0.5) {
      const q = { x: x + Math.sin(a) * r, z: z + Math.cos(a) * r }, ne = gr.nearestEdge(q.x, q.z, 60);
      if (ne && ne.dist > ne.edge.width * 0.5 + 4 && g.sim.surfaceAt(q.x, q.z) === 0 && !(g.world.__map.inWater && g.world.__map.inWater(q.x, q.z, g.groundAt(q.x, q.z)))) park = q;
    }
    park = park || { x: x + 14, z };
    const s = fresh(), cars = new Map(), t0 = g.clock;
    let k = 0;
    while (g.clock - t0 < seconds) {
      g.heat.value = 0;
      if (k % 8 === 0) p.teleport({ x: park.x, y: g.groundAt(park.x, park.z) + 1, z: park.z }, 0);
      p.setVelocity({ x: 0, y: 0, z: 0 });
      g.stepHeadless(0.25, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      if (g.clock - t0 > 4) for (const u of g.dispatcher.units) if (u.role === ROLE.PATROL && !u.human && !u.vehicle.removed && !u.vehicle.isBoat) watch(g, s, cars, u, g.clock - t0);
      if (++k % 8 === 0) { window.__beatNow = { at: [x, z], t: Math.round(g.clock - t0), cars: cars.size, done: out.length }; window.__beatRows = out; await new Promise((f) => setTimeout(f)); }
    }
    out.push({ at: [x, z], cars: cars.size, ...sum(s) });
  }
  return { map: g.mapDef.id, errors: g.updateErrors || 0, rows: out };
}
/** As a patrol asks for a route: on ahead if it can (Officer._beatTo), or whatever there is. */
const go = (u, id) => (u._beatTo && u._beatTo(id)) || u._routeTo(id, 3.0);
async function runTrips({ legs, limit = 240, trace = false } = {}) {
  const g = window.__game, gr = g.graph, { ROLE } = window.__modules;
  setUp(g);
  if (g.traffic) { g.traffic.preset = true; g.traffic.clear(); g.traffic.update = () => {}; }
  const out = [];
  for (const [a, b] of legs) {
    for (const u of g.dispatcher.units.slice()) if (!u.human) g.dispatcher.retire(u);
    for (const v of g.vehicles.slice()) if (v.isPolice && v !== g.player && !v.stationCar) g.removeVehicle(v);
    const sn = gr.nearestEdge(a[0], a[1], 120), to = gr.nearestNode(b[0], b[1]);
    // Facing the way the route sets off.
    const first = gr.pathFromPosition(sn.x, sn.z, 0, 1, to.id, 3.0, Infinity, 0, 9), q = first[Math.min(first.length - 1, 6)] || to;
    const t = gr.edgeDirection(sn.edge, sn.along, { x: 0, z: 1 }), k0 = t.x * (q.x - sn.x) + t.z * (q.z - sn.z) >= 0 ? 1 : -1;
    const u = g.spawnPoliceAt({ x: sn.x, y: g.groundAt(sn.x, sn.z) + 0.9, z: sn.z }, Math.atan2(t.x * k0, t.z * k0), 1);
    if (!u) { out.push({ from: a, to: b, none: true }); continue; }
    g.dispatcher.update = (dt) => { if (!u.vehicle.removed) u.update(dt, null); };
    u.setRole(ROLE.PATROL);
    go(u, to.id); u._beatGoal = to.id;
    // Only the route given: when it is done the trip is.
    const s = fresh(), cars = new Map(), t0 = g.clock, tr = [];
    if (trace) window.__beatTrace = tr;
    let k = 0, done = null;
    while (g.clock - t0 < limit) {
      g.heat.value = 0;
      g.stepHeadless(0.25, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      const v = u.vehicle;
      if (v.removed) break;
      // A route dropped on the way is asked for again, to the same place (a patrol would pick another: Officer._patrol).
      if (!u.driver.hasPath || u.goalNode !== to.id) { s.lost = (s.lost || 0) + 1; if (trace === 'full') tr.push([+(g.clock - t0).toFixed(1), 'lost', u.driver.hasPath ? 'other goal' : 'no path', u.driver.needsRepath ? 'stray' : '']); go(u, to.id); }
      watch(g, s, cars, u, g.clock - t0);
      if (trace) tr.push([+(g.clock - t0).toFixed(1), Math.round(v.position.x), Math.round(v.position.z), Math.round(v.position.y), +v.forwardSpeed.toFixed(1), ...(trace === 'full' ? detail(u) : [])]);
      if (Math.hypot(v.position.x - to.x, v.position.z - to.z) < 45) { done = Math.round(g.clock - t0); break; }
      if (++k % 8 === 0) { window.__beatNow = { from: a, to: b, t: Math.round(g.clock - t0), at: [Math.round(v.position.x), Math.round(v.position.z)], kmh: Math.round(v.speed * 3.6), done: out.length }; window.__beatRows = out; await new Promise((f) => setTimeout(f)); }
    }
    out.push({ from: a, to: b, s: done, ...sum(s), trace: trace ? tr : undefined });
  }
  return { map: g.mapDef.id, errors: g.updateErrors || 0, failed: out.filter((o) => o.s === null).length, rows: out };
}
/** Per second: how far behind the nearest is, how many within 80 m; and of all of them: knocks, falls (down 12 m in 2 s), s off the road, s stopped far from you. */
async function runChase({ from, to, kph = 70, star = 3, seconds = 120, units = 4, grip = 6 } = {}) {
  const g = window.__game, gr = g.graph, p = g.player, d = g.dispatcher;
  setUp(g);
  if (g.traffic) { g.traffic.preset = true; g.traffic.clear(); g.traffic.update = () => {}; }
  if (g.heat._checkBust) g.heat._checkBust = () => {};
  const A = gr.nearestNode(from[0], from[1]), B = gr.nearestNode(to[0], to[1]);
  const pts = gr.pathToPoints(gr.route(A.id, B.id), 0, true), speed = kph / 3.6;
  const L = pts.reduce((s, q, i) => s + (i ? Math.hypot(q.x - pts[i - 1].x, q.z - pts[i - 1].z) : 0), 0);
  // Round the bends as a driver does, not at `kph`: no more than `grip` m/s2 sideways, braking for them at 6.
  const cap = pts.map(() => speed);
  for (let i = 2; i < pts.length - 2; i++) {
    const a = pts[i - 2], b = pts[i], c = pts[i + 2], A2 = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    const R = A2 < 0.01 ? 1e4 : Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(c.x - b.x, c.z - b.z) * Math.hypot(c.x - a.x, c.z - a.z) / (2 * A2);
    cap[i] = Math.min(speed, Math.max(5, Math.sqrt(grip * R)));
  }
  for (let i = pts.length - 2; i >= 0; i--) cap[i] = Math.min(cap[i], Math.sqrt(cap[i + 1] ** 2 + 12 * Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z)));
  let leg = 1, along = 0, done = 0, now = Math.min(speed, 12);
  const cars = new Map(), s = fresh(), gaps = [], rows = [];
  let falls = 0, near = 0, secs = 0;
  const fell = [];
  for (const u of d.units.slice()) if (!u.human) d.retire(u);
  const put = () => {
    let a = pts[leg - 1], b = pts[leg], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    while (along > len && leg < pts.length - 1) { along -= len; leg++; a = pts[leg - 1]; b = pts[leg]; len = Math.hypot(b.x - a.x, b.z - a.z) || 1; }
    const f = Math.min(1, along / len), x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f, hx = (b.x - a.x) / len, hz = (b.z - a.z) / len;
    p.teleport({ x, y: 0.9 + g.groundAt(x, z), z }, Math.atan2(hx, hz));
    p.setVelocity({ x: hx * now, y: 0, z: hz * now }); p._readState(); p.damage = 0; p.disabled = false;
    return { hx, hz };
  };
  const h0 = put();
  for (let i = 0; i < units; i++) {
    const back = pts[0], x = back.x - h0.hx * (16 + i * 9), z = back.z - h0.hz * (16 + i * 9), sn = gr.nearestEdge(x, z, 60);
    const u = g.spawnPoliceAt({ x: sn.x, y: g.groundAt(sn.x, sn.z) + 0.9, z: sn.z }, Math.atan2(h0.hx, h0.hz), star);
    if (u) { d.units.push(u); u.setRole('pursue'); u.vehicle.setVelocity({ x: h0.hx * speed * 0.7, y: 0, z: h0.hz * speed * 0.7 }); }
  }
  g._setWanted(star, false);
  const max = seconds;
  for (let t = 0; t < max && done < L - 30; t++) {
    for (let j = 0; j < 30; j++) {
      now = Math.min(now + 4 / 30, cap[leg] ?? speed, speed); along += now / 30; done += now / 30; put();
      g.heat.value = Math.max(star, Math.min(star + 0.4, g.heat.value)); g.outcome = null; d.markedAt = g.clock;
      g.stepHeadless(1 / 30, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
      if (j % 15 === 7) for (const u of d.units) {
        const v = u.vehicle;
        if (u.human || v.removed || v.isBoat || v.disabled || u.role === 'hold') continue;
        watch(g, s, cars, u, t);
        const c = cars.get(u); c.ys = c.ys || []; c.ys.push(v.position.y);
        c.was = c.was || []; c.was.push([t, u.role, Math.round(v.position.x), Math.round(v.position.z), Math.round(v.position.y), +v.forwardSpeed.toFixed(0), +(u.driver.offEdge || 0).toFixed(0), ...detail(u)].join('|')); if (c.was.length > 18) c.was.shift();
        if (c.ys.length > 4) c.ys.shift();
        if (c.ys.length === 4 && c.ys[0] - c.ys[3] > 12 && !(c.fell > t - 10)) { c.fell = t; falls++; fell.push(c.was.slice()); s.bad.push(['fell', u.callsign, t, Math.round(v.position.x), Math.round(v.position.z)]); }
      }
    }
    const ds = d.units.filter((u) => !u.human && !u.vehicle.removed && !u.vehicle.disabled && !u.vehicle.isBoat && u.role !== 'hold').map((u) => Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z)).sort((a, b) => a - b);
    if (t > 8) { gaps.push(ds.length ? Math.min(400, ds[0]) : 400); near += ds.filter((q) => q < 80).length; secs++; }
    if (t % 5 === 4) rows.push([t + 1, Math.round(p.position.x), Math.round(p.position.z), ds.length, Math.round(ds[0] || -1), ds.filter((q) => q < 80).length].join('/'));
    window.__beatFell = fell;
    window.__beatNow = { t, of: Math.round(max), at: [Math.round(p.position.x), Math.round(p.position.z)], near: Math.round(ds[0] || -1), n: ds.length };
    if (t % 2 === 0) await new Promise((r) => setTimeout(r));
  }
  const r = sum(s);
  return { map: g.mapDef.id, kph, star, secs, behind: Math.round(gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)), in80: +(near / Math.max(1, secs)).toFixed(1), falls, hits: r.hits, off: r.off, stopped: r.stopped, circles: r.circles, carsSeen: cars.size,
    wrecked: g.vehicles.filter((v) => v.isPolice && v.disabled).length, errors: g.updateErrors || 0, bad: r.bad.slice(0, 40), rows: rows.join(' ') };
}
