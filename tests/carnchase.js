// Police on Saltmouth's Carn Road: you parked on the hairpins (`frac` of the way up the road's height range, on the west or east side),
// two stars, and `secs` s of the chase. Every 0.25 s each unit's place: how many reached you (within 30 m) and when; how many were
// stuck (under 1 m/s for 6 s, further than 60 m); and the jumps -- on the mountain roads, a unit whose height changed faster than 6 m/s
// or that was more than 1.2 m over the ground under it ("on the windy road ... it's a bit glitchy and kind of jumped around a bit").
//   const m = await import('/tests/carnchase.js?v=' + Date.now()); await m.run()
export async function run({ frac = 0.6, side = 'west', secs = 90, stars = 2, tag = 'carn' } = {}) {
  const g = window.__game, p = g.player;
  const pts = [];
  for (const e of g.graph.edges) {
    if (e.dead || e.tag !== tag) continue;
    for (const q of e.pts || e.points || []) if ((side === 'west') === (q.x < 120)) pts.push({ x: q.x, z: q.z, y: g.sim.heightAt(q.x, q.z), e });
  }
  pts.sort((a, b) => a.y - b.y);
  const at = pts[Math.floor(frac * (pts.length - 1))];
  const nx = pts[Math.min(pts.length - 1, pts.indexOf(at) + 1)];
  const heading = Math.atan2(nx.x - at.x, nx.z - at.z);
  p.repair();
  p.teleport({ x: at.x, y: at.y + 0.9, z: at.z }, heading);
  g.stepHeadless(0.5, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
  g.heat.bump(stars, 'test');
  if (g.heat.value < stars) g.heat.value = stars;
  const track = new Map();
  let t = 0, jumps = 0, air = 0;
  const jumpAt = [];
  while (t < secs) {
    // Kept in sight, as air support marking you would (Dispatcher: markedAt), so the chase does not cool to a search.
    g.dispatcher.markedAt = g.clock;
    g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    t += 0.25;
    for (const u of g.dispatcher.units) {
      const v = u.vehicle;
      if (!v || v.removed) continue;
      let r = track.get(v);
      if (!r) {
        track.set(v, (r = { first: t, reached: null, still: 0, stuck: false, y: v.position.y, last: '' }));
        // Who last gave it its route, for the stuck ones.
        const sp = u.driver.setPath.bind(u.driver), rec = r;
        u.driver.setPath = (q) => { rec.last = (q || []).length + ' ' + new Error().stack.split('\n').slice(2, 4).map((l) => l.trim().split(' ')[1] + ':' + l.split(':').slice(-2)[0]).join('<'); sp(q); };
      }
      const d = Math.hypot(v.position.x - p.position.x, v.position.z - p.position.z);
      if (d < 30 && r.reached === null) r.reached = +(t - r.first).toFixed(1);
      r.still = v.speed < 1 && d > 60 ? r.still + 0.25 : 0;
      if (r.still > 6 && !r.stuck) { r.stuck = true;
        // What holds it: who it is, what its driver says, and the nearest other car.
        let near = 999, who = '';
        for (const o of g.vehicles) { if (o === v || o.removed) continue; const q = Math.hypot(o.position.x - v.position.x, o.position.z - v.position.z); if (q < near) { near = q; who = o === p ? 'you' : o.isPolice ? 'police' : 'car'; } }
        const dr = u.driver, caps = Object.entries(dr.caps || {}).filter((e) => typeof e[1] === 'number').sort((x, y) => x[1] - y[1]).slice(0, 2).map((e) => e[0] + ':' + e[1].toFixed(1));
        r.stuckAt = [Math.round(v.position.x), Math.round(v.position.z), Math.round(d), u.role, u.state || '', caps.join(' '), who + ' ' + near.toFixed(1), +v.controls.throttle.toFixed(1), +v.controls.brake.toFixed(1), dr.reverseTimer > 0 ? 'rev' : '', dr.path.length, +v.up.y.toFixed(2), u._mode, r.last]; }
      const onCarn = g.graph.edgesNear(v.position.x, v.position.z, 12).some((e) => e.tag === 'carn' || e.tag === 'pass');
      const vy = Math.abs(v.position.y - r.y) / 0.25, over = v.position.y - g.sim.heightAt(v.position.x, v.position.z) - v.spec.dims.h * 0.5;
      if (onCarn && vy > 6) { jumps++; if (jumpAt.length < 8) jumpAt.push([Math.round(v.position.x), Math.round(v.position.z), +vy.toFixed(1), +t.toFixed(1)]); }
      if (onCarn && over > 1.2) air++;
      r.y = v.position.y;
    }
  }
  const rs = [...track.values()];
  return { at: [Math.round(at.x), Math.round(at.z), Math.round(at.y)], units: rs.length, reached: rs.filter((r) => r.reached !== null).map((r) => r.reached),
    stuck: rs.filter((r) => r.stuck).map((r) => r.stuckAt), jumps, air, jumpAt, busted: !!g.outcome, heat: g.heat.value };
}
