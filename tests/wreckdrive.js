// Damage and handling, on Saltmouth's Carn Tunnel (flat, straight, 500 m). For each damage level, from rest at full throttle:
//   free: the wheel left straight for 5 s -- how far it wandered sideways (the pull; its side fixed at +1 so runs compare);
//   held: a driver holding it to the middle for 9 s -- the speed reached and the time to 50 km/h.
// Reload between `window.__oldBend` and not.
//   const m = await import('/tests/wreckdrive.js?v=' + Date.now()); await m.run()
export async function run(levels = [0, 0.2, 0.34, 0.5, 0.75, 1], sign = 1) {
  const g = window.__game, out = [];
  const start = (d) => {
    const p = g.player;
    p.repair();
    p.teleport({ x: -110, y: 176, z: -232 }, Math.PI / 2);
    p.damage = d;
    p._pullSide = 1;
    for (let i = 0; i < 30; i++) g.stepHeadless(1 / 60, { throttle: 0, brake: 1, steer: 0 });
    return p;
  };
  for (const d of levels) {
    let p = start(d);
    for (let t = 0; t < 5; t += 1 / 60) g.stepHeadless(1 / 60, { throttle: 1, brake: 0, steer: 0 });
    const side = +(p.position.z + 232).toFixed(2);
    p = start(d);
    let t = 0, t50 = null;
    while (t < 9 && p.position.x < 360) {
      const err = p.position.z + 232, he = Math.atan2(p.forward.z, p.forward.x);
      const steer = Math.max(-1, Math.min(1, sign * (err * 0.2 + he * 2.5)));
      g.stepHeadless(1 / 60, { throttle: 1, brake: 0, steer });
      t += 1 / 60;
      if (t50 === null && p.speed * 3.6 >= 50) t50 = +t.toFixed(2);
    }
    out.push({ d, side, kmh: Math.round(p.speed * 3.6), t50, off: +(p.position.z + 232).toFixed(1) });
  }
  return out;
}
