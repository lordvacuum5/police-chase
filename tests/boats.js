// The boats (game/boats.js), on Saltmouth. In the browser console:
//
//   const b = await import('/tests/boats.js');
//   await b.jetty()            a car from the promenade onto the west arm, stopped by a boat, F: in it?
//   await b.beach({ kph })     in a launch at the beach: how far up it goes, and whether it backs off
//   b.board(kind)              straight into the boat of that kind (for the rest)
//
// stepHeadless: a brake-held start leaves the car in reverse, so everything drives up from rest.

const g = () => window.__game;

/** Steer at (x, z) for up to `secs`, at no more than `kph`; stop within `near` m. */
export function driveTo(x, z, { kph = 25, secs = 30, near = 3, stop = true } = {}) {
  const G = g(), p = G.player, dt = 0.1;
  for (let t = 0; t < secs; t += dt) {
    const dx = x - p.position.x, dz = z - p.position.z, d = Math.hypot(dx, dz);
    if (d < near) break;
    const want = Math.atan2(dx, dz), now = Math.atan2(p.forward.x, p.forward.z);
    let err = want - now;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    const v = (p.speed || 0) * 3.6, slow = Math.min(kph, 6 + d * 1.5);
    G.stepHeadless(dt, { throttle: v < slow ? 0.6 : 0, brake: v > slow + 5 ? 0.5 : 0, steer: Math.max(-1, Math.min(1, err * 2)), handbrake: 0 });
  }
  if (stop) for (let t = 0; t < 4 && (p.speed || 0) > 0.3; t += 0.1) G.stepHeadless(0.1, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
  return { x: Math.round(p.position.x), z: Math.round(p.position.z), y: +p.position.y.toFixed(2), d: Math.round(Math.hypot(x - p.position.x, z - p.position.z)) };
}

/** Press F and wait it out. */
export function pressF(secs = 4) {
  const G = g();
  G.steal.press();
  G.stepHeadless(secs, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
  return { in: G.player.isBoat || G.player.specKey, job: !!G.steal.job };
}

export async function jetty() {
  const G = g(), m = G.world.__map, arm = m.arms[0], root = arm[0];
  if (G.outcome) G.restart();
  const out = {};
  // On the promenade road in line with the arm's root.
  const e = G.graph.nearestEdge(root.x, root.z - 30, 80);
  const p = G.player, y = G.groundAt(e.x, e.z);
  p.teleport({ x: e.x, y: y + 1, z: e.z }, Math.atan2(root.x - e.x, root.z - e.z));
  p.setVelocity({ x: 0, y: 0, z: 0 });
  G.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
  out.start = [Math.round(e.x), Math.round(e.z)];
  out.root = driveTo(root.x, root.z + 4, { kph: 20 });
  // Along the arm to beside the first boat.
  const b0 = G.boats.boats.find((v) => v.isBoat === 'launch');
  let best = arm[0];
  for (const q of arm) if (Math.hypot(q.x - b0.position.x, q.z - b0.position.z) < Math.hypot(best.x - b0.position.x, best.z - b0.position.z)) best = q;
  for (const q of arm) { if (q === best) break; driveTo(q.x, q.z, { kph: 20, near: 4, stop: false }); }
  out.byBoat = driveTo(best.x, best.z, { kph: 15 });
  out.onArm = +(p.position.y - best.y).toFixed(2);
  out.toBoat = +Math.hypot(b0.position.x - p.position.x, b0.position.z - p.position.z).toFixed(1);
  out.f = pressF(1.5);
  out.f3 = pressF(0) && (G.stepHeadless(2.5, { throttle: 0, brake: 0, steer: 0, handbrake: 0 }), { in: G.player.isBoat || G.player.specKey });
  return out;
}

/** Straight into the nearest boat of `kind`, as if boarded. */
export function board(kind = 'launch') {
  const G = g(), v = G.boats.boats.find((b) => b.isBoat === kind && b !== G.player);
  if (!v) return 'none';
  const old = G.player;
  G.steal._leave(old);
  G.steal.left = G.steal.left.filter((x) => x !== v);
  v._boarded = true;
  G.player = v;
  G.camera3.snapTo(v);
  return kind;
}

/** In a boat 120 m off the harbour beach, at `kph` straight at it, full throttle for `secs`; then astern for `back` s. */
export async function beach({ kind = 'launch', kph = 30, secs = 10, back = 8, x = -650 } = {}) {
  const G = g();
  if (G.outcome) G.restart();
  if (!G.player.isBoat) board(kind);
  const p = G.player, lv = G.world.__map.waterAt(x, 520) ?? 0;
  p.teleport({ x, y: lv + 0.4, z: 520 }, Math.PI);
  p.setVelocity({ x: 0, y: 0, z: 0 });
  G.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
  p.setVelocity({ x: 0, y: 0, z: -kph / 3.6 });
  const rows = [], coast = (z) => { let c = 520; while (c > 300 && G.world.__map.waterAt(x, c) !== null && G.sim.heightAt(x, c) < lv) c -= 1; return c; };
  const cz = coast();
  for (let t = 0; t < secs; t += 1) {
    G.stepHeadless(1, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
    rows.push([t + 1, Math.round(p.speed * 3.6), +(cz - p.position.z).toFixed(1), p.boatWet, p.boatAground]);
  }
  const up = +(cz - p.position.z).toFixed(1);
  for (let t = 0; t < back; t += 1) {
    G.stepHeadless(1, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
    rows.push(['b' + (t + 1), Math.round(p.speed * 3.6), +(cz - p.position.z).toFixed(1), p.boatWet, p.boatAground]);
  }
  return { waterline: cz, up, after: +(cz - p.position.z).toFixed(1), rows };
}

/**
 * Fires the fire boat is called to, put out from where the route takes it (`pc.side` fire, `pc.fireVehicle` boat): how high over the
 * water, how far off, how long with the hose on whatever burns nearest, and whether it went out. "It was so high up ... I couldn't reach it."
 */
export async function putOut(n = 5, secs = 70) {
  const G = g(), em = G.emergency, sv = G.service, B = G.boats, rows = (window.__res = []);
  window.__noIdleCam = true; window.__putDone = false;
  if (G.planeCrash) G.planeCrash.update = () => {};
  em.planeComing = () => false;
  for (let i = 0; i < 600 && G.player.isBoat !== 'fire'; i++) G._update(1 / 60);     // aboard
  if (G.player.isBoat !== 'fire') { rows.push('not aboard'); window.__putDone = true; return rows; }
  const p = G.player;
  const aim = sv._aimHose;
  for (let k = 0; k < n; k++) {
    if (em.fire) em.fire = null;
    if (!em.startFire()) { rows.push('no fire'); continue; }
    const f = em.fire, s = B.shoreFor(f), w = B.map.waterAt(s.x, s.z) ?? 0;
    const row = { kind: f.kind, high: f.slots && Math.round(Math.max(...f.slots.map((t) => t.y)) - w), far: Math.round(Math.hypot(s.x - f.x, s.z - f.z)), reach: f.slots && f._boatReach + '/' + f.slots.length, out: null };
    p.teleport({ x: s.x, y: w + 0.4, z: s.z }, Math.atan2(f.x - s.x, f.z - s.z));
    for (let i = 0; i < secs * 60; i++) {
      sv._aimHose = function () { const c = em.nearestBurning(p.position.x, p.position.z, this.reach); this.aim = c ? { x: c.x, y: c.y ?? (G.groundAt(c.x, c.z)), z: c.z, wall: !c.roof && f.face ? { nx: f.face.nx, nz: f.face.nz } : null } : null; this.spraying = !!c; };
      G._update(1 / 60);
      // Nothing is drawn in here, and the nozzle is where the boat's model is: left in the middle of the map, so was the water.
      p.view.position.copy(p.position); p.view.quaternion.copy(p.body.rotation());
      if (!em.fire || em.fire !== f || em.fire.out) { row.out = +(i / 60).toFixed(0); break; }
      if (i % 60 === 0) await new Promise((r) => setTimeout(r));
    }
    rows.push(row);
  }
  sv._aimHose = aim; window.__putDone = true;
  return rows;
}
