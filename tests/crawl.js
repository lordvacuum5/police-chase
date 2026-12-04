// Wanted level 2, driven at a crawl: "you can literally just drive 2 miles an hour down a road and you'll be fine." Two stars,
// you held at about 2 mph (a little throttle, braked above it) down the road you start on; how long until busted, and what the
// force did meanwhile (rolling blocks, cut-offs).
//   const m = await import('/tests/crawl.js');  await m.crawl({ secs: 90, mph: 2 })   // window.__cr
export async function crawl(opts = {}) {
  const g = window.__game, p = g.player, d = g.dispatcher;
  g.paused = true;
  const want = (opts.mph || 2) * 0.44704;
  const start = window.__crStart = window.__crStart || { t: g.clock, blocks: d.blockStats ? d.blockStats.placed : 0 };
  let busted = null;
  g.onBusted = () => { if (busted === null) busted = +(g.clock - start.t).toFixed(1); g.outcome = null; };
  // Seen, as a chase is: where you are known, a unit put on you 40 m back (a pursuit, not a search).
  if (!window.__crSeen) {
    window.__crSeen = true;
    g.heat.value = 2.05;
    const k = d.knowledge;
    k.seen = true; k.position.copy(p.position); k.velocity.set(0, 0, 0); k.confidence = 1; k.timeSinceSeen = 0;
    const u = d.units.find((x) => !x.human);
    if (u) u.vehicle.teleport({ x: p.position.x - p.forward.x * 40, y: p.position.y + 0.5, z: p.position.z - p.forward.z * 40 }, Math.atan2(p.forward.x, p.forward.z));
  }
  const t0 = performance.now();
  for (let i = 0; i < (opts.secs || 60) * 20 && busted === null && performance.now() - t0 < 38000; i++) {
    if (g.heat.value < 2.05) g.heat.value = 2.05;
    const s = p.forwardSpeed;
    g.stepHeadless(0.05, { throttle: s < want ? 0.25 : 0, brake: s > want * 1.4 ? 0.3 : 0, steer: 0, handbrake: 0 });
    if (i % 40 === 0) await new Promise((r) => setTimeout(r));
  }
  return (window.__cr = { simSecs: +(g.clock - start.t).toFixed(1), busted, speed: +p.forwardSpeed.toFixed(2), units: d.units.length,
    blocks: (d.blockStats ? d.blockStats.placed : 0) - start.blocks, bustTimer: +g.heat.bustTimer.toFixed(1) });
}
