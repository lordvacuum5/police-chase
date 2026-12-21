// What a car does driven flat out, hands off the wheel, straight up rough steep ground: "it's just pretty weird physics when you're
// going up these big hills and stuff."   const m = await import('/tests/hillfeel.js?v=' + Date.now());  m.hillFeel()
// The same 24 slopes every time (hop.js's finder). Per run of 8 s: shifts (gear changes), off (s with all four wheels off), yaw (how
// far the nose turned, degrees, nobody steering), rolled, climbed (m gained), stuck (ended under 2 m/s), kicks (a step taking or
// giving more than 2.5 m/s up, or 4 m/s of the speed along).
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }

export function slopes(g, n = 24, lo = 0.2, hi = 0.7, seed = 11) {
  const r = rng(seed), out = [], H = (x, z) => g.sim.heightAt(x, z), map = g.world.__map;
  for (let k = 0; k < 40000 && out.length < n; k++) {
    const x = (r() * 2 - 1) * 1200, z = (r() * 2 - 1) * 1200, a0 = r() * Math.PI * 2;
    const gx = (H(x + 15, z) - H(x - 15, z)) / 30, gz = (H(x, z + 15) - H(x, z - 15)) / 30, grade = Math.hypot(gx, gz);
    if (grade < lo || grade > hi) continue;
    const ux = gx / grade, uz = gz / grade, a = Math.atan2(ux, uz) + (a0 - Math.PI) * 0.15;
    let clear = true;
    for (let s = -5; s <= 60; s += 5) {
      const px = x + Math.sin(a) * s, pz = z + Math.cos(a) * s;
      if (map && map.waterAt && typeof map.waterAt(px, pz) === 'number') clear = false;
      const e = g.graph.nearestEdge(px, pz, 12);
      if (e && e.dist < 9) clear = false;
      if (g.sim.world.__trunks) { const c = g.sim.world.__trunks.get(Math.floor(px / 10) * 100003 + Math.floor(pz / 10)); if (c) clear = false; }
    }
    if (clear) out.push({ x, z, a, grade });
  }
  return out;
}

export function hillFeel({ n = 24, secs = 8 } = {}) {
  const g = window.__game, p = g.player, dt = 1 / 60;
  window.__noIdleCam = true; g.paused = true;
  g.onBusted = () => { g.outcome = null; };
  const list = slopes(g, n), tot = { runs: list.length, shifts: 0, off: 0, yaw: 0, rolled: 0, climbed: 0, stuck: 0, kicks: 0 };
  for (const s of list) {
    p.repair(); g.heat.value = 0;
    p.teleport({ x: s.x, y: g.sim.heightAt(s.x, s.z) + 1, z: s.z }, s.a);
    p.setVelocity({ x: 0, y: 0, z: 0 });
    g.stepHeadless(0.6, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    const y0 = p.position.y, h0 = Math.atan2(p.forward.x, p.forward.z);
    let gear = p.gear, vy = p.linvel.y, along = 0;
    for (let t = 0; t < secs; t += dt) {
      g.stepHeadless(dt, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
      if (p.gear !== gear) { tot.shifts++; gear = p.gear; }
      if (p.wheels.every((w) => !w.grounded)) tot.off += dt;
      const a2 = Math.hypot(p.linvel.x, p.linvel.z);
      if (Math.abs(p.linvel.y - vy) > 2.5 || along - a2 > 4) tot.kicks++;
      vy = p.linvel.y; along = a2;
      if (p.up.y < 0.3) { tot.rolled++; break; }
    }
    let d = Math.atan2(p.forward.x, p.forward.z) - h0;
    tot.yaw += Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI;
    tot.climbed += p.position.y - y0;
    if (p.speed < 2) tot.stuck++;
  }
  for (const k of ['off', 'yaw', 'climbed']) tot[k] = Math.round(tot[k] * 10) / 10;
  return { car: p.specKey, ...tot };
}
