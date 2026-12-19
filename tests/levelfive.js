// Five stars, going round and round near a garage and wrecking whatever comes: do more come?
//
// "wanted level 5, I was driving around on a new map ... There was like only like 5 police cars with me, and I managed to wreck every
// single one of them, and then I escaped ... there were no more police cars spawning ... is it because I was basically just going
// around in circles, basically trying to repair constantly, and kind of just ramming them?"
//
//   const m = await import('/tests/levelfive.js');  m.start({ seconds: 150 })   then read window.__lf   (any map; reload between runs)
//   opts: limit (the board's limit to start from: 22 and 14 are what a slow machine is cut to), radius (of the roads gone round, m),
//   every (s between wrecks), kph, star.
//
// The player is carried round the roads within `radius` of the garage nearest the start (tests/edgechase.js's ghost), and every `every`
// s the nearest police car within 60 m is wrecked, as a ram does. Every 5 s: how many police are driving, how many wrecks lie about, how
// many are within 150 m, what the board counts, and how many of those driving have not moved 4 m in 10 s (idle). `refused` is the spawner's failures by reason.
export function start(opts = {}) {
  window.__lf = null;
  run(opts).then((r) => { window.__lf = r; }, (e) => { window.__lf = { error: e.stack }; });
  return 'started';
}
async function run({ seconds = 150, limit = 0, radius = 200, every = 6, kph = 60, star = 5 } = {}) {
  const g = window.__game, p = g.player, gr = g.graph, d = g.dispatcher;
  g.paused = true;
  g.fpsTimer = -1e9;
  g.onBusted = () => {};
  if (g.heat._checkBust) g.heat._checkBust = () => {};
  if (limit) g.vehicleLimit = limit;
  p.keepGoing = true;
  const gar = (g.garage && (g.garage.sites || g.garage.list)) || [];
  let c = p.position, bd = Infinity;
  for (const s of gar) { const q = s.site || s; const dd = Math.hypot(q.x - p.position.x, q.z - p.position.z); if (dd < bd) { bd = dd; c = q; } }
  c = { x: c.x, z: c.z };
  const near = gr.nodes.filter((n) => n && (n.edges || []).filter((id) => !gr.edges[id].cut).length >= 2 && Math.hypot(n.x - c.x, n.z - c.z) < radius)
    .map((n) => ({ n, a: Math.atan2(n.z - c.z, n.x - c.x) })).sort((a, b) => a.a - b.a);
  const pts = [];
  let cur = near[0].n;
  const step = Math.max(1, Math.floor(near.length / 5));
  for (let i = step; pts.length < 6000 && i < near.length * 60; i += step) {
    const next = near[i % near.length].n;
    if (next === cur) { continue; }
    const path = gr.route(cur.id, next.id);
    if (!path || path.length < 2) continue;
    cur = next;
    for (const q of gr.pathToPoints(path, 2.5, true)) {
      const l = pts[pts.length - 1];
      if (!l || Math.hypot(q.x - l.x, q.z - l.z) > 0.5) pts.push(q);
    }
  }
  const gy = (x, z) => (g.roadY ? g.roadY(x, z) : 0);
  if (star) g._setWanted(star, false);
  const refused = {}, spawn = { n: 0 };
  const wrap = (name) => {
    const was = g[name].bind(g);
    g[name] = (...a) => {
      const full = g.carCount() >= g.vehicleLimit - (name === 'spawnPoliceAhead' ? 0 : 4);
      const u = was(...a);
      if (u) spawn.n++; else { const k = `${name}: ${full ? 'board full' : 'nowhere'}`; refused[k] = (refused[k] || 0) + 1; }
      return u;
    };
  };
  wrap('spawnPoliceNear'); wrap('spawnPoliceAhead'); wrap('spawnPoliceNearPoint');
  const speed = kph / 3.6, rows = [];
  let leg = 1, along = 0, wrecked = 0, nextWreck = 10;
  for (let t = 0; t < seconds; t++) {
    for (let j = 0; j < 30; j++) {
      along += speed / 30;
      let a = pts[leg - 1], b = pts[leg], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      while (along > len && leg < pts.length - 1) { along -= len; leg++; a = pts[leg - 1]; b = pts[leg]; len = Math.hypot(b.x - a.x, b.z - a.z) || 1; }
      const f = Math.min(1, along / len), x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f, hx = (b.x - a.x) / len, hz = (b.z - a.z) / len;
      p.teleport({ x, y: 0.9 + gy(x, z), z }, Math.atan2(hx, hz));
      p.setVelocity({ x: hx * speed, y: 0, z: hz * speed });
      p._readState();
      p.damage = 0; p.disabled = false;
      if (star) g.heat.value = Math.max(star, Math.min(star + 0.4, g.heat.value));
      g.outcome = null;
      g.stepHeadless(1 / 30, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    }
    if (t >= nextWreck) {
      let pick = null, pd = 60;
      for (const u of d.units) {
        if (u.human || u.vehicle.disabled || u.role === 'hold') continue;
        const q = Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z);
        if (q < pd) { pd = q; pick = u; }
      }
      if (pick) { pick.vehicle.damage = 1; pick.vehicle.disabled = true; wrecked++; nextWreck = t + every; }
    }
    if (t % 5 === 4) {
      const live = d.units.filter((u) => !u.vehicle.disabled && u.role !== 'hold');
      for (const u of live) { const v = u.vehicle.position, m = u._lfMark; if (!m || Math.hypot(v.x - m.x, v.z - m.z) > 4) u._lfMark = { x: v.x, z: v.z, t }; }
      const idle = live.filter((u) => t - u._lfMark.t >= 10).length;
      const dist = live.map((u) => Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z));
      rows.push([t + 1, live.length, g.vehicles.filter((v) => v.isPolice && v.disabled && !v.removed).length, dist.filter((q) => q < 150).length, g.carCount(), idle]);
    }
    if (t % 2 === 0) await new Promise((r) => setTimeout(r));
  }
  const late = rows.filter((r) => r[0] > 40), mean = (i) => +(late.reduce((s, r) => s + r[i], 0) / Math.max(1, late.length)).toFixed(1);
  return { map: g.mapDef.id, limit: g.vehicleLimit, want: d.rules.units, live: mean(1), least: Math.min(...late.map((r) => r[1])), wrecks: mean(2), in150: mean(3), board: mean(4), idle: mean(5),
    boats: g.vehicles.filter((v) => v.isBoat && !v.removed).length, wrecked, spawned: spawn.n, refused, errors: g.updateErrors || 0, error: g.updateError || null, rows: rows.map((r) => r.join('/')).join(' ') };
}
