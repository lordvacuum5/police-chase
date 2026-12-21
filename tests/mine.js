// Every way through the old mine driven: does the car get through, and does it stay under the ground? A simple follower at 8 m/s.
//   const m = await import('/tests/mine.js?v=' + Date.now());  await m.driveMine()     // on Saltmouth
const WAYS = {
  'a to c': [[-285, -558], [-250, -560], [-175, -566], [-110, -600], [-60, -630], [30, -575], [105, -630], [170, -660], [265, -640], [350, -565], [430, -545], [480, -545], [505, -545], [520, -545], [545, -545]],
  'b to the end': [[-285, -747], [-250, -745], [-172, -738], [-108, -685], [-20, -715], [85, -735], [200, -765], [167, -828]],
};
export async function driveMine({ pace = 8 } = {}) {
  const g = window.__game, p = g.player, map = g.world.__map;
  window.__noIdleCam = true; g.paused = true; g.onBusted = () => { g.outcome = null; };
  const yield_ = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const out = {};
  for (const [name, way] of Object.entries(WAYS)) {
    for (const backward of [false, true]) {
      const w = backward ? [...way].reverse() : way;
      const [x0, z0] = w[0], [x1, z1] = w[1];
      p.repair(); g.heat.value = 0;
      p.teleport({ x: x0, y: g.sim.heightAt(x0, z0, 45) + 0.9, z: z0 }, Math.atan2(x1 - x0, z1 - z0));
      p.setVelocity({ x: 0, y: 0, z: 0 });
      let i = 1, t = 0, stuck = 0, backs = 0, back = 0, inside = 0, over = 0, hits = 0, hit = p.lastImpactAt, where = null;
      while (i < w.length && t < 240) {
        const [tx, tz] = w[i], dx = tx - p.position.x, dz = tz - p.position.z, d = Math.hypot(dx, dz);
        if (d < 4.5) { i++; continue; }
        let e = Math.atan2(dx, dz) - Math.atan2(p.forward.x, p.forward.z);
        e = Math.atan2(Math.sin(e), Math.cos(e));
        const sp = p.speed, want = Math.abs(e) > 0.5 ? 3 : d < 14 ? 5 : pace;
        // Nose against the rock: astern a moment with the other lock, as you would.
        if (stuck > 1.5 && back <= 0 && backs < 12) { back = 1.3; backs++; stuck = 0; }
        if (back > 0) { back -= 0.1; g.stepHeadless(0.1, { throttle: 0, brake: 1, steer: e > 0 ? -1 : 1, handbrake: 0 }); }
        else g.stepHeadless(0.1, { throttle: sp < want ? 0.6 : 0, brake: sp > want + 2 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, e * 2)), handbrake: 0 });
        t += 0.1;
        if (map.inMine(p.position.x, p.position.z, p.position.y)) { inside += 0.1; if (p.position.y > g.sim.heightAt(p.position.x, p.position.z) + 3) over += 0.1; }
        if (p.lastImpactAt !== hit) { hit = p.lastImpactAt; hits++; }
        stuck = p.speed < 0.7 ? stuck + 0.1 : 0;
        if (stuck > 5) { where = [Math.round(p.position.x), Math.round(p.position.y), Math.round(p.position.z)]; break; }
        if (Math.round(t * 10) % 50 === 0) await yield_();
      }
      out[name + (backward ? ' back' : '')] = { got: `${i}/${w.length}`, s: Math.round(t), underground: Math.round(inside), over: Math.round(over), hits, backs, stuckAt: where };
    }
  }
  return out;
}
