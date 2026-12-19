// A fire engine or an ambulance sent from its station to the other side of the mountain, up the winding road, over the pass: does it
// get there, and how?
//
// "I saw a fire engine try to go up the windy road, because there was a fire ... It came out the fire station. It was just doing
// circles in a bit of empty grass. It had no idea what it was doing. Do a lot of testing, where say the ambulance or the fire engine
// needs to get the other side. So it needs to go up the windy road and then through the tunnel and then the other way again."
//
//   const m = await import('/tests/overmountain.js');  m.start({ kind: 'fireengine', n: 8 })   then read window.__om, window.__omNow
//   kind: 'fireengine' | 'ambulance';  places: [[x, z], ...] or n picked by `seed` from the roads (half the far side of the map from
//   the station, a quarter on the steep roads, a quarter anywhere);  limit s each;  back: also drive home again.
//
// Nobody else about (traffic, police). Per trip: s taken, m of road there, average km/h, s under 2.5 m/s, s more than 3 m off every road,
// circles (turned through 360 degrees within 20 s without getting 40 m away), put back on the road (unstuck), and where the worst of it was.
export function start(opts = {}) {
  window.__om = null; window.__omNow = null;
  run(opts).then((r) => { window.__om = r; }, (e) => { window.__om = { error: e.stack }; });
  return 'started';
}
export function quiet(g) {
  g.paused = true; g.fpsTimer = -1e9; g.onBusted = () => {};
  if (g.traffic) { g.traffic.preset = true; g.traffic.clear(); g.traffic.update = () => {}; }
  for (const u of g.dispatcher.units.slice()) if (!u.human) g.dispatcher.retire(u);
  g.dispatcher.update = () => {};
  if (g.emergency) { g.emergency.nextFire = 1e9; g.emergency._ambientUpdate = () => {}; }
  if (g.planeCrash) g.planeCrash.update = () => {};
  g.heliGrounded = true;
}
export function rng(seed) { let s = seed * 7919 + 13; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; }
export function pickPlaces(g, home, n, seed) {
  const gr = g.graph, r = rng(seed), out = [];
  const ok = gr.edges.filter((e) => e && !e.dead && !e.cut && e.kind !== 'alley' && e.kind !== 'track' && e.width >= 6 && e.length > 30);
  const mid = (e) => gr.pointAt(e, e.length * 0.5);
  const steep = ok.filter((e) => { const a = gr.pointAt(e, 2), b = gr.pointAt(e, e.length - 2); return Math.abs(g.roadY(a.x, a.z) - g.roadY(b.x, b.z)) / e.length > 0.05; });
  const far = ok.filter((e) => { const m = mid(e); return Math.hypot(m.x - home.x, m.z - home.z) > 1100; });
  for (let i = 0; i < n; i++) {
    const list = i % 4 < 2 && far.length ? far : i % 4 === 2 && steep.length ? steep : ok;
    const e = list[Math.floor(r() * list.length)], along = e.length * (0.2 + 0.6 * r()), q = gr.pointAt(e, along);
    out.push({ x: q.x, z: q.z, edge: e, along, sort: list === far ? 'far' : list === steep ? 'steep' : 'any' });
  }
  return out;
}
/**
 * The same, to a real fire: one started in the woods (or a building, kind) nearest each place, called in, and the engines it sends timed
 * from when they leave to when they are spraying. A forest fire on the winding road is what the player saw. Per fire, the first engine.
 *   m.fires({ places: [[x, z], ...] | n, kind: 'forest' })   -> window.__om
 */
export function fires(opts = {}) {
  window.__om = null; window.__omNow = null; window.__omRows = null;
  runFires(opts).then((r) => { window.__om = r; }, (e) => { window.__om = { error: e.stack }; });
  return 'started';
}
/** Places on the roads up the mountain and over it: `n` of them, by where they are. */
export function mountainRoad(n = 12) {
  const g = window.__game, gr = g.graph, out = [];
  const es = gr.edges.filter((e) => e && !e.cut && !e.dead && e.length > 20).map((e) => ({ e, m: gr.pointAt(e, e.length * 0.5) }))
    .filter(({ e, m }) => { const a = gr.pointAt(e, 2), b = gr.pointAt(e, e.length - 2); return Math.max(g.roadY(a.x, a.z), g.roadY(b.x, b.z), g.roadY(m.x, m.z)) > 75 && m.x > -420 && m.x < 620 && m.z > -420; });
  let L = 0;
  for (const { e } of es) L += e.length;
  for (let i = 0; i < n; i++) {
    let want = (i + 0.5) / n * L;
    for (const { e } of es) { if (want <= e.length) { const q = gr.pointAt(e, want); out.push([q.x, q.z]); break; } want -= e.length; }
  }
  return out;
}
/** Woods by a steep road: the trees' squares that burn, within 40 m of a road climbing over 5%. */
function steepWoods(g, n, seed) {
  const em = g.emergency, r = rng(seed), out = [], trees = em._treeList();
  for (let k = 0; k < 6000 && out.length < n; k++) {
    const t = trees[Math.floor(r() * trees.length)], s = em._sprayRoad(t.x, t.z);
    if (!s) continue;
    const a = g.graph.pointAt(s.edge, Math.max(0, s.along - 25)), b = g.graph.pointAt(s.edge, Math.min(s.edge.length, s.along + 25));
    if (Math.abs(g.roadY(a.x, a.z) - g.roadY(b.x, b.z)) / 50 < 0.05) continue;
    if (out.some((o) => Math.hypot(o[0] - t.x, o[1] - t.z) < 80)) continue;
    out.push([t.x, t.z]);
  }
  return out;
}
async function runFires({ places = null, n = 6, seed = 1, kind = 'forest', limit = 420, trace = false } = {}) {
  const g = window.__game, em = g.emergency, gr = g.graph;
  quiet(g);
  const rows = [];
  for (const at of places || steepWoods(g, n, seed)) {
    for (const r of em.engines) {
      const h = r.home;
      r.v.teleport({ x: h.x, y: g.groundAt(h.x, h.z) + 1.0, z: h.z }, h.heading); r.v.setVelocity({ x: 0, y: 0, z: 0 }); r.v._readState();
      r.v.damage = 0; r.v.disabled = false; r.v.sirenOn = false; r.state = 'home'; r.unstuck = 0; r._parking = null; r.aim = null; r.driver.setPath([]);
    }
    em.fire = null;
    em.recentFires = [];
    em.cordonPlan = [];
    for (const k of em.cordons.slice()) em._removeCordon(k);
    // A car alight on the road there (Emergency.startCarFire), for a place nothing else can burn: the hairpins.
    const car = { position: { x: at[0], y: g.roadY(at[0], at[1]) + 0.6, z: at[1] }, forward: { x: 0, y: 0, z: 1 }, spec: { dims: { l: 4.6, w: 1.9, h: 1.4 } } };
    const ok = kind === 'car' ? em.startCarFire([car]) : em.startFire({ x: at[0], z: at[1] }, false, kind);
    const row = { at: at.map(Math.round), fire: ok && em.fire ? [em.fire.kind, Math.round(em.fire.x), Math.round(em.fire.z)] : null, s: null, dist: 0, slow: 0, off: 0, circles: 0, unstuck: 0, aims: 0, worst: null };
    rows.push(row); window.__omRows = rows;
    if (!ok || !em.fire) continue;
    em.fire.reportAt = em.fire.t;
    const t00 = g.clock;
    let r = null;
    while (g.clock - t00 < 40 && !r) {
      g.stepHeadless(0.25, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      r = em.engines.find((e) => e.state === 'going' && !(e.delay > 0)) || null;
    }
    if (!r) { row.none = true; continue; }
    const v = r.v, t0 = g.clock, hist = [];
    let last = { x: v.position.x, z: v.position.z }, lastH = Math.atan2(v.forward.x, v.forward.z), turned = 0, cooldown = 0, k = 0, aim = null;
    const tr = [];
    while (g.clock - t0 < limit && em.fire) {
      // Kept alight, so it is the drive that is timed.
      for (const c of em.fire.cells.values()) if (c.burning) c.heat = Math.max(c.heat, 0.6);
      g.stepHeadless(0.25, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      const p = v.position, hd = Math.atan2(v.forward.x, v.forward.z);
      turned += Math.atan2(Math.sin(hd - lastH), Math.cos(hd - lastH)); lastH = hd;
      row.dist += Math.hypot(p.x - last.x, p.z - last.z); last = { x: p.x, z: p.z };
      if (v.speed < 2.5) row.slow += 0.25;
      if (r.aim !== aim) { row.aims++; aim = r.aim; }
      gr.queryY = p.y - 0.9;
      const ne = gr.nearestEdge(p.x, p.z, 60);
      gr.queryY = null;
      const offBy = ne ? ne.dist - ne.edge.width * 0.5 : 60;
      if (offBy > 3) row.off += 0.25;
      hist.push({ x: p.x, z: p.z, turned }); if (hist.length > 80) hist.shift();
      cooldown -= 0.25;
      if (cooldown <= 0 && Math.abs(turned - hist[0].turned) > Math.PI * 2 && Math.hypot(p.x - hist[0].x, p.z - hist[0].z) < 40) {
        row.circles++; cooldown = 15; if (!row.worst) row.worst = [Math.round(p.x), Math.round(p.z), Math.round(g.clock - t0)];
      }
      if (trace) tr.push([+(g.clock - t0).toFixed(1), Math.round(p.x), Math.round(p.z), Math.round(p.y), +v.forwardSpeed.toFixed(1), +offBy.toFixed(1), r.aim ? [Math.round(r.aim.x), Math.round(r.aim.z)] : null, r.state]);
      window.__omNow = { fire: row.fire, t: Math.round(g.clock - t0), at: [Math.round(p.x), Math.round(p.z), Math.round(p.y)], kmh: Math.round(v.speed * 3.6), state: r.state, done: rows.length - 1 };
      if (r.state === 'there') { row.s = Math.round(g.clock - t0); break; }
      if (r.state === 'home' || r.state === 'parking') { row.gaveUp = Math.round(g.clock - t0); break; }
      if (++k % 8 === 0) await new Promise((f) => setTimeout(f));
    }
    row.unstuck = r.unstuck || 0;
    row.end = [Math.round(v.position.x), Math.round(v.position.z), Math.round(v.position.y)]; row.state = r.state;
    row.aim = r.aim ? [Math.round(r.aim.x), Math.round(r.aim.z)] : null;
    row.dist = Math.round(row.dist);
    if (trace) row.trace = tr;
  }
  const sum = (f) => rows.reduce((a, o) => a + f(o), 0);
  return { map: g.mapDef.id, fires: rows.length, failed: rows.filter((o) => o.s === null).length, slow: Math.round(sum((o) => o.slow)), off: Math.round(sum((o) => o.off)),
    circles: sum((o) => o.circles), unstuck: sum((o) => o.unstuck), aims: sum((o) => o.aims), errors: g.updateErrors || 0, rows };
}
async function run({ kind = 'fireengine', n = 8, seed = 1, limit = 420, places = null, back = false, edge = true, trace = false } = {}) {
  const g = window.__game, em = g.emergency, gr = g.graph;
  quiet(g);
  const r = (kind === 'ambulance' ? em.ambulances : em.engines)[0], v = r.v;
  // The player out of the way, and not watching.
  const list = places ? places.map(([x, z]) => { const s = gr.nearestEdge(x, z, 200); return { x, z, edge: edge ? s.edge : undefined, along: s.along, sort: 'given' }; })
    : pickPlaces(g, r.home, n, seed);
  const rows = [];
  for (const to of list) {
    if (!edge) { delete to.edge; delete to.along; }
    const legs = back ? ['out', 'back'] : ['out'];
    const h = r.home;
    v.teleport({ x: h.x, y: g.groundAt(h.x, h.z) + 1.0, z: h.z }, h.heading); v.setVelocity({ x: 0, y: 0, z: 0 }); v._readState();
    v.damage = 0; v.disabled = false;
    r.state = 'home'; r.unstuck = 0; r._parking = null; r.driver.setPath([]);
    g.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    for (const leg of legs) {
      if (leg === 'out') r.send(to, 1e9); else r.goHome();
      const t0 = g.clock, row = { leg, sort: to.sort, to: [Math.round(to.x), Math.round(to.z)], s: null, dist: 0, slow: 0, off: 0, circles: 0, unstuck: 0, rev: 0, worst: null };
      const hist = [];
      let last = { x: v.position.x, z: v.position.z }, lastH = Math.atan2(v.forward.x, v.forward.z), turned = 0, cooldown = 0, tr = [];
      r.unstuck = 0;
      let k = 0;
      while (g.clock - t0 < limit) {
        g.stepHeadless(0.25, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
        const p = v.position, hd = Math.atan2(v.forward.x, v.forward.z), dh = Math.atan2(Math.sin(hd - lastH), Math.cos(hd - lastH));
        lastH = hd; turned += dh;
        row.dist += Math.hypot(p.x - last.x, p.z - last.z); last = { x: p.x, z: p.z };
        if (v.speed < 2.5) row.slow += 0.25;
        if (v.forwardSpeed < -0.3) row.rev += 0.25;
        gr.queryY = p.y - 0.9;
        const ne = gr.nearestEdge(p.x, p.z, 60);
        gr.queryY = null;
        const offBy = ne ? ne.dist - ne.edge.width * 0.5 : 60;
        if (offBy > 3) row.off += 0.25;
        hist.push({ x: p.x, z: p.z, turned }); if (hist.length > 80) hist.shift();
        cooldown -= 0.25;
        if (cooldown <= 0 && Math.abs(turned - hist[0].turned) > Math.PI * 2 && Math.hypot(p.x - hist[0].x, p.z - hist[0].z) < 40) {
          row.circles++; cooldown = 15; if (!row.worst) row.worst = [Math.round(p.x), Math.round(p.z), Math.round(g.clock - t0)];
        }
        if (trace) tr.push([+(g.clock - t0).toFixed(1), Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10, Math.round(p.y), +v.forwardSpeed.toFixed(1), +offBy.toFixed(1), +hd.toFixed(2), r.driver.hasPath ? r.driver.path.length : 0, +(r.lost || 0).toFixed(1)]);
        window.__omNow = { to: row.to, t: Math.round(g.clock - t0), at: [Math.round(p.x), Math.round(p.z), Math.round(p.y)], kmh: Math.round(v.speed * 3.6), state: r.state, done: rows.length };
        if (leg === 'out' ? r.state === 'there' : r.state === 'home' || r.state === 'parking') { row.s = Math.round(g.clock - t0); break; }
        if (++k % 8 === 0) await new Promise((f) => setTimeout(f));
      }
      row.unstuck = r.unstuck || 0;
      const dEnd = Math.hypot(v.position.x - to.x, v.position.z - to.z);
      row.kmh = Math.round(row.dist / (row.s || limit) * 3.6); row.dist = Math.round(row.dist); row.gapEnd = Math.round(dEnd);
      if (row.s === null) row.stuckAt = [Math.round(v.position.x), Math.round(v.position.z), Math.round(v.position.y)];
      if (trace) row.trace = tr;
      rows.push(row);
      window.__omRows = rows;
    }
  }
  const sum = (f) => rows.reduce((a, o) => a + f(o), 0);
  return { map: g.mapDef.id, kind, trips: rows.length, failed: rows.filter((o) => o.s === null).length, kmh: Math.round(sum((o) => o.kmh) / rows.length),
    slow: Math.round(sum((o) => o.slow)), off: Math.round(sum((o) => o.off)), circles: sum((o) => o.circles), unstuck: sum((o) => o.unstuck), errors: g.updateErrors || 0, rows };
}
