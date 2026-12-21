// An engine on a call with your car stood in its way: "Fire engines still seem to stop for me, even if I'm like a normal car."
//   const m = await import('/tests/givecar.js');  m.giveCar()        // on a loaded map, you in a car; window.__gc
// Your car is stood across the middle of a straight stretch of road 60 m ahead of an engine sent 200 m on. How slow the engine gets
// after it is under way, whether it gets past, how far off the road it goes, how hard it hits you.
export function giveCar(tries = 6) {
  const G = window.__game, out = window.__gc = [];
  const yawOf = (x, z) => Math.atan2(x, z);
  let found = 0, k = 0;
  for (const e of G.graph.edges) {
    if (found >= tries) break;
    if (e.length < 260 || (k++ % 3)) continue;
    const a = G.graph.pointAt(e, 20), b = G.graph.pointAt(e, 80), c = G.graph.pointAt(e, 220);
    const straight = Math.abs(a.tx * b.tx + a.tz * b.tz);
    if (straight < 0.98) continue;
    found++;
    const em = G.emergency, r = em.engines[found % em.engines.length], v = r.v, p = G.player;
    const y = (q) => G.groundAt(q.x, q.z) + 1;
    v.teleport({ x: a.x, y: y(a), z: a.z }, yawOf(a.tx, a.tz));
    v.setVelocity({ x: 0, y: 0, z: 0 });
    p.teleport({ x: b.x, y: y(b), z: b.z }, yawOf(b.tx, b.tz) + 0.3);
    p.setVelocity({ x: 0, y: 0, z: 0 });
    r.send({ x: c.x, z: c.z }, 1e9);
    let slow = 99, off = 0, hit = 0, got = 0, t = 0, dmg = p.damage;
    for (; t < 40 && !got; t += 0.25) {
      G.stepHeadless(0.25, { handbrake: 1, brake: 1, throttle: 0, steer: 0 });
      const d = Math.hypot(v.position.x - a.x, v.position.z - a.z);
      if (t > 4 && d < 110) slow = Math.min(slow, v.speed);
      const ne = G.graph.nearestEdge(v.position.x, v.position.z, 40);
      if (ne) off = Math.max(off, ne.dist - ne.edge.width / 2);
      if (d > 110) got = +t.toFixed(1);
    }
    hit = +(p.damage - dmg).toFixed(2);
    out.push({ road: e.name || e.id, passedAt: got, slowest: +slow.toFixed(1), offRoad: +off.toFixed(1), damage: hit, pushes: r.pushes || 0, passes: r.passes || 0 });
    r.goHome();
  }
  return out;
}
