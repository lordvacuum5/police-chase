// A forest fire nobody gets to in time, and the backup (Emergency._wildUpdate). "If the fire engines don't get there within like a certain
// amount of time, the fire starts rapidly spreading ... the forest fire should have been absolutely massive ... that fire engine should call
// for backup."
//
//   const w = await import('/tests/wildfire.js');  w.run({ secs: 500 })  -> window.__wf (read it: it runs in slices)
//
// `range`: how far from the fire station the fire is, m. `after`: it takes off this long after the call, s (the game's own if not given).
// Each row, every 10 s: seconds, squares burning by the road, deep in the trees, caught in all, and each engine's state (* spraying).
export async function run({ secs = 500, range = [250, 900], after, hold = 0, home = true } = {}) {
  const G = window.__game, em = G.emergency, st = em.station.site, out = (window.__wf = { done: false, rows: [], lines: [] });
  window.__noIdleCam = true;
  window.__wildAfter = after;
  if (G.heat) G.heat.value = 0;
  const say = G.say;
  G.say = function (k, ...a) { if (/^fire/.test(k)) out.lines.push([Math.round(G.clock - t0), k]); return say.call(this, k, ...a); };
  if (em.fire) em.fire = null;
  let t0 = G.clock;
  for (let k = 0; k < 8 && !(em.fire && em.fire.kind === 'forest'); k++) { em.fire = null; em.startFire({ x: st.cx, z: st.cz }, true, 'forest', range); }
  const f = em.fire;
  if (!f) { out.done = true; out.error = 'no fire'; return out; }
  f.reportAt = 1;
  out.kind = f.kind; out.at = [Math.round(f.x), Math.round(f.z)]; out.far = Math.round(Math.hypot(f.x - st.cx, f.z - st.cz));
  let worst = 0, spent = 0, n = 0;
  for (let i = 0; i < secs * 60; i++) {
    const a = performance.now();
    G._update(1 / 60);
    const d = performance.now() - a; spent += d; n++; if (d > worst) worst = d;
    // Held at the station this long: a long way to come.
    if (hold && G.clock - t0 < hold) for (const e of em.engines) if (e.delay > 0 || (e.state === 'going' && G.clock - t0 < 3)) e.delay = Math.max(e.delay || 0, hold - (G.clock - t0));
    if (f.wild && out.wildAt === undefined) out.wildAt = Math.round(G.clock - t0);
    if (em.fire !== f && out.outAt === undefined) out.outAt = Math.round(G.clock - t0);
    if (i % 600 === 0) {
      let near = 0, deep = 0, R = 0;
      for (const c of f.cells.values()) { R = Math.max(R, Math.hypot(c.x - f.x, c.z - f.z)); if (c.burning) { if (c.deep) deep++; else near++; } }
      out.most = Math.max(out.most || 0, near + deep);
      out.radius = Math.round(R);
      out.rows.push([Math.round(G.clock - t0), near, deep, f.cells.size, em.engines.map((e) => e.state[0] + (e.spraying && e.state === 'there' ? '*' : '')).join(' '), em.cordons.length]);
      if (out.outAt !== undefined && (!home || em.engines.every((e) => e.state === 'home'))) { out.homeAt = Math.round(G.clock - t0); break; }
    }
    // (Not setTimeout: in a hidden tab that waits a second each time.)
    if (i % 60 === 0) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
  }
  out.ms = +(spent / n).toFixed(2); out.worstMs = Math.round(worst);
  out.unstuck = em.engines.map((e) => e.unstuck || 0);
  out.parked = em.engines.map((e) => +Math.hypot(e.v.position.x - e.home.x, e.v.position.z - e.home.z).toFixed(1));
  out.errors = G.updateErrors || 0; out.error = G.updateError ? String(G.updateError.stack || G.updateError).slice(0, 300) : null;
  G.say = say; window.__wildAfter = undefined;
  out.done = true;
  return out;
}
