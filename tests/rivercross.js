// Can the police follow you over Wexbury's river? "It's very easy because you just jump over" -- at five stars.
//   const m = await import('/tests/rivercross.js'); await m.run()   (Wexbury, a run started)
// You parked 45 m one side of the river, well away from the bridges; the nearest unit put 45 m the other side; heat 3; 40 s.
// How near it gets, and whether it ends on your bank.
export async function run(secs = 40) {
  const g = window.__game, p = g.player, map = g.world.__map;
  g.paused = true;
  window.__noIdleCam = true;
  const pts = map.minimapWater.rivers[0].points;
  let best = null;
  for (let k = 2; k < pts.length - 2; k++) {
    const q = pts[k];
    if (Math.abs(q.x) > 700 || Math.abs(q.z) > 700) continue;
    const far = Math.min(...(map.stats && map.stats.bridges ? map.stats.bridges : [[1e9, 1e9]]).map((b) => Math.hypot(b[0] - q.x, b[1] - q.z)));
    if (!best || far > best.far) best = { k, far };
  }
  const q = pts[best.k], a = pts[best.k - 1], b = pts[best.k + 1];
  let dx = b.x - a.x, dz = b.z - a.z; const L = Math.hypot(dx, dz); dx /= L; dz /= L;
  const nx = dz, nz = -dx;
  const put = (v, side, face) => {
    const x = q.x + nx * 45 * side, z = q.z + nz * 45 * side, y = g.sim.terrainAt(x, z) + 1;
    const yaw = Math.atan2(-nx * side * face, -nz * side * face);
    v.body.setTranslation({ x, y, z }, true);
    v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  };
  put(p, 1, 1);
  g.heat.value = 3.05;
  for (let i = 0; i < 40 && !g.dispatcher.units.some((u) => !u.human && u.vehicle && !u.vehicle.isAircraft); i++) g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
  const units = g.dispatcher.units.filter((u) => !u.human && u.vehicle && !u.vehicle.isAircraft && !u.vehicle.disabled);
  const u = units[0];
  put(u.vehicle, -1, 1);
  for (const o of units.slice(1)) put(o.vehicle, -1, 1), o.vehicle.body.setTranslation({ x: o.vehicle.position.x + 400, y: 200, z: o.vehicle.position.z + 400 }, true);
  g.heat.value = 3.05;
  const side = (v) => Math.sign((v.position.x - q.x) * nx + (v.position.z - q.z) * nz);
  const rows = [];
  let nearest = Infinity;
  for (let i = 0; i < secs * 4; i++) {
    g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    const d = Math.hypot(u.vehicle.position.x - p.position.x, u.vehicle.position.z - p.position.z);
    nearest = Math.min(nearest, d);
    if (i % 20 === 19) rows.push([((i + 1) / 4).toFixed(0), d.toFixed(0), side(u.vehicle), (u.vehicle.flood || 0).toFixed(2), u.vehicle.wet ? 'wet' : '', g.outcome || '']);
    if (g.outcome) break;
  }
  return { far: best.far.toFixed(0), nearest: nearest.toFixed(0), onYourBank: side(u.vehicle) === side(p), rows };
}
