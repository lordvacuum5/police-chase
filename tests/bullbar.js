// The bull bar: your car into a police car parked across Saltmouth's Carn Tunnel, nose first at `kmh`. Damage to you and to it, with
// the bar (Vehicle.bullBar) and without, `n` runs each, alternating. "Ram a police car ... it doesn't do much damage to you."
//   const m = await import('/tests/bullbar.js?v=' + Date.now()); await m.run()
export async function run(kmh = 60, n = 3) {
  const g = window.__game, out = [];
  for (let i = 0; i < n * 2; i++) {
    const bar = i % 2 === 0, p = g.player;
    p.repair();
    p.bullBar = bar;
    p.teleport({ x: -30, y: 176, z: -232 }, Math.PI / 2);
    const cop = g.createVehicle('interceptor', 'police', { x: 0, y: 176.2, z: -232 }, 0, { police: true });
    g.stepHeadless(1 / 3, { throttle: 0, brake: 1, steer: 0 });
    p.setVelocity({ x: kmh / 3.6, y: 0, z: 0 });
    g.stepHeadless(3, { throttle: 0.4, brake: 0, steer: 0 });
    out.push({ bar, you: +(p.damage * 100).toFixed(1), it: +(cop.damage * 100).toFixed(1), px: Math.round(p.position.x), cx: Math.round(cop.position.x) });
    g.removeVehicle(cop);
  }
  g.player.bullBar = false;
  return out;
}
