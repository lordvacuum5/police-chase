// How often a fire engine gets stuck on the way and is put back on the road: "the fire engine sometimes gets stuck ... they get stuck and
// then they suddenly teleport back onto the road, and it looks really bad. If anything, they should just continue along the road."
// From the console, any map with fire engines (reload between settings):
//   const t = await import('/tests/enginestuck.js'); t.run([1,2,3,4,5,6], 700); ... t.result()
// Engine 0 to a road node `distance` m from its station, out and back, per seed (tests/emergency.js drive), one after another; each
// limited to `limit` s. Totals: put back (teleports), seconds crawling or reversing under 2.5 m/s on the way, and got there or not.

import { drive, log } from './emergency.js';

let res = null;
export function result() { return res; }

export async function run(seeds = [1, 2, 3, 4, 5, 6], distance = 700, limit = 150) {
  const g = window.__game, r = g.emergency.engines[0];
  res = { done: false, rows: [] };
  for (const seed of seeds) {
    const h = r.home, y = g.groundAt(h.x, h.z);
    r.v.teleport({ x: h.x, y: y + 1.0, z: h.z }, h.heading);
    r.v.setVelocity({ x: 0, y: 0, z: 0 });
    r.state = 'home';
    r.unstuck = 0;
    r.driver.setPath([]);
    await new Promise((s) => setTimeout(s, 500));
    const to = await drive('fireengine', distance, seed);
    const t0 = g.clock;
    let slow = 0, last = g.clock;
    while (g.clock - t0 < limit && window.__driveSt.home === null) {
      await new Promise((s) => setTimeout(s, 250));
      const dt = g.clock - last; last = g.clock;
      if ((r.state === 'going' || r.state === 'back') && r.v.speed < 2.5) slow += dt;
    }
    const st = window.__driveSt;
    res.rows.push({ seed, to, there: st.there, home: st.home, putBack: st.unstuck, slow: Math.round(slow), offRoad: +st.off.toFixed(1) });
  }
  res.done = true;
  res.total = { putBack: res.rows.reduce((a, o) => a + o.putBack, 0), slow: res.rows.reduce((a, o) => a + o.slow, 0), failed: res.rows.filter((o) => o.home === null).length };
  return res;
}
export { log };

/**
 * Parking at the station (Responder._parkIn): "they kind of just snap into position. Make it so they actually properly park and just
 * keep trying until they perfectly do it, even if sometimes there's interference." Every engine put `out` m in front of its bay, nose to
 * the station (as one comes back), `side` m off its line, and sent home, all at once (in each other's way); each one's time to park,
 * goes, and how far off the bay it ended (m along, m across, rad). `limit` s.
 */
export async function park(out = 45, side = 3, limit = 130) {
  const g = window.__game, em = g.emergency;
  const rows = em.engines.map((r, i) => {
    const h = r.returnTo, fx = Math.sin(h.heading), fz = Math.cos(h.heading);
    const x = h.x + fx * out + fz * side * (i % 2 ? 1 : -1), z = h.z + fz * out - fx * side * (i % 2 ? 1 : -1);
    r.v.teleport({ x, y: g.groundAt(x, z) + 1.0, z }, h.heading + Math.PI);
    r.v.setVelocity({ x: 0, y: 0, z: 0 });
    r.state = 'back'; r.to = h; r.driver.setPath([]); r.repath = 0; r._parking = null;
    return { r, t: null };
  });
  const t0 = g.clock;
  while (g.clock - t0 < limit && rows.some((o) => o.t === null)) {
    await new Promise((s) => setTimeout(s, 250));
    for (const o of rows) if (o.t === null && o.r.state === 'home') o.t = +(g.clock - t0).toFixed(1);
  }
  res = rows.map(({ r, t }) => {
    const h = r.returnTo, fx = Math.sin(h.heading), fz = Math.cos(h.heading), rx = r.v.position.x - h.x, rz = r.v.position.z - h.z;
    const err = Math.atan2(Math.sin(Math.atan2(r.v.forward.x, r.v.forward.z) - h.heading), Math.cos(Math.atan2(r.v.forward.x, r.v.forward.z) - h.heading));
    return { t, tries: r._parking ? r._parking.tries || 0 : null, along: +(rx * fx + rz * fz).toFixed(2), across: +(rx * fz - rz * fx).toFixed(2), yaw: +err.toFixed(3) };
  });
  return res;
}
