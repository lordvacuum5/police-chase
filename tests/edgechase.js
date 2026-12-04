// Round the outside of Ashfield at five stars: can they stay with you?
//
// "I was just going on the very outer edge of the map on the American map, and on the normal kind of ... most standard car ... the
// only reason that it went to level 6 was actually managing to keep on him was because of a helicopter ... especially in that much
// open ... they have 100% grip. I don't understand why."
//
//   const e = await import('/tests/edgechase.js');  await e.run(120)        (city; five stars; the helicopter grounded)
//   e.run(120, { six: true })  the lockdown instead.  Reload between runs (CLAUDE.md: like with like).
//
// Your car, the standard one, driven by the game's own driver round the country lanes outside the ring, flat out. Every second: how
// far the nearest police car is, how many are within 100 m and 300 m, how many over 600 m (the ones "so far behind me that I never
// really get to see them"), and whether they have eyes on.
export async function run(seconds = 120, opts = {}) {
  const g = window.__game, p = g.player, gr = g.graph;
  g.paused = true;
  g.fpsTimer = -1e9;
  g.onBusted = () => {};
  if (g.heat._checkBust) g.heat._checkBust = () => {};
  g.heliGrounded = true;
  // The lanes: the country nodes outside the ring, in order round it.
  const outer = gr.nodes.filter((n) => n && Math.hypot(n.x, n.z) > 1250 && Math.hypot(n.x, n.z) < 1450 && (n.edges || []).length >= 2)
    .map((n) => ({ n, a: Math.atan2(n.z, n.x) })).sort((a, b) => a.a - b.a);
  let pts = [];
  const step = Math.max(1, Math.floor(outer.length / 24));
  // One route, each leg from where the last one ended, so the ghost never jumps.
  let cur = outer[0].n;
  for (let lap = 0; lap < 3; lap++) {
    for (let i = step; i <= outer.length; i += step) {
      const next = outer[i % outer.length].n;
      const path = gr.route(cur.id, next.id);
      if (!path || path.length < 2) continue;
      cur = next;
      for (const q of gr.pathToPoints(path, 2.5, true)) {
        const l = pts[pts.length - 1];
        if (!l || Math.hypot(q.x - l.x, q.z - l.z) > 0.5) pts.push(q);
      }
    }
  }
  let jump = 0;
  for (let i = 1; i < pts.length; i++) jump = Math.max(jump, Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const first = pts[0];
  p.teleport({ x: first.x, y: (g.roadY ? g.roadY(first.x, first.z) : 0) + 1.2, z: first.z }, Math.atan2(pts[3].x - first.x, pts[3].z - first.z));
  if (opts.six) { g.input.word = 'six'; g._wantedShortcut(g.input); g.heliGrounded = true; }
  else g._setWanted(5, false);
  // A ghost, not a driver: the game's own driver was boxed in and pinned inside thirty seconds (62 km/h average, the nearest car
  // 3 m off for the rest of the run), and the player was not. Carried round the lanes at `kph`, it cannot be stopped, so the run
  // measures only whether they can stay with it (tests/keepup.js does the same).
  const speed = (opts.kph || 140) / 3.6;
  let leg = 1, along = 0;
  const gy = (x, z) => (g.roadY ? g.roadY(x, z) : 0);
  const rows = [], spd = [], roles = {}, kinds = {}, slowWhy = {};
  let t = 0, dist = 0, last = { x: p.position.x, z: p.position.z };
  for (let s = 0; s < seconds; s++) {
    for (let j = 0; j < 60; j++) {
      along += speed / 60;
      let a = pts[leg - 1], b = pts[leg], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      while (along > len && leg < pts.length - 1) { along -= len; leg++; a = pts[leg - 1]; b = pts[leg]; len = Math.hypot(b.x - a.x, b.z - a.z) || 1; }
      const f = Math.min(1, along / len), x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f;
      const hx = (b.x - a.x) / len, hz = (b.z - a.z) / len;
      p.teleport({ x, y: 0.9 + gy(x, z), z }, Math.atan2(hx, hz));
      p.setVelocity({ x: hx * speed, y: 0, z: hz * speed });
      p._readState();
      g.heat.value = Math.max(g.heat.value, 5);
      g.stepHeadless(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    }
    t += 1;
    if (s > 0) dist += Math.hypot(p.position.x - last.x, p.position.z - last.z);
    last = { x: p.position.x, z: p.position.z };
    const d = [];
    for (const u of g.dispatcher.units) {
      // Not a roadblock's crew (the lockdown's sealed bridges): standing in a road on purpose, and 20 of them over 600 m off.
      if (u.vehicle.disabled || u.human || u.role === 'hold') continue;
      d.push(Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z));
    }
    d.sort((a, b) => a - b);
    // The ones chasing from 40 to 400 m back: how fast they are going, and what they are doing.
    const chasers = g.dispatcher.units.filter((u) => !u.vehicle.disabled && !u.human
      && Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z) > 40
      && Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z) < 400);
    for (const u of chasers) {
      spd.push(u.vehicle.speed);
      roles[u.role] = (roles[u.role] || 0) + 1;
      kinds[u.vehicle.specKey] = kinds[u.vehicle.specKey] || [];
      kinds[u.vehicle.specKey].push(u.vehicle.speed);
      if (u.vehicle.speed < speed * 0.6 && u.role === 'pursue') {
        // Which of the driver's limits is the lowest (Officer._trace's caps), and whether it asked for more than it is doing.
        const tr = u.trace && u.trace[u.trace.length - 1], c = (tr && tr.caps) || {};
        let bind = 'none', lo = Infinity;
        for (const [k, v] of Object.entries(c)) if (k !== 'safe' && v !== null && v < lo) { lo = v; bind = k; }
        const key = `${bind}${tr && tr.road < 2 ? ' offroad' : ''}${c.asked !== null && c.asked > u.vehicle.speed * 3.6 + 20 ? ' wants-more' : ''}`;
        slowWhy[key] = (slowWhy[key] || 0) + 1;
      }
    }
    rows.push({ t, n: d.length, near: Math.round(d[0] || 9999), in100: d.filter((x) => x < 100).length,
      in300: d.filter((x) => x < 300).length, over600: d.filter((x) => x > 600).length, seen: g.dispatcher.knowledge.seen });
    if (s % 2 === 0) await new Promise((r) => setTimeout(r));
  }
  const after = rows.filter((r) => r.t > 30);
  const mean = (f) => +(after.reduce((a, r) => a + f(r), 0) / Math.max(1, after.length)).toFixed(1);
  const res = { map: g.mapDef.id, six: !!opts.six, kmh: Math.round(dist / Math.max(1, t - 1) * 3.6), units: mean((r) => r.n), near: mean((r) => r.near),
    in100: mean((r) => r.in100), in300: mean((r) => r.in300), over600: mean((r) => r.over600),
    jump: Math.round(jump), respawned: g.dispatcher.respawned || 0, seenPct: Math.round(100 * after.filter((r) => r.seen).length / Math.max(1, after.length)), errors: g.updateErrors || 0,
    chaserKmh: Math.round(spd.reduce((a, b) => a + b, 0) / Math.max(1, spd.length) * 3.6), roles, slowWhy,
    kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, Math.round(v.reduce((a, b) => a + b, 0) / v.length * 3.6)])) };
  window.__ec = { res, rows };
  return res;
}
