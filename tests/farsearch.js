// Searching for you where you are not: are the police still at the search, or did they all come to you?
// "I was like super far away from the area ... the only police cars spawned on the closest road to me ... all the police cars at
// the area they were searching had just despawned." (Dispatcher SEARCH_KEEP, SEARCH_SPAWN_FAR, Game.spawnPoliceAt.)
//   const m = await import('/tests/farsearch.js');  m.setup(3)  then  m.run(10) a few times  -> window.__far
// window.__oldSearchSpawn = true for how it was. Reload between settings.
export function setup(stars = 3, away = 1100) {
  const g = window.__game, p = g.player, d = g.dispatcher;
  g.paused = true;
  g.heat.bump(1, 'test'); g.heat.value = stars + 0.05;
  g.stepHeadless(2, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
  // Where they last had you; then you, far off, unseen.
  d.knowledge.position.copy(p.position);
  const from = { x: p.position.x, z: p.position.z };
  let best = null, bd = 0;
  for (const n of g.graph.nodes) {
    if (!n) continue;
    const r = Math.hypot(n.x - from.x, n.z - from.z);
    if (r > away * 0.9 && r < away * 1.3 && r > bd) { bd = r; best = n; }
  }
  const place = best && g._placeOnRoad(best);
  if (!place) return 'nowhere far enough';
  p.teleport(place.position, place.heading); p._readState(); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  d.knowledge.seen = false; d.knowledge.timeSinceSeen = 99;
  window.__far = { search: from, t: 0, retired: 0, rows: [] };
  if (!d._farWrap) { const r = d.retire.bind(d); d.retire = (u) => { if (window.__far) window.__far.retired++; return r(u); }; d._farWrap = true; }
  return { away: Math.round(bd), units: d.units.length };
}

export function run(seconds = 10) {
  const g = window.__game, p = g.player, d = g.dispatcher, f = window.__far;
  for (let t = 0; t < seconds; t += 0.5) {
    g.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    if (d.knowledge.seen) { f.seen = true; d.knowledge.seen = false; d.knowledge.timeSinceSeen = 99; }
    f.t += 0.5;
  }
  const live = d.units.filter((u) => !u.human && u.vehicle && !u.vehicle.disabled);
  const at = (u, q) => Math.hypot(u.vehicle.position.x - q.x, u.vehicle.position.z - q.z);
  const row = { t: f.t, stars: g.heat.tier, units: live.length,
    atSearch: live.filter((u) => at(u, f.search) < 450).length, nearYou: live.filter((u) => at(u, p.position) < 450).length, retired: f.retired };
  f.rows.push(row);
  return row;
}
