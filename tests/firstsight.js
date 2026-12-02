// The long frames at the start of a daily: what was drawn for the first time. "On the daily challenge today, there
// was a lot of lag." Waits for TAP TO START as a player would (the map warmed), taps, then 20 s down the route by the
// game's own driver, every frame stepped and drawn; frames over 100 ms drawing, and what had just been made.
//   const m = await import('/tests/firstsight.js');  await m.firstSight()   // window.__fs
export async function firstSight(opts = {}) {
  const g = window.__game, d = g.daily;
  for (let i = 0; i < 300 && d.state === 'ready' && !/START/.test(d._readyText || ''); i++) await new Promise((r) => setTimeout(r, 100));
  // A page out of view gets no frames: warm it here, as the frames before TAP TO START would.
  for (let i = 0; i < 400 && g._warmQueue && g._warmQueue.length; i++) { g._render(1 / 60); if (i % 5 === 0) await new Promise((r) => setTimeout(r)); }
  const readyText = d._readyText;
  if (d.state === 'ready') { d._readyDone = true; d.state = 'countdown'; d.count = 3; }
  const { Driver, SKILL } = window.__modules;
  const drv = new Driver(g.player, SKILL.pursuit);
  drv.setPath(d.route.pts);
  const made = [];
  const C = g.createVehicle;
  g.createVehicle = function (...a) { made.push(a[0]); return C.apply(this, a); };
  const long = [];
  let total = 0, n = 0;
  const t0 = performance.now();
  for (let i = 0; i < (opts.secs || 20) * 60 && performance.now() - t0 < 38000; i++) {
    if (d.state === 'running') g.forceControls = drv.followPath(1 / 60);
    const before = made.length;
    g.stepHeadless(1 / 60);
    const t = performance.now();
    g._render(1 / 60);
    const r = performance.now() - t;
    total += r; n++;
    if (r > 100) long.push(`${Math.round(r)} ms at ${(i / 60).toFixed(1)} s, made: ${made.slice(Math.max(0, before - 30)).join(' ')}`);
    made.length = Math.min(made.length, 200);
    if (i % 30 === 0) await new Promise((res) => setTimeout(res));
  }
  g.createVehicle = C;
  g.forceControls = null;
  return (window.__fs = { readyText, frames: n, drawAvg: +(total / n).toFixed(1), over100: long.length, worst: long.sort((a, b) => parseInt(b) - parseInt(a)).slice(0, 8) });
}
