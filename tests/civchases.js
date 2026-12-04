// How often the police start a chase after a civilian, and why: "there seems to be a lot of pursuit of the police cars.
// Constantly they're in pursuit of civilian vehicles." You parked out of the way, not wanted; the game run for `secs`;
// every Suspects.offence counted by its reason ('hit' a police car, 'crash' two cars seen by one, 'bolt', 'block').
//   const m = await import('/tests/civchases.js');  await m.civChases({ secs: 30 })  (again to carry on)   // window.__cc
export async function civChases(opts = {}) {
  const g = window.__game, sus = g.suspects;
  const out = window.__cc = window.__cc || { secs: 0, why: {}, policeTraffic: 0, faultTraffic: 0, faultPolice: 0 };
  if (!sus.__ccWrapped) {
    sus.__ccWrapped = true;
    const O = sus.offence.bind(sus);
    sus.offence = (c, why, w) => { const s = O(c, why, w); if (s) out.why[why] = (out.why[why] || 0) + 1; return s; };
  }
  g.paused = true;
  g.onBusted = () => { g.outcome = null; };
  const t0 = performance.now();
  for (let i = 0; i < (opts.secs || 30) * 10 && performance.now() - t0 < 38000; i++) {
    g.heat.value = opts.heat || 0;
    let c = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
    // `drive`: round the town by the game's own driver at a sensible pace, as a player getting about does.
    if (opts.drive) {
      const { Driver, SKILL } = window.__modules;
      const drv = window.__ccDrv = window.__ccDrv || new Driver(g.player, SKILL.regular);
      if (!drv.hasPath || drv.remaining(40) < 40) {
        const n = g.graph.randomNode(Math.random, 'street');
        const pts = n && g.graph.pathFromPosition(g.player.position.x, g.player.position.z, g.player.forward.x, g.player.forward.z, n.id, 3, Infinity, g.player.speed, 9);
        if (pts && pts.length > 1) drv.setPath(pts);
      }
      c = drv.followPath(0.1, opts.heat ? 40 : 18);
    }
    g.stepHeadless(0.1, c);
    out.secs += 0.1;
    if (i % 20 === 0) await new Promise((r) => setTimeout(r));
  }
  out.perMin = +((Object.values(out.why).reduce((a, b) => a + b, 0)) / (out.secs / 60)).toFixed(2);
  return out;
}
