// A fleeing civilian that has given up: does it stay put? "Sometimes if a civilian car is being chased, eventually sometimes
// they just stop where they are ... But if they don't instantly get busted, they just start reversing. They just reverse for
// ages, really fast."
//   const m = await import('/tests/gaveup.js');  m.gaveUp()   // window.__gu
// One suspect forced, its nerve gone, its units held 300 m off so nobody arrests it; then 10 s: left alone, and after a shove
// backwards at `shove` m/s. How far it went and the fastest it went backwards.
export async function gaveUp(opts = {}) {
  const { shove = 5 } = opts;
  const out = window.__gu = { done: false, runs: [] };
  try {
    for (let i = 0; i < 150 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 200));
    const g = window.__game, p = g.player, H = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
    g.paused = true;
    g.onBusted = () => { g.outcome = null; };
    for (let i = 0; i < 900 && g.traffic.cars.filter((c) => !c.v.dormant).length < 2; i++) g.stepHeadless(1 / 30, H);
    for (const sh of [0, shove]) {
      let c = null, far = -1;
      for (const t of g.traffic.cars) {
        if (t.v.dormant) continue;
        const r = Math.hypot(t.v.position.x - p.position.x, t.v.position.z - p.position.z);
        if (r > far) { far = r; c = t; }
      }
      const s = c && g.suspects.offence(c, 'bolt', null);
      if (!s) { out.runs.push('refused'); continue; }
      const v = s.v;
      const away = () => { for (const u of s.units) u.vehicle.teleport({ x: v.position.x + 300, y: u.vehicle.position.y + 3, z: v.position.z + 300 }, 0); };
      for (let i = 0; i < 60; i++) g.stepHeadless(1 / 30, H);
      s.nerve = 0;
      for (let i = 0; i < 150; i++) { away(); g.stepHeadless(1 / 30, H); }
      if (sh) { const f = v.forward; v.setVelocity({ x: -f.x * sh, y: 0, z: -f.z * sh }); }
      const p0 = v.position.clone();
      let back = 0;
      for (let i = 0; i < 300; i++) { away(); g.stepHeadless(1 / 30, H); back = Math.min(back, v.forwardSpeed); }
      out.runs.push({ shove: sh, gaveUp: !!s.gaveUp, moved: +v.position.distanceTo(p0).toFixed(1), fastestBack: +back.toFixed(1), gear: v.gear });
      await new Promise((r) => setTimeout(r));
    }
  } catch (e) {
    out.err = String(e.stack || e);
  }
  out.done = true;
  return out;
}
