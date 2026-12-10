// Off every pedal, how long does the car roll? (Vehicle._liftOff, Game LIFT_DRAG.) From the start place, up to `kmh`, then let go.
//   const m = await import('/tests/coast.js');  m.run(60)  then  window.__coast   // { v0, at: { 40: s, 20: s, 5: s }, stopS, dist }
// window.__liftDrag overrides LIFT_DRAG (0 is how it was). Reload between settings: compare first runs to first runs.
export function run(kmh = 60) {
  window.__coast = null;
  const g = window.__game, p = g.player;
  g.paused = true;
  p.teleport(g.startPlace.position, g.startPlace.heading);
  g.stepHeadless(0.5, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
  let t = 0;
  while (p.speed * 3.6 < kmh && t < 30) { g.stepHeadless(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: 0 }); t += 1 / 60; }
  const v0 = p.speed * 3.6, x0 = p.position.x, z0 = p.position.z, at = {};
  let s = 0;
  const chunk = () => {
    for (let i = 0; i < 120 && p.speed > 0.2 && s < 60; i++) {
      g.stepHeadless(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
      s += 1 / 60;
      for (const k of [40, 20, 5]) if (at[k] === undefined && p.speed * 3.6 < k) at[k] = +s.toFixed(1);
    }
    if (p.speed > 0.2 && s < 60) { setTimeout(chunk); return; }
    window.__coast = { v0: Math.round(v0), at, stopS: +s.toFixed(1), dist: Math.round(Math.hypot(p.position.x - x0, p.position.z - z0)), lift: window.__liftDrag ?? 'default' };
  };
  chunk();
}
