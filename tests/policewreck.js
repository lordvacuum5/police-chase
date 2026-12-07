// How many rams it takes to wreck each police car, and what the wreck does. "I think the interceptors should have a bit less health
// ... The SUVs should have quite a lot of health, but I think the old interceptors should have, say, a little bit more health. I just
// think it should almost be easier to wreck the police cars."
//   const m = await import('/tests/policewreck.js');  m.policewreck({ kmh: 60 })   // window.__pw
// For each kind: a police car standing on a long straight road, your car `back` m behind it at `kmh`, again and again (both put back
// each time) until it is wrecked or `most` rams. Rams to wreck, and its damage after the first. Then, at `fast` km/h into a fresh one:
// how far it went, how far it turned and how far it rolled in the WATCH s after the hit; `side` from broadside, not behind.
export async function policewreck(opts = {}) {
  const { kmh = 60, fast = 110, side = false, most = 12, back = 30, kinds = ['patrol', 'cruiser', 'interceptor', 'unmarked', 'suv'], WATCH = 4 } = opts;
  const out = window.__pw = { done: false, kmh, rams: {}, first: {}, tumble: {} };
  try {
    for (let i = 0; i < 150 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 200));
    const g = window.__game, p = g.player, N = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    g.paused = true;
    g.heat.reset(); g.dispatcher.standDown();
    // The longest straight there is: an edge whose segments all point the same way.
    let best = null;
    for (const e of g.graph.edges) {
      if (e.elevated || e.bridge || !e.segs || e.segs.length < 30) continue;
      const a = e.segs[0], b = e.segs[e.segs.length - 1];
      const d0 = Math.atan2(a.b.x - a.a.x, a.b.z - a.a.z), d1 = Math.atan2(b.b.x - b.a.x, b.b.z - b.a.z);
      if (Math.abs(Math.atan2(Math.sin(d1 - d0), Math.cos(d1 - d0))) > 0.05) continue;
      const len = e.segs.length;
      if (!best || len > best.len) best = { e, len, head: d0 };
    }
    const s0 = best.e.segs[Math.floor(best.len * 0.6)].a, hd = best.head;
    const fx = Math.sin(hd), fz = Math.cos(hd);
    const away = () => { for (const u of g.dispatcher.units) if (u.vehicle) u.vehicle.teleport({ x: s0.x + 600, y: u.vehicle.position.y + 2, z: s0.z + 600 }, 0); };
    const put = (v, x, z) => v.teleport({ x, y: (g.sim.heightAt(x, z) || 0) + 0.7, z }, hd);
    const step = async (s) => { for (let i = 0; i < Math.round(s * 30); i++) { away(); g.stepHeadless(1 / 30, N); } await new Promise((r) => setTimeout(r)); };
    const ram = async (cop, speed) => {
      put(cop, s0.x, s0.z);
      put(p, s0.x - fx * back, s0.z - fz * back);
      cop.setVelocity({ x: 0, y: 0, z: 0 });
      await step(0.3);
      p.setVelocity({ x: fx * speed / 3.6, y: 0, z: fz * speed / 3.6 });
      await step(2.5);
    };
    for (const k of kinds) {
      const cop = g.createVehicle(k, k, { x: s0.x, y: 0, z: s0.z }, hd, { police: true });
      let n = 0;
      while (n < most && !cop.disabled && cop.damage < (cop.spec.wreckAt ?? 0.92)) {
        await ram(cop, kmh);
        n++;
        if (n === 1) out.first[k] = +cop.damage.toFixed(3);
        p.damage = 0; p.disabled = false;
      }
      out.rams[k] = cop.damage >= (cop.spec.wreckAt ?? 0.92) || cop.disabled ? n : `>${most}`;
      g.removeVehicle(cop);
      // Into a fresh one at speed, already one hit off wrecked: what the wreck does.
      const c2 = g.createVehicle(k, k, { x: s0.x, y: 0, z: s0.z }, hd, { police: true });
      c2.damage = Math.max(0, (c2.spec.wreckAt ?? 0.92) - 0.02);
      // `side`: it stands across the road, so you hit it broadside.
      const ax = fx, az = fz;
      put(c2, s0.x, s0.z);
      if (side) c2.teleport({ x: c2.position.x, y: c2.position.y, z: c2.position.z }, hd + Math.PI / 2);
      put(p, s0.x - ax * back, s0.z - az * back);
      await step(0.3);
      const q0 = c2.body.rotation(), at = { x: c2.position.x, z: c2.position.z };
      const yaw0 = Math.atan2(c2.forward.x, c2.forward.z);
      p.setVelocity({ x: ax * fast / 3.6, y: 0, z: az * fast / 3.6 });
      let turned = 0, rolled = 0, lastYaw = yaw0, upMin = 1;
      for (let i = 0; i < WATCH * 30; i++) {
        away(); g.stepHeadless(1 / 30, N);
        const y = Math.atan2(c2.forward.x, c2.forward.z);
        turned += Math.abs(Math.atan2(Math.sin(y - lastYaw), Math.cos(y - lastYaw)));
        lastYaw = y;
        const r = c2.body.rotation();
        const up = 1 - 2 * (r.x * r.x + r.z * r.z);
        upMin = Math.min(upMin, up);
        const w = c2.body.angvel();
        rolled += Math.abs(w.x * c2.forward.x + w.z * c2.forward.z) / 30;   // about its own fore-aft axis
        if (i % 30 === 29) await new Promise((r2) => setTimeout(r2));
      }
      out.tumble[k] = { wrecked: c2.disabled, moved: Math.round(Math.hypot(c2.position.x - at.x, c2.position.z - at.z)),
        sideways: Math.round(Math.abs((c2.position.x - at.x) * fz - (c2.position.z - at.z) * fx)), turnedDeg: Math.round(turned * 57.3),
        rolledDeg: Math.round(rolled * 57.3), upsideDown: upMin < 0 };
      void q0;
      g.removeVehicle(c2);
      p.damage = 0; p.disabled = false;
    }
  } catch (e) {
    out.err = String(e.stack || e);
  }
  out.done = true;
  return out;
}
