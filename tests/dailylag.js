// Where the daily challenge's frames go, driven down the day's route by the game's own driver with everything on (police,
// traffic, gates), each frame stepped and drawn: "on the daily challenge today, there was a lot of lag."
//   const m = await import('/tests/dailylag.js');  await m.dailyLag({ secs: 20 })  (again to carry on)   // window.__dl
// ms per frame for the simulation (sim) and the drawing (draw), and the slowest frames' parts.
export async function dailyLag(opts = {}) {
  const g = window.__game, d = g.daily;
  if (!d) return (window.__dl = 'no daily');
  if (d.state === 'ready') { d._readyDone = true; d.state = 'countdown'; d.count = 3; }
  const { Driver, SKILL } = window.__modules;
  if (!window.__dlDrv) { window.__dlDrv = new Driver(g.player, SKILL.pursuit); window.__dlDrv.setPath(d.route.pts); }
  const drv = window.__dlDrv;
  const parts = {};
  const wrap = (obj, name, label) => {
    if (!obj || typeof obj[name] !== 'function' || obj[name].__w) return;
    const orig = obj[name];
    const f = function (...a) { const t = performance.now(); const r = orig.apply(this, a); parts[label] = (parts[label] || 0) + performance.now() - t; return r; };
    f.__w = true; obj[name] = f;
  };
  for (const [o, n, l] of [[g.dispatcher, 'update', 'dispatcher'], [g.traffic, 'update', 'traffic'], [g.suspects, 'update', 'suspects'], [g.helicopter, 'update', 'heli'],
    [g.roadblocks, 'update', 'roadblocks'], [g.hud, 'update', 'hud'], [g.world, 'step', 'physics'], [d, 'update', 'daily'], [g, 'spawnPoliceNear', 'spawn'], [g, 'createVehicle', 'create']]) wrap(o, n, l);
  const sim = window.__dlSim = window.__dlSim || [], draw = window.__dlDraw = window.__dlDraw || [], slow = window.__dlSlow = window.__dlSlow || [];
  const t0 = performance.now();
  for (let i = 0; i < (opts.secs || 20) * 60; i++) {
    if (d.state === 'running') g.forceControls = drv.followPath(1 / 60);
    for (const k in parts) parts[k] = 0;
    let t = performance.now();
    g.stepHeadless(1 / 60);
    const s = performance.now() - t;
    t = performance.now();
    g._render(1 / 60);
    const r = performance.now() - t;
    sim.push(s); draw.push(r);
    if (s + r > 25 && slow.length < 300) slow.push(`${(s + r).toFixed(0)} (sim ${s.toFixed(0)}, draw ${r.toFixed(0)}): ` + Object.keys(parts).filter((k) => parts[k] > 1).sort((a, b) => parts[b] - parts[a]).slice(0, 3).map((k) => `${k} ${parts[k].toFixed(0)}`).join(', ') + ` units ${g.dispatcher.units.length} traffic ${g.traffic.cars.length}`);
    if (i % 30 === 0) await new Promise((res) => setTimeout(res));
    if (performance.now() - t0 > 38000) break;
  }
  const q = (a, p) => { const b = a.slice().sort((x, y) => x - y); return +b[Math.floor(b.length * p)].toFixed(1); };
  return (window.__dl = { frames: sim.length, progress: Math.round(d.progress), state: d.state, sim: [q(sim, 0.5), q(sim, 0.95), q(sim, 0.99)], draw: [q(draw, 0.5), q(draw, 0.95), q(draw, 0.99)], over33: sim.filter((s, i) => s + draw[i] > 33).length, slow: slow.slice().sort((a, b) => parseFloat(b) - parseFloat(a)).slice(0, 10), units: g.dispatcher.units.length });
}
