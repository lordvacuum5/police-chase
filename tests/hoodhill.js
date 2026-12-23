// The bonnet view over hills and landings: how far the camera moves about within the drawn body (it should ride with it), driving flat out over a crest
// line and dropped from 3 m. `low`: the furthest down it came in the body against where it rides on the flat, m.
export async function run() {
  const g = window.__game, p = g.player, c = g.camera3, out = {};
  const T = await import('/vendor/three.module.min.js'), q = new T.Vector3();
  g.paused = true; window.__noIdleCam = true; g.restart(); g.heat.value = 0;
  for (let i = 0; i < 12 && !c.onHood; i++) (c.cycle || c.next || c.toggle).call(c);
  if (!c.onHood) return 'no bonnet view: ' + Object.getOwnPropertyNames(Object.getPrototypeOf(c)).join();
  const M = await import('/tests/gaproad.js?3'), L = M.line().pts;
  for (const old of [true, false]) {
    window.__oldHoodLift = old;
    const ys = []; let flat = null;
    for (const [i, up] of [[40, 0.9], [250, 3.5], [430, 3.5], [560, 4.5]]) {
      const a = L[i], b = L[i + 3]; p.repair();
      p.teleport({ x: a.x, y: g.sim.heightAt(a.x, a.z) + up, z: a.z }, Math.atan2(b.x - a.x, b.z - a.z));
      for (let k = 0; k < 45; k++) {
        g.stepHeadless(1 / 30, { throttle: up < 1 ? 0 : 1, brake: 0, steer: 0, handbrake: 0 }); g._render(1 / 30);
        q.copy(g.camera.position); p.view.updateMatrixWorld(); p.view.worldToLocal(q);
        if (k > 8) ys.push(q.y); if (up < 1 && k === 44) flat = q.y;
      }
      await new Promise((r) => setTimeout(r));
    }
    out[old ? 'before' : 'now'] = { flat: +flat.toFixed(2), low: +(Math.min(...ys) - flat).toFixed(2), high: +(Math.max(...ys) - flat).toFixed(2) };
  }
  window.__oldHoodLift = false;
  return out;
}
