// Ramming another player's (or the host's) car in a shared game: "I tried to hit the normal police car with my fire engine ... it felt
// like it was stuck to the ground."  const m = await import('/tests/netshove.js');  m.netShove()     // on a loaded map, you in a car
// A stopped remote police car ahead, held to a packet that does not move; you driven into it. How far it moves, and the speed you keep.
export function netShove() {
  const G = window.__game, p = G.player, out = {};
  G.paused = true;
  for (const [name, old] of [['old', true], ['now', false]]) {
    window.__oldNetShove = old;
    const e = G.graph.edges.find((q) => q.length > 200 && Math.abs(G.graph.pointAt(q, 40).tx * G.graph.pointAt(q, 100).tx + G.graph.pointAt(q, 40).tz * G.graph.pointAt(q, 100).tz) > 0.99);
    const a = G.graph.pointAt(e, 40), b = G.graph.pointAt(e, 75), yaw = Math.atan2(b.x - a.x, b.z - a.z);
    p.teleport({ x: a.x, y: G.groundAt(a.x, a.z) + 1, z: a.z }, yaw);
    const v = G.createVehicle('interceptor', 'police', { x: b.x, y: G.groundAt(b.x, b.z) + 0.8, z: b.z }, yaw, { police: true, remote: true });
    for (let i = 0; i < 60; i++) G._update(1 / 60);
    const car = { x: v.position.x, y: v.position.y, z: v.position.z, qx: v.quaternion.x, qy: v.quaternion.y, qz: v.quaternion.z, qw: v.quaternion.w, vx: 0, vy: 0, vz: 0 };
    const was = G.netCars;
    G.netCars = new Map([['#t-test', v]]);
    p.setVelocity({ x: Math.sin(yaw) * 18, y: 0, z: Math.cos(yaw) * 18 });
    G.forceControls = { throttle: 1, brake: 0, steer: 0, handbrake: 0 };
    let far = 0;
    for (let i = 0; i < 180; i++) {
      G._netDriveRemote(v, car, 1 / 60);
      G._update(1 / 60);
      G._netReportHit();
      far = Math.max(far, Math.hypot(v.position.x - car.x, v.position.z - car.z));
    }
    G.forceControls = null;
    out[name] = { moved: +far.toFixed(1), yourSpeed: +p.speed.toFixed(1) };
    G.netCars = was;
    G.removeVehicle(v);
  }
  window.__oldNetShove = false;
  return out;
}
