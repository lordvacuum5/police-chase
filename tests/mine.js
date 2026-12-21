// Every way through the old mine driven: does the car get through, and does it stay under the ground? A simple follower at 8 m/s.
//   const m = await import('/tests/mine.js?v=' + Date.now());  await m.driveMine()     // on Saltmouth
const WAYS = {
  'a to c': [[-290, -558], [-262, -560], [-175, -566], [-110, -600], [-60, -630], [30, -575], [105, -630], [170, -660], [265, -640], [350, -565], [430, -545], [480, -545], [505, -545], [531, -545], [556, -545]],
  'b to the end': [[-290, -747], [-262, -745], [-172, -738], [-108, -685], [-20, -715], [85, -735], [200, -765], [167, -828]],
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
      p.teleport({ x: x0, y: g.sim.heightAt(x0, z0, 40) + 0.9, z: z0 }, Math.atan2(x1 - x0, z1 - z0));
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

/** In at each mouth as you would drive it: the car's height over the mine's floor, and the camera's. `rise` > 0.6 is a lift. */
export async function enterMine({ pace = 12, secs = 14 } = {}) {
  const g = window.__game, p = g.player, map = g.world.__map;
  window.__noIdleCam = true; g.paused = true;
  const ways = { a: [[-300, -558], [-262, -560], [-175, -566]], b: [[-300, -748], [-262, -745], [-172, -738]], c: [[568, -545], [531, -545], [430, -545]] };
  const out = {};
  for (const [name, w] of Object.entries(ways)) {
    const [x0, z0] = w[0];
    p.repair(); g.heat.value = 0;
    p.teleport({ x: x0, y: g.sim.heightAt(x0, z0) + 0.9, z: z0 }, Math.atan2(w[1][0] - x0, w[1][1] - z0));
    p.setVelocity({ x: 0, y: 0, z: 0 });
    g.camera3.snapTo(p);
    let i = 1, lift = 0, liftAt = null, camOut = 0, camHigh = 0, under = 0, air = 0;
    for (let t = 0; t < secs && i < w.length; t += 1 / 30) {
      const [tx, tz] = w[i], dx = tx - p.position.x, dz = tz - p.position.z;
      if (Math.hypot(dx, dz) < 5) { i++; continue; }
      let e = Math.atan2(dx, dz) - Math.atan2(p.forward.x, p.forward.z);
      e = Math.atan2(Math.sin(e), Math.cos(e));
      g.stepHeadless(1 / 30, { throttle: p.speed < pace ? 0.7 : 0, brake: 0, steer: Math.max(-1, Math.min(1, e * 2)), handbrake: 0 });
      g.camera3.update(1 / 30, p, {});
      const f = map.mineFloor(p.position.x, p.position.z), over = p.position.y - f;
      if (t > 0.5 && over > lift) { lift = over; liftAt = [Math.round(p.position.x), Math.round(p.position.z)]; }
      if (p.wheels.every((q) => !q.grounded)) air += 1 / 30;
      if (map.inMine(p.position.x, p.position.z, p.position.y)) {
        under += 1 / 30;
        const c = g.camera.position;
        if (c.y > f + 6) camHigh += 1 / 30;
        if (map.mineOut(c.x, c.z) > 0) camOut += 1 / 30;
      }
    }
    out[name] = { got: `${i}/${w.length}`, lift: +lift.toFixed(2), liftAt, air: +air.toFixed(2), under: +under.toFixed(1), camOut: +camOut.toFixed(2), camHigh: +camHigh.toFixed(2) };
  }
  return out;
}

/**
 * Holes in the rock: from the middle of every run, looking six ways, the sky and the mountain taken away and the background magenta --
 * any magenta is nothing where there should be rock. Away from the mouths only. Returns the worst views.
 */
export async function holes() {
  const g = window.__game, THREE = await import('three');
  const { planMine } = await import('/src/world/mine.js');
  g.paused = true;
  const hide = ['sky', 'terrain'].map((n) => g.scene.getObjectByName(n)).filter(Boolean);
  const bg = g.scene.background, fog = g.scene.fog, size = 96;
  const rt = new THREE.WebGLRenderTarget(size, size), px = new Uint8Array(size * size * 4);
  const cam = new THREE.PerspectiveCamera(80, 1, 0.1, 2000);
  hide.forEach((o) => { o.visible = false; });
  g.scene.background = new THREE.Color(0xff00ff); g.scene.fog = null;
  const bad = [];
  let views = 0;
  const map = g.world.__map;
  for (const [i, r] of planMine().entries()) {
    const [a, b] = r.pts, L = Math.hypot(b.x - a.x, b.z - a.z), dx = (b.x - a.x) / L, dz = (b.z - a.z) / L;
    for (let s = 8; s < L - 2; s += 9) {
      const x = a.x + dx * s, z = a.z + dz * s, y = map.mineFloor(x, z) + 2.2;
      if (map.heightAt(x, z) !== undefined && g.sim.heightAt(x, z) - y < 12) continue;     // by a mouth: daylight is right
      for (const [ux, uy, uz] of [[dx, 0, dz], [-dx, 0, -dz], [-dz, 0, dx], [dz, 0, -dx], [dz * 0.6, 0.8, -dx * 0.6], [-dz * 0.6, 0.8, dx * 0.6]]) {
        cam.position.set(x, y, z); cam.lookAt(x + ux, y + uy, z + uz); cam.updateMatrixWorld();
        g.renderer.setRenderTarget(rt); g.renderer.render(g.scene, cam); g.renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
        let n = 0;
        for (let k = 0; k < px.length; k += 4) if (px[k] > 200 && px[k + 1] < 40 && px[k + 2] > 200) n++;
        views++;
        if (n > 4) bad.push({ run: i, x: Math.round(x), z: Math.round(z), look: [+ux.toFixed(1), +uy.toFixed(1), +uz.toFixed(1)], px: n });
      }
    }
  }
  g.renderer.setRenderTarget(null); rt.dispose();
  hide.forEach((o) => { o.visible = true; });
  g.scene.background = bg; g.scene.fog = fog;
  return { views, holed: bad.length, worst: bad.sort((p, q) => q.px - p.px).slice(0, 8) };
}
