// Off-ramp jam (traffic.js / driver.js unstick): a traffic car coming down the ramp to node 410 on Ashfield City is held up by you
// parked in front of it for 12 s while the ramp queues behind it; then you leave. Does the queue drain? `window.__oldReverseLock`
// before the run puts the old unstick back. Run: const m = await import('/tests/rampjam.js'); m.run() then read window.__rampjam.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function run(node = 410) {
  const g = window.__game, gr = g.graph, p = g.player, n = gr.nodes[node];
  window.__rampjam = { phase: 'start' };
  setInterval(() => { g.idleCam.lastInput = performance.now(); }, 500);
  let spot = null;
  for (let r = 30; r < 120; r += 10) for (let a = 0; a < 6.28; a += 0.3) {
    const x = n.x + Math.cos(a) * r, z = n.z + Math.sin(a) * r, s = gr.nearestEdgeTo({ x, y: 0, z }, 200), dd = s ? s.dist : 999;
    if (Math.abs(g.groundAt(x, z) - g.groundAt(n.x, n.z)) < 3 && (!spot || dd > spot.dd)) spot = { x, z, dd };
  }
  const park = (x, z, h = 0) => { p.teleport({ x, y: g.groundAt(x, z) + 1, z }, h); p.setVelocity({ x: 0, y: 0, z: 0 }); };
  const onRamp = (c) => { const s = gr.nearestEdgeTo(c.v.position, 8); return s && s.edge.kind === 'ramp' && Math.hypot(c.v.position.x - n.x, c.v.position.z - n.z) < 130; };
  park(spot.x, spot.z);
  // A car coming down, awake and moving, 40-90 m up from the junction.
  let c = null;
  for (let t = 0; t < 120 && !c; t++) {
    await sleep(1000); g.heat.value = 0;
    c = g.traffic.cars.find((o) => !o.v.dormant && o.v.speed > 5 && onRamp(o) && o.v.position.y - g.groundAt(o.v.position.x, o.v.position.z) < 2.5
      && (n.x - o.v.position.x) * o.v.forward.x + (n.z - o.v.position.z) * o.v.forward.z > 0
      && Math.hypot(o.v.position.x - n.x, o.v.position.z - n.z) < 60);
  }
  if (!c) { window.__rampjam = { error: 'no car came' }; return; }
  const f = c.v.forward, q = c.v.position;
  park(q.x + f.x * 7, q.z + f.z * 7, Math.atan2(f.x, f.z));
  window.__rampjam.phase = 'blocking ' + c.id;
  for (let t = 0; t < 12; t++) { await sleep(1000); p.setVelocity({ x: 0, y: p.linvel.y, z: 0 }); g.heat.value = 0; }
  park(spot.x, spot.z);
  const rows = [];
  for (let t = 0; t < 90; t += 10) {
    await sleep(10000); g.heat.value = 0;
    const r = g.traffic.cars.filter(onRamp);
    rows.push([r.length, r.filter((o) => o.v.speed < 1).length, Math.round(Math.max(0, ...g.traffic.cars.map((o) => o.stuckFor || 0)))]);
    window.__rampjam = { car: c.id, old: !!window.__oldReverseLock, rows, carGone: !g.traffic.cars.includes(c), carSpeed: +c.v.speed.toFixed(1) };
  }
  window.__rampjam.done = true;
}
