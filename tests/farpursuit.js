// Being the police on your own, a pursuit going on far from you: does it keep its police cars, and do new ones come to it?
// "If I'm the police car in single player and I'm just like the other side of the map and there's a pursuit. I think there might be
// spawning issues there."
//   sessionStorage pc.side = 'police', load a map;  const m = await import('/tests/farpursuit.js');  m.setup(3)  then m.run(10) a few times
export function setup(level = 3, away = 1200) {
  const g = window.__game, p = g.player, d = g.dispatcher;
  g.paused = true;
  const H = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
  let c = null;
  for (let i = 0; i < 10 && !c; i++) {
    g.stepHeadless(1, H);
    c = g.traffic.cars.find((x) => x.v && !x.v.removed && !x.v.dormant && !x.v.isSuspect && !x.crash);
  }
  if (!c) return 'no traffic';
  const w = d.units.find((u) => !u.human && u.vehicle && !u.vehicle.disabled);
  const s = g.suspects.offence(c, 'speeding', w);
  if (!s) return 'no suspect';
  s.heat = level + 0.05;
  g.stepHeadless(5, H);
  // Then you, far off.
  const from = s.v.position;
  let best = null, bd = 0;
  for (const n of g.graph.nodes) {
    if (!n) continue;
    const r = Math.hypot(n.x - from.x, n.z - from.z);
    if (r > away * 0.9 && r < away * 1.3 && r > bd) { bd = r; best = n; }
  }
  const place = best && g._placeOnRoad(best);
  if (!place) return 'nowhere far';
  p.teleport(place.position, place.heading); p._readState(); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  window.__fp = { s, t: 0, rows: [], spawns: [] };
  if (!g._fpWrap) {
    const sp = g.spawnPoliceNear.bind(g);
    g.spawnPoliceNear = (at, tier) => {
      const u = sp(at, tier);
      const f = window.__fp;
      // Only the suspect's (asked near it); the force's own patrol round you is asked near you.
      if (f && Math.hypot(at.x - f.s.v.position.x, at.z - f.s.v.position.z) < 400) {
        f.spawns.push(u ? Math.round(Math.hypot(u.vehicle.position.x - f.s.v.position.x, u.vehicle.position.z - f.s.v.position.z)) : null);
      }
      return u;
    };
    g._fpWrap = true;
  }
  return { away: Math.round(bd), units: s.units.length, level: s.heat };
}

export function run(seconds = 10) {
  const g = window.__game, f = window.__fp, s = f.s, p = g.player;
  for (let t = 0; t < seconds; t += 0.5) { g.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 1 }); f.t += 0.5; }
  const v = s.v, at = (u) => Math.round(Math.hypot(u.vehicle.position.x - v.position.x, u.vehicle.position.z - v.position.z));
  const live = s.units.filter((u) => u.vehicle && !u.vehicle.removed && !u.vehicle.disabled);
  const ds = live.map(at).sort((a, b) => a - b);
  const row = { t: f.t, state: s.state, level: +(s.heat || 0).toFixed(1), units: live.length, within300: ds.filter((x) => x < 300).length,
    nearest: ds[0] ?? null, median: ds[Math.floor(ds.length / 2)] ?? null, suspectKmh: Math.round(v.speed * 3.6), removed: !!v.removed,
    youAway: Math.round(Math.hypot(p.position.x - v.position.x, p.position.z - v.position.z)),
    spawns: f.spawns.length, spawnFails: f.spawns.filter((x) => x === null).length, spawnDist: f.spawns.filter((x) => x !== null).slice(-6) };
  f.rows.push(row);
  return row;
}
