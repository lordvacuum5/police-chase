// Lone Unit's getaway car keeps to the day's one route (Runner._planScript): "the getaway car on today's daily challenge
// doesn't always do the same route ... If it gets pushed off, it tries to go back to the road and go on the same route."
//   const m = await import('/tests/runscript.js');  await m.runScript({ secs: 60, shoveAt: 20 })   // window.__rs
// Starts today's daily (a Lone Unit or Eyes in the Sky day), you sitting still; every 5 s where the getaway car is, its
// place on its route and whether the road under it is one of the route's. `shoveAt`: at that second it is put 25 m to
// the side of where it is, facing across, to see it find the route again.
export async function runScript(opts = {}) {
  const g = window.__game, d = g.daily, r = g.runner, gr = g.graph;
  if (!d || !r) return (window.__rs = 'no daily chase');
  if (d.state === 'ready') { d._readyDone = true; d.state = 'countdown'; d.count = 3; }
  const edges = new Set();
  for (let i = 0; i < r.script.length - 1; i++) edges.add(gr.edgeBetween(r.script[i], r.script[i + 1]));
  const rows = [];
  let on = 0, n = 0, stall = 0;
  const secs = opts.secs || 60;
  for (let t = 0; t < secs + 4; t += 0.25) {
    if (d.state === 'running' && g.heat.value < 3) g.heat.value = 3;
    if (opts.shoveAt && Math.abs(t - 4 - opts.shoveAt) < 0.01) {
      const v = r.vehicle, f = v.forward;
      v.teleport({ x: v.position.x - f.z * 25, y: v.position.y + 1, z: v.position.z + f.x * 25 }, Math.atan2(-f.z, f.x));
    }
    g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
    if (d.state === 'running') {
      const p = r.vehicle.position, s = gr.nearestEdge(p.x, p.z, 14);
      n++;
      if (Math.abs(r.vehicle.forwardSpeed) < 1.5) stall += 0.25;
      if (s && edges.has(s.edge)) on++;
      if (Math.round(t * 4) % 20 === 0) rows.push([Math.round(t - 4), Math.round(p.x), Math.round(p.z), r.scriptI, s && edges.has(s.edge) ? 'on' : 'off']);
    }
    if (Math.round(t * 4) % 8 === 0) await new Promise((res) => setTimeout(res));
  }
  return (window.__rs = { state: d.state, onRoute: (on / Math.max(1, n)).toFixed(2), stall, damage: r.vehicle.damage.toFixed(2), rows });
}
