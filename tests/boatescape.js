// Afloat and wanted: where the police boats come from, whether they lose you, the busted bar, the dots on the map.
//   const m = await import('/tests/boatescape.js');  await m.come(3)   await m.hide(1)   await m.bust()     // Saltmouth, or the city's river
// window.__oldBoatEyes: they know where you are wherever you are, as it was.
import { start, go } from '/tests/boatchase.js';
const nap = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const err = (g) => (g.updateErrors ? String((g.updateError && g.updateError.stack) || g.updateError).slice(0, 300) : 0);

/** Each boat: how far off it was put, how near the edge, whether the camera was on it, and when it had you in sight. */
export async function come(stars = 3, secs = 60) {
  const g = window.__game, b = g.boats, out = { boats: [], max: 0 };
  start('launch', stars);
  const seen = new Set(), t0 = g.clock;
  let slow = 0;
  for (let t = 0; t < secs && !g.outcome; t += 0.25) {
    const a = performance.now();
    go(0.25); slow = Math.max(slow, performance.now() - a);
    g.player.damage = 0;
    for (const f of b.force) if (!seen.has(f)) {
      seen.add(f);
      f.rec = { at: +(g.clock - t0).toFixed(1), off: Math.round(f.v.position.distanceTo(g.player.position)), x: Math.round(f.v.position.x), z: Math.round(f.v.position.z), inView: g.inView(f.v.position), here: null };
      out.boats.push(f.rec);
    }
    for (const f of b.force) if (f.rec && f.rec.here === null && f.coming === 0) f.rec.here = +(g.clock - t0).toFixed(1);
    out.max = Math.max(out.max, b.force.length);
    if (Math.round(t * 4) % 8 === 0) await nap();
  }
  return { ...out, slowestQuarterSecond: Math.round(slow), outcome: g.outcome, disguised: !!(g.known && g.known.disguised), edge: b._edge().length, err: err(g) };
}

/** Got clean away from them `far` m by water, and lying still: does the search run out? */
export async function hide(stars = 1, secs = 120) {
  const g = window.__game, b = g.boats;
  start('launch', stars);
  for (let t = 0; t < 45 && !(b.force.length && !b.coming); t += 1) { go(1); g.player.damage = 0; await nap(); }
  if (g.outcome) return { early: g.outcome };
  // Somewhere well inside the map, not where the next one turns up, and out of all their sight: tucked in behind the land, the furthest off.
  const p = g.player, edge = b._edge(), at = [];
  for (let i = 0; i < 4000; i++) {
    const x = (Math.random() - 0.5) * 2800, z = (Math.random() - 0.5) * 2800;
    if (!b._seaSpot(x, z) || edge.some((q) => Math.hypot(q.x - x, q.z - z) < 300)) continue;
    if (b.force.some((f) => b._lineOpen(f.v.position, { x, z }))) continue;
    at.push({ q: { x, z }, d: Math.min(...b.force.map((f) => Math.hypot(f.v.position.x - x, f.v.position.z - z))) });
  }
  const far = at.sort((x, y) => y.d - x.d)[0];
  if (!far) return { nowhere: true };
  p.teleport({ x: far.q.x, y: b.map.waterAt(far.q.x, far.q.z) + 0.4, z: far.q.z }, 0); p.setVelocity({ x: 0, y: 0, z: 0 });
  let t = 0, lost = null, near = Infinity;
  for (; t < secs && !g.outcome && g.heat.value > 0; t += 0.5) {
    g.stepHeadless(0.5, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    if (lost === null && !g.dispatcher.inContact) lost = t;
    near = Math.min(near, ...b.force.map((f) => f.v.position.distanceTo(p.position)));
    if (Math.round(t * 2) % 8 === 0) await nap();
  }
  return { stars, awayBy: Math.round(far.d), lostAt: lost, nearest: Math.round(near), endedAt: t, heat: +g.heat.value.toFixed(2), escapes: g.heat.escapes, outcome: g.outcome, boats: b.force.length, err: err(g) };
}

/** Stopped with one alongside: the bar up, and how long to busted. */
export async function bust(stars = 2) {
  const g = window.__game, b = g.boats;
  start('launch', stars);
  let shown = null, t = 0, from = null;
  const bar = g.hud.bustEl;
  for (; t < 90 && !g.outcome; t += 0.1) {
    g.heat.value = Math.max(g.heat.value, stars + 0.05);
    g.stepHeadless(0.1, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    if (from === null && g.heat.bustTimer > 0) from = t;
    if (shown === null) { g.hud.update(0.1, g.player, g.heat, g.dispatcher); if (bar.classList.contains('on')) shown = t; }
    if (Math.round(t * 10) % 20 === 0) await nap();
  }
  return { bustStarted: from && +from.toFixed(1), barShown: shown && +shown.toFixed(1), busted: +t.toFixed(1), outcome: g.outcome, boats: b.force.length, err: err(g) };
}

/** Wanted, in a car along the shore road at `pace` m/s: does a police boat come, and keep level? `road` the name of it. */
export async function shadow(road = 'Esplanade', stars = 2, secs = 70, pace = 15) {
  const g = window.__game, b = g.boats;
  if (g.outcome || g.player.isBoat) g.restart();
  b.reset(); g.heat.value = stars + 0.05;
  const es = g.graph.edges.filter((e) => !e.dead && String(e.name || '').includes(road)).sort((x, y) => y.length - x.length).slice(0, 1), p = g.player;
  if (!es.length) return { roads: [...new Set(g.graph.edges.map((e) => e.name))].slice(0, 80) };
  const pts = [];
  for (const e of es) for (let s = 0; s < e.length; s += 4) pts.push(g.graph.pointAt(e, s));
  const wide = (k) => Math.max(...pts.map((q) => q[k])) - Math.min(...pts.map((q) => q[k])), ax = wide('x') > wide('z') ? 'x' : 'z';
  pts.sort((x, y) => x[ax] - y[ax]);
  let d = 0, L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const all = L[L.length - 1], rec = [];
  let first = null, slow = 0;
  for (let t = 0; t < secs && !g.outcome; t += 0.1) {
    d += pace * 0.1;
    const w = d % (all * 2), s = w > all ? all * 2 - w : w, dir = w > all ? -1 : 1;
    let i = L.findIndex((q) => q >= s); if (i < 1) i = 1;
    const q = pts[i], o = pts[i - 1], l = Math.hypot(q.x - o.x, q.z - o.z) || 1, vx = (q.x - o.x) / l * dir, vz = (q.z - o.z) / l * dir;
    p.teleport({ x: q.x, y: g.groundAt(q.x, q.z) + 0.8, z: q.z }, Math.atan2(vx, vz)); p.setVelocity({ x: vx * pace, y: 0, z: vz * pace }); p.damage = 0; g.heat.bustTimer = 0;
    g.heat.value = Math.max(g.heat.value, stars + 0.05); g.dispatcher.knowledge.timeSinceSeen = 0;
    const a = performance.now(); g.stepHeadless(0.1, { throttle: 0.4, brake: 0, steer: 0 }); slow = Math.max(slow, performance.now() - a);
    const f = b.force[0];
    if (f && first === null) first = { at: +t.toFixed(1), off: Math.round(f.v.position.distanceTo(p.position)) };
    if (f && Math.round(t * 10) % 50 === 0) {
      const dx = f.v.position.x - p.position.x, dz = f.v.position.z - p.position.z;
      rec.push(`${Math.round(t)}s off ${Math.round(Math.hypot(dx, dz))} ahead ${Math.round(dx * vx + dz * vz)} v ${f.v.speed.toFixed(0)}`);
    }
    if (Math.round(t * 10) % 10 === 0) await nap();
  }
  return { road, length: Math.round(all), first, rec, boats: b.force.length, slow: Math.round(slow), outcome: g.outcome, err: err(g) };
}
