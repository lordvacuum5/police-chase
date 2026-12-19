// Does the traffic jam up where the streets are tight? The player parked off the road by (x, z); for `seconds`, every civilian car within
// 400 m of it: how many, how long stood still 8 s or more away from a red light, where most of it was. `police`: the patrols out too.
//   const m = await import('/tests/jam.js');  m.jam({ at: [-600, 250], seconds: 150 })   then read window.__jam (window.__jamNow meanwhile)
export async function jam({ at = [-600, 250], seconds = 150, police = false } = {}) {
  const g = window.__game, p = g.player, gr = g.graph, d = g.dispatcher;
  window.__jam = null; window.__jamNow = null;
  g.paused = true; g.fpsTimer = -1e9; g.heat.value = 0; g.onBusted = () => { g.outcome = null; };
  if (g.emergency) { g.emergency.nextFire = 1e9; g.emergency._ambientUpdate = () => {}; }
  if (g.planeCrash) g.planeCrash.update = () => {};
  if (g.crashes) g.crashes.update = () => {};
  if (!police) { for (const u of d.units.slice()) if (!u.human) d.retire(u); d.update = () => {}; }
  let park = { x: at[0] + 14, z: at[1] };
  out: for (let r = 14; r < 60; r += 6) for (let a = 0; a < 6.2; a += 0.5) {
    const q = { x: at[0] + Math.sin(a) * r, z: at[1] + Math.cos(a) * r }, e = gr.nearestEdge(q.x, q.z, 60);
    if (e && e.dist > e.edge.width * 0.5 + 4 && g.sim.surfaceAt(q.x, q.z) === 0) { park = q; break out; }
  }
  const still = new Map(), where = new Map(), t0 = g.clock;
  let secs = 0, stuck = 0, speed = 0, worst = 0, k = 0;
  while (g.clock - t0 < seconds) {
    g.heat.value = 0;
    p.teleport({ x: park.x, y: g.groundAt(park.x, park.z) + 0.9, z: park.z }, 0); p.setVelocity({ x: 0, y: 0, z: 0 });
    g.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    let now = 0;
    const cars = g.traffic.cars.map((c) => c.vehicle || c.v || c).concat(police ? d.units.map((u) => u.vehicle) : []);
    for (const v of cars) {
      if (!v || v.removed || Math.hypot(v.position.x - at[0], v.position.z - at[1]) > 400) continue;
      const s = v.speed < 0.7 ? (still.get(v) || 0) + 0.5 : 0;
      still.set(v, s); secs += 0.5; speed += v.speed * 0.5;
      if (s < 8) continue;
      stuck += 0.5; now++; worst = Math.max(worst, s);
      const key = `${Math.round(v.position.x / 20) * 20},${Math.round(v.position.z / 20) * 20}`;
      where.set(key, (where.get(key) || 0) + 0.5);
    }
    if (++k % 6 === 0) { window.__jamNow = { t: Math.round(g.clock - t0), now }; await new Promise((f) => setTimeout(f, 0)); }
  }
  window.__jam = { at, police, cars: +(secs / seconds).toFixed(1), kmh: Math.round(speed / Math.max(1, secs) * 3.6), stuck: +(100 * stuck / Math.max(1, secs)).toFixed(1), worst,
    where: [...where].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w, s]) => `${w} ${Math.round(s)}s`) };
  return window.__jam;
}
