// Damage by where it is, on the car you drive (Vehicle.zoneDamage). From the start place, a damage and where it is, then:
//   const m = await import('/tests/zonedamage.js');
//   m.drive(0.6, 'front', 10)  -> { kmh: speed after 10 s full throttle, top, splutters }
//   m.drift(0.4, 'left')       -> { yawDeg: heading change over 4 s at ~60 km/h with the wheel held straight, side: m off the line }
// window.__oldDamage = true for how it was (power lost overall, nothing else).
function setZone(p, amount, zone) { p.damage = amount; p.zones = amount > 0 ? { front: 0, rear: 0, left: 0, right: 0, [zone]: 1 } : null; }
function setDamage(p, amount, zone) {
  p.repair();
  p.damage = amount;
  if (amount > 0) p.zones = { front: 0, rear: 0, left: 0, right: 0, [zone]: 1 };
}
// The longest wide road, as tests/accel.js: somewhere to reach a top speed without meeting anything.
function home(g) {
  const p = g.player, gr = g.graph;
  let best = null;
  for (const e of gr.edges) if (e && e.width >= 10 && (!best || e.length > best.length)) best = e;
  const a = gr.pointAt(best, 4);
  p.teleport({ x: a.x, y: (g.groundAt ? g.groundAt(a.x, a.z) : 0) + 0.9, z: a.z }, Math.atan2(a.tx, a.tz)); p._readState(); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  g.stepHeadless(0.5, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
}
export function drive(amount = 0.6, zone = 'front', seconds = 10) {
  const g = window.__game, p = g.player;
  g.paused = true; g.onBusted = () => {};
  home(g); setDamage(p, amount, zone);
  let top = 0, splutters = 0, last = p.splutterAt, at10 = null;
  const x0 = p.position.x, y0 = p.position.y, z0 = p.position.z, h0 = Math.atan2(p.forward.x, p.forward.z);
  for (let t = 0; t < seconds; t += 0.05) {
    // Back to the start of the straight, speed kept, every 120 m: a top speed with no road long enough for one.
    if (Math.hypot(p.position.x - x0, p.position.z - z0) > 120) {
      const sp = p.speed;
      p.teleport({ x: x0, y: y0, z: z0 }, h0); p._readState();
      p.setVelocity({ x: Math.sin(h0) * sp, y: 0, z: Math.cos(h0) * sp }); p._readState();
    }
    g.stepHeadless(0.05, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
    if (at10 === null && t >= 10) at10 = Math.round(p.speed * 3.6);
    top = Math.max(top, p.speed);
    if (p.splutterAt !== last) { splutters++; last = p.splutterAt; }
    setZone(p, amount, zone);   // the run's own knocks do not count
  }
  return { zone, amount, at10, kmh: Math.round(p.speed * 3.6), top: Math.round(top * 3.6), splutters, perMin: +(splutters * 60 / seconds).toFixed(1) };
}
export function drift(amount = 0.4, zone = 'left', kmh = 60) {
  const g = window.__game, p = g.player;
  g.paused = true; g.onBusted = () => {};
  home(g); setDamage(p, 0, zone);
  for (let t = 0; t < 8 && p.speed * 3.6 < kmh; t += 0.05) g.stepHeadless(0.05, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
  setDamage(p, amount, zone);
  const h0 = Math.atan2(p.forward.x, p.forward.z), x0 = p.position.x, z0 = p.position.z, f0 = { x: p.forward.x, z: p.forward.z };
  let maxSide = 0;
  for (let t = 0; t < 4; t += 0.05) {
    g.stepHeadless(0.05, { throttle: p.speed * 3.6 < kmh ? 0.6 : 0.2, brake: 0, steer: 0, handbrake: 0 });
    const side = (p.position.x - x0) * -f0.z + (p.position.z - z0) * f0.x;
    if (Math.abs(side) > Math.abs(maxSide)) maxSide = side;
  }
  let dh = Math.atan2(p.forward.x, p.forward.z) - h0;
  dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  return { zone, amount, yawDeg: +(dh * 180 / Math.PI).toFixed(1), side: +maxSide.toFixed(1), kmh: Math.round(p.speed * 3.6) };
}
