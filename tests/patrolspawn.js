// Where the patrols turn up with nobody wanted.
//
// "The spawning of the police cars when they're patrolling is almost kind of so obvious that it's basically for you ... 3 police cars just
// spawned on the dirt track. Like, what were they doing there, right?"
//
//   run(secs, place)   the player held at `place` ({x, y, z}; y up in the air for the helicopter's view), the game run `secs`:
//                      spawns    each one: how far from you, its road, whether you could see it
//                      offRoad   share of patrol time on a road no patrol has any business on (RoadGraph.beatRoad)
//                      within    share of the time one was within 100 / 300 / 600 m of you
//                      units     how many out, on average
// `window.__oldPatrolSpawn` for the old way: reload between them.

export async function run(secs = 240, place = null) {
  const g = window.__game, p = g.player, gr = g.graph;
  window.__res = null; window.__noIdleCam = true;
  g.onBusted = () => { g.outcome = null; };
  const at = place || { x: p.position.x, y: p.position.y, z: p.position.z };
  for (const u of [...g.dispatcher.units]) g.dispatcher.retire ? g.dispatcher.retire(u) : null;
  const known = new Set(g.dispatcher.units), spawns = [], near = { 100: 0, 300: 0, 600: 0 };
  const where = {};
  let n = 0, off = 0, units = 0, frames = 0;
  for (let i = 0; i < secs * 60; i++) {
    g.heat.value = 0;
    p.teleport(at, 0);
    g._update(1 / 60);
    for (const u of g.dispatcher.units) {
      const q = u.vehicle.position;
      if (!known.has(u)) {
        known.add(u);
        const e = gr.nearestEdge(q.x, q.z, 40);
        spawns.push([Math.round(i / 60), Math.round(Math.hypot(q.x - at.x, q.z - at.z)), e ? e.edge.name : '-', e ? gr.beatRoad(e.edge) : null, g.seenByAnyone(q)]);
      }
    }
    if (i % 30 === 0) {
      let m = Infinity; frames++;
      for (const u of g.dispatcher.units) {
        const q = u.vehicle.position, e = gr.nearestEdge(q.x, q.z, 40);
        units++; n++; m = Math.min(m, Math.hypot(q.x - at.x, q.z - at.z));
        if (e && !gr.beatRoad(e.edge)) { off++; const k = `${e.edge.name} ${u.role} ${u._mode || ''}`; where[k] = (where[k] || 0) + 1; }
      }
      for (const k of Object.keys(near)) if (m < k) near[k]++;
    }
    if (i % 120 === 0) await new Promise((r) => setTimeout(r));
  }
  for (const k of Object.keys(near)) near[k] = +(near[k] / frames).toFixed(2);
  return (window.__res = { spawns, where, offRoad: +(off / Math.max(1, n)).toFixed(3), within: near, units: +(units / frames).toFixed(1) });
}
