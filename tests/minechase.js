// The police after you down the old mine (ai/minerun.js), on Saltmouth.
//   const m = await import('/tests/minechase.js');  await m.sit('d2', 3, 100)     // parked at a node of it
//   await m.drive(['a','a1','a2','h','n1','n2','k','e1','e2','c1','c'], 3, 12)    // driven through at 12 m/s, then on outside
// first: s to a unit within 12 m; ins: most of them down there at once; stuck: the longest any was stopped down there, > 15 m off you, s.
// window.__noMineRun: as before.
const nap = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const NAMES = ['a', 'b', 'c', 'a1', 'b1', 'c1', 'h', 'k', 'n1', 'n2', 's1', 's2', 'e1', 'e2', 'd1', 'd2', 'a2', 'b2'];

function begin(at, to, stars) {
  const g = window.__game, W = g.world.__map.mineWays, p = () => g.player;
  g.paused = true; window.__noIdleCam = true; g.outcome = null; g.restart(); g.onBusted = () => { g.outcome = null; window.__mc.busts++; };
  const node = (k) => { const n = W.nodes[NAMES.indexOf(k)]; return { x: n.x, z: n.z, y: n.y === undefined ? g.sim.heightAt(n.x, n.z) : n.y }; };
  const a = node(at), b = to ? node(to) : { x: a.x + 5, z: a.z };
  p().teleport({ x: a.x, y: a.y + 0.9, z: a.z }, Math.atan2(b.x - a.x, b.z - a.z)); p().setVelocity({ x: 0, y: 0, z: 0 });
  g.heat.value = stars + 0.05;
  window.__mc = { busts: 0, first: null, ins: 0, seen: 0, n: 0, stuck: 0, where: null, rec: [], still: new Map(), bad: 0 };
  return { g, node };
}

function tick(t, stars, known) {
  const g = window.__game, S = window.__mc, p = g.player, map = g.world.__map, us = g.dispatcher.units;
  g.heat.value = Math.max(g.heat.value, stars + 0.05); p.damage = 0;
  if (known) g.dispatcher.knowledge.timeSinceSeen = Math.min(g.dispatcher.knowledge.timeSinceSeen, 1);
  let ins = 0, near = Infinity;
  for (const u of us) {
    const v = u.vehicle, q = v.position, d = q.distanceTo(p.position), here = map.inMine(q.x, q.z, q.y);
    if (here) ins++;
    near = Math.min(near, d);
    const st = here && v.speed < 0.5 && d > 15 && !v.disabled ? (S.still.get(u) || 0) + 0.1 : 0;
    S.still.set(u, st);
    if (st > S.stuck) { S.stuck = st; S.where = [Math.round(q.x), Math.round(q.z), u._mode, u.role]; }
    if (q.y < -20) S.bad++;
  }
  S.ins = Math.max(S.ins, ins); S.n++; if (g.dispatcher.knowledge.seen) S.seen++;
  if (S.first === null && near < 12) S.first = +t.toFixed(1);
  if (Math.round(t * 10) % 100 === 0) S.rec.push(`${Math.round(t)}s in ${ins}/${us.length} near ${Math.round(near)}${g.dispatcher.knowledge.seen ? ' seen' : ''}`);
}
const out = (S) => ({ first: S.first, ins: S.ins, seen: Math.round(100 * S.seen / S.n) + '%', stuck: +S.stuck.toFixed(1), where: S.where, busts: S.busts, bad: S.bad, rec: S.rec, err: window.__game.updateErrors ? String(window.__game.updateError.stack || window.__game.updateError).slice(0, 400) : 0 });

export async function sit(at = 'h', stars = 3, secs = 100, known = true) {
  const { g } = begin(at, null, stars);
  for (let t = 0; t < secs; t += 0.1) { g.stepHeadless(0.1, { throttle: 0, brake: 1, steer: 0, handbrake: 1 }); tick(t, stars, known); if (Math.round(t * 10) % 5 === 0) await nap(); }
  return out(window.__mc);
}

export async function drive(way, stars = 3, pace = 12, secs = 120, known = false) {
  const { g, node } = begin(way[0], way[1], stars), p = g.player, pts = way.map(node);
  let i = 1, stuck = 0, back = 0, done = null;
  for (let t = 0; t < secs; t += 0.1) {
    let c = { throttle: 0, brake: 1, steer: 0, handbrake: 1 };
    if (i < pts.length) {
      const dx = pts[i].x - p.position.x, dz = pts[i].z - p.position.z, d = Math.hypot(dx, dz);
      if (d < 5) { i++; if (i >= pts.length) done = +t.toFixed(1); }
      let e = Math.atan2(dx, dz) - Math.atan2(p.forward.x, p.forward.z); e = Math.atan2(Math.sin(e), Math.cos(e));
      const want = Math.abs(e) > 0.5 ? 3 : d < 16 ? 6 : pace;
      if (stuck > 1.3 && back <= 0) { back = 1.2; stuck = 0; }
      if (back > 0) { back -= 0.1; c = { throttle: 0, brake: 1, steer: e > 0 ? -1 : 1, handbrake: 0 }; }
      else c = { throttle: p.speed < want ? 0.8 : 0, brake: p.speed > want + 2 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, e * 2)), handbrake: 0 };
      stuck = p.speed < 0.7 ? stuck + 0.1 : 0;
    }
    g.stepHeadless(0.1, c); tick(t, stars, known);
    if (Math.round(t * 10) % 5 === 0) await nap();
  }
  return { through: done, ...out(window.__mc) };
}

/** Chased in: n of them 25 m and more behind you, `way` from a mouth's gate on in; then stopped at its end, or out the other side. */
export async function follow(way, stars = 3, n = 3, pace = 15, secs = 60) {
  const g = window.__game, W = g.world.__map.mineWays, m = W.mouths[['a', 'b', 'c'].indexOf(way[0])], q = W.nodes[m.gate], a = W.nodes[m.node];
  const S0 = begin(way[0], way[1], stars), p = g.player, l = Math.hypot(a.x - q.x, a.z - q.z), ux = (a.x - q.x) / l, uz = (a.z - q.z) / l, h = Math.atan2(ux, uz);
  const y = (x, z) => g.sim.heightAt(x, z) + 0.9;
  p.teleport({ x: q.x, y: y(q.x, q.z), z: q.z }, h);
  p.setVelocity({ x: ux * 12, y: 0, z: uz * 12 });
  const mine = [];
  for (let i = 0; i < n; i++) {
    const x = q.x - ux * (16 + 9 * i), z = q.z - uz * (16 + 9 * i), u = g.spawnUnitAt({ x, y: y(x, z), z }, h, 'patrol');
    if (u) { if (!g.dispatcher.units.includes(u)) g.dispatcher.units.push(u); mine.push(u); }
  }
  const pts = way.map(S0.node); let i = 0, back = 0, stuck = 0, done = null; const gap = [];
  for (let t = 0; t < secs; t += 0.1) {
    let c = { throttle: 0, brake: 1, steer: 0, handbrake: 1 };
    if (i < pts.length) {
      const dx = pts[i].x - p.position.x, dz = pts[i].z - p.position.z, d = Math.hypot(dx, dz);
      if (d < 5 && ++i >= pts.length) done = +t.toFixed(1);
      let e = Math.atan2(dx, dz) - Math.atan2(p.forward.x, p.forward.z); e = Math.atan2(Math.sin(e), Math.cos(e));
      const want = Math.abs(e) > 0.5 ? 3 : d < 16 ? 6 : pace;
      if (stuck > 1.3 && back <= 0) { back = 1.2; stuck = 0; }
      if (back > 0) { back -= 0.1; c = { throttle: 0, brake: 1, steer: e > 0 ? -1 : 1, handbrake: 0 }; }
      else c = { throttle: p.speed < want ? 0.8 : 0, brake: p.speed > want + 2 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, e * 2)), handbrake: 0 };
      stuck = p.speed < 0.7 ? stuck + 0.1 : 0;
    }
    g.stepHeadless(0.1, c); tick(t, stars, false);
    if (Math.round(t * 10) % 50 === 0) gap.push(mine.map((u) => Math.round(u.vehicle.position.distanceTo(p.position))).join('/'));
    if (Math.round(t * 10) % 5 === 0) await nap();
  }
  return { n: mine.length, through: done, gap: gap.join(' '), ...out(window.__mc) };
}
