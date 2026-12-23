// Saltmouth's hard way over the mountain, the Gap Road, driven end to end with the police after you.
//   const m = await import('/tests/gaproad.js');  await m.run({ dir: 1, stars: 3, pace: 1, secs: 90, from: 0 })
// `dir` 1 from the Carn Road east over the Gap to the reservoir, -1 back; `pace` 1 is what its bends stand, 1.2 pushing it; `from` the share of
// it to start at. You: how far, falls off it (put back), and `jolts`: a step's change of speed over 5 m/s with no car within 7 m, and
// `hops`: over 1.5 m up off the ground. Them: per unit how near it kept, stuck (under 1 m/s for 5 s, over 40 m from you), `off` (over 8 m
// to the side of the road or 5 m below it, going down), and their jolts and hops the same way.
const nap = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

export function line() {
  const G = window.__game.graph, left = G.edges.filter((e) => !e.dead && !e.cut && (e.tag === 'ledge' || e.tag === 'pass'));
  const at = (e, end) => (end === 'a' ? e.a : e.b), used = new Set(), P = (e) => e.points || e.pts;
  // From its western end: a node with only one of them on it.
  const n = new Map(); for (const e of left) for (const k of [e.a, e.b]) n.set(k, (n.get(k) || 0) + 1);
  const ends = [...n].filter(([, c]) => c === 1).map(([k]) => k);
  const far = ends.map((k) => ({ k, x: G.nodes[k].x, z: G.nodes[k].z })).sort((a, b) => a.x - b.x);
  let node = far[0].k; const out = [];
  for (;;) {
    const e = left.find((q) => !used.has(q) && (q.a === node || q.b === node)); if (!e) break;
    used.add(e); const p = e.a === node ? P(e) : [...P(e)].reverse();
    for (const q of p) if (!out.length || Math.hypot(q.x - out[out.length - 1].x, q.z - out[out.length - 1].z) > 0.5) out.push({ x: q.x, z: q.z });
    node = at(e, e.a === node ? 'b' : 'a');
  }
  return { pts: out, edges: used.size, ends: far };
}

export async function run({ dir = 1, stars = 3, pace = 1, secs = 90, from = 0, unit = 0 } = {}) {
  const g = window.__game, p = g.player, L = line(), w = dir > 0 ? L.pts : [...L.pts].reverse();
  g.paused = true; window.__noIdleCam = true; g.outcome = null; g.restart(); g.onBusted = () => { g.outcome = null; };
  const S = [0]; for (let i = 1; i < w.length; i++) S.push(S[i - 1] + Math.hypot(w[i].x - w[i - 1].x, w[i].z - w[i - 1].z));
  const len = S[S.length - 1];
  const at = (s) => { s = Math.max(0, Math.min(len, s)); let i = 1; while (i < w.length - 1 && S[i] < s) i++; const t = (s - S[i - 1]) / Math.max(0.01, S[i] - S[i - 1]); return { x: w[i - 1].x + (w[i].x - w[i - 1].x) * t, z: w[i - 1].z + (w[i].z - w[i - 1].z) * t, h: Math.atan2(w[i].x - w[i - 1].x, w[i].z - w[i - 1].z) }; };
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const bend = []; for (let s = 0; s <= len; s += 4) bend.push(Math.abs(wrap(at(s + 7).h - at(s - 7).h)) / 14);
  const put = (s) => { const q = at(s), y = g.sim.heightAt(q.x, q.z) + 0.9; p.teleport({ x: q.x, y, z: q.z }, q.h); p.setVelocity({ x: Math.sin(q.h) * 6, y: 0, z: Math.cos(q.h) * 6 }); };
  let s = Math.max(6, from * len); put(s); g.stepHeadless(0.05, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
  const near = (x, z, a, b) => { let bs = a, bd = 1e9; for (let q = a; q <= b; q += 1.5) { const r = at(q), d = Math.hypot(r.x - x, r.z - z); if (d < bd) { bd = d; bs = q; } } return [bs, bd]; };
  if (unit) for (let i = 1; i <= unit; i++) { const q = at(s - 14 * i); const u = g.spawnUnitAt({ x: q.x, y: g.sim.heightAt(q.x, q.z) + 0.9, z: q.z }, q.h, 'patrol'); if (u && !g.dispatcher.units.includes(u)) g.dispatcher.units.push(u); }
  g.heat.value = stars + 0.05;
  const me = { falls: [], jolts: [], hops: [], rams: 0 }, them = new Map(); let still = 0, back = 0;
  const vel = (v) => ({ x: v.linvel.x, y: v.linvel.y, z: v.linvel.z });
  const last = new Map();
  const watch = (v, key, rec, t) => {
    const u = vel(v), o = last.get(key); last.set(key, u);
    const over = v.position.y - g.sim.heightAt(v.position.x, v.position.z, v.position.y) - v.spec.dims.h * 0.5;
    if (o) { const dv = Math.hypot(u.x - o.x, u.y - o.y, u.z - o.z); if (dv > 5) { const by = g.vehicles.concat((g.burnout && g.burnout.wrecks || []).map((w) => ({ position: w.body.translation(), wreck: true }))).some((c) => c.wreck ? Math.hypot(c.position.x - v.position.x, c.position.z - v.position.z) < 7 : c !== v && !c.removed && c.position.distanceTo(v.position) < 7); if (!by) {
      let nd = 1e9, nc = null; for (const c of g.vehicles) if (c !== v && !c.removed && c.position.distanceTo(v.position) < nd) { nd = c.position.distanceTo(v.position); nc = c; }
      rec.jolts.push([Math.round(v.position.x), Math.round(v.position.y), Math.round(v.position.z), +dv.toFixed(1), +t.toFixed(1), 'was ' + [o.x, o.y, o.z].map((q) => q.toFixed(0)) + ' now ' + [u.x, u.y, u.z].map((q) => q.toFixed(0)), 'nearest ' + nd.toFixed(0) + (nc && nc.isPolice ? ' police' : ''), 'up ' + v.up.y.toFixed(2), 'grounded ' + v.grounded, 'over ' + over.toFixed(1)]);
    } else rec.rams++; } }
    if (over > 1.5) { if (!rec.up) rec.hops.push([Math.round(v.position.x), Math.round(v.position.z), +over.toFixed(1), +t.toFixed(1)]); rec.up = true; } else rec.up = false;
    return over;
  };
  let t = 0, done = null; const gaps = [];
  for (; t < secs && done === null; t += 0.05) {
    const [ns, nd] = near(p.position.x, p.position.z, Math.max(0, s - 20), Math.min(len, s + 30)); s = ns;
    const q = at(s), drop = g.sim.heightAt(q.x, q.z) - p.position.y;
    if (nd > 14 || drop > 5) { me.falls.push([Math.round(p.position.x), Math.round(p.position.z), Math.round(s), +t.toFixed(1)]); p.repair(); put(s - 10); last.delete('me'); }
    if (s > len - 8) { done = +t.toFixed(1); break; }
    let cap = 26 * pace; for (let k = Math.floor(s / 4), n = 0; n < 16 && k < bend.length; k++, n++) cap = Math.min(cap, Math.sqrt((4.2 * pace * pace) / Math.max(0.006, bend[k]) + 2 * 4 * Math.max(0, n * 4 - 4)));
    const a = at(s + 5 + p.speed * 0.45), e = wrap(Math.atan2(a.x - p.position.x, a.z - p.position.z) - Math.atan2(p.forward.x, p.forward.z));
    if (Math.abs(e) > 0.7) cap = Math.min(cap, 4);
    still = p.speed < 0.7 ? still + 0.05 : 0; if (still > 1.5) { back = 1.2; still = 0; }
    let c; if (back > 0) { back -= 0.05; c = { throttle: 0, brake: 1, steer: e > 0 ? -1 : 1, handbrake: 0 }; }
    else c = { throttle: p.speed < cap ? 0.9 : 0, brake: p.speed > cap + 1 ? 0.7 : 0, steer: Math.max(-1, Math.min(1, e * 2)), handbrake: 0 };
    g.heat.value = Math.max(g.heat.value, stars + 0.05); if (p.damage > 60) p.repair();
    g.stepHeadless(0.05, c); watch(p, 'me', me, t);
    for (const u of g.dispatcher.units) {
      const v = u.vehicle; if (!v || v.removed) continue;
      let r = them.get(v); if (!r) them.set(v, (r = { first: t, min: 1e9, stuck: 0, still: 0, off: 0, jolts: [], hops: [], rams: 0, where: null }));
      const d = v.position.distanceTo(p.position); r.min = Math.min(r.min, d); watch(v, v, r, t); if (v.disabled) continue;
      r.still = v.speed < 1 && d > 40 ? r.still + 0.05 : 0; if (r.still > 5) { r.stuck = Math.max(r.stuck, r.still); r.where = [Math.round(v.position.x), Math.round(v.position.z), u.role, u._mode, 'near ' + Math.min(...g.vehicles.filter((c) => c !== v && !c.removed).map((c) => c.position.distanceTo(v.position))).toFixed(0), 'path ' + u.driver.path.length, 'thr ' + v.controls.throttle.toFixed(1) + ' br ' + v.controls.brake.toFixed(1), u.driver.reverseTimer > 0 ? 'rev' : '', u.driver.offEdge && u.driver.offEdge.toFixed(1), u.orders && u.orders.point ? [Math.round(u.orders.point.x), Math.round(u.orders.point.z)].join() : '']; }
      if (v.position.y < -20 || v.flippedFor > 1) r.off++;
    }
    if (Math.round(t * 20) % 200 === 0) gaps.push(Math.round(Math.min(...g.dispatcher.units.filter((u) => !u.vehicle.disabled).map((u) => u.vehicle.position.distanceTo(p.position)))));
    if (Math.round(t * 20) % 8 === 0) await nap();
  }
  const T = [...them.values()];
  return { len: Math.round(len), done, at: Math.round(s), t: +t.toFixed(0), falls: me.falls, jolts: me.jolts.slice(0, 8), hops: me.hops.slice(0, 8), rams: me.rams, gaps: gaps.join(' '),
    units: T.length, close: T.filter((r) => r.min < 15).length, stuck: T.filter((r) => r.stuck).map((r) => [Math.round(r.stuck), ...r.where]), over: T.filter((r) => r.hops.some((h) => h[2] > 1.7)).length, rolled: T.filter((r) => r.off).length,
    theirJolts: T.flatMap((r) => r.jolts).slice(0, 12), theirHops: T.flatMap((r) => r.hops).slice(0, 12), hopsN: T.reduce((a, r) => a + r.hops.length, 0), err: g.updateErrors ? String(g.updateError) : 0 };
}
