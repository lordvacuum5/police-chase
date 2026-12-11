// Being the police on your own, drive into traffic cars: do they pull over (hazards) or make off? (Suspects._hitPlayer, _youHitThem.)
// "If I hit a vehicle when I'm a police car, they don't put their hazards on. They should still put their hazards on and pull over."
//   sessionStorage pc.side = 'police', load a map;  const m = await import('/tests/policehit.js');  m.run(4) a few times  -> window.__ph
// window.__oldPoliceHit = true for how it was (a quarter made off, whoever hit whom).
export function run(n = 4) {
  const g = window.__game, p = g.player;
  g.paused = true;
  const r = window.__ph || (window.__ph = { pulled: 0, ran: 0, missed: 0 });
  for (let k = 0; k < n; k++) {
    p.teleport(g.startPlace.position, g.startPlace.heading); p._readState(); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
    let c = null;
    for (let w = 0; w < 10 && !c; w++) {
      g.stepHeadless(1, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      c = g.traffic.cars.find((x) => x.v && !x.v.removed && !x.v.isSuspect && !x.crash && !x.v.dormant) || g.traffic.cars.find((x) => x.v && !x.v.removed && !x.v.isSuspect && !x.crash);
    }
    if (!c) { r.missed++; continue; }
    const v = c.v, f = p.forward;
    if (v.dormant) g.traffic._wake(c);
    v.teleport({ x: p.position.x + f.x * 12, y: p.position.y + 0.2, z: p.position.z + f.z * 12 }, Math.atan2(f.x, f.z) + 1.2);
    v._readState(); v.setVelocity({ x: 0, y: 0, z: 0 }); v._readState();
    let hit = false;
    for (let i = 0; i < 100 && !hit; i++) {
      const dx = v.position.x - p.position.x, dz = v.position.z - p.position.z;
      const side = dx * p.left.x + dz * p.left.z;
      g.stepHeadless(0.05, { throttle: 1, brake: 0, steer: Math.max(-1, Math.min(1, side * 0.3)), handbrake: 0 });
      hit = g.suspects.list.some((s) => s.v === v);
    }
    g.stepHeadless(0.5, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
    const s = g.suspects.list.find((x) => x.v === v);
    if (!s) r.missed++;
    else if (s.why === 'crash') r.pulled++;
    else r.ran++;
  }
  return r;
}
