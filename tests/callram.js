// Ramming a police car that is on a job of its own (off the force's board): does it make you wanted?
// "I hit and run because I hit a normal car, then they were called and I rammed them and they blew up, but there was no wanted level."
//   const m = await import('/tests/callram.js');  m.run('crash', 'rear', 25)
// job: 'crash' (sent to a car you hit, game/crashes.js), 'blocking', 'cordon' (at a fire, game/emergency.js), 'patrol' (on the board: the
// control). from: 'rear', 'side', 'head'. speed: yours, m/s; theirs: its speed.  window.__oldCallRam = true for how it was.
export function run(job = 'crash', from = 'rear', speed = 25, theirs = 10, blow = false) {
  const g = window.__game, p = g.player, d = g.dispatcher;
  g.paused = true;
  g.idleCam && (g.idleCam.lastInput = performance.now());
  g.crashes.reset(); g.heat.reset(); g.known.clear && g.known.clear(); g.outcome = null; p.repair && p.repair();
  if (g.traffic) for (const c of g.traffic.cars.slice()) g.traffic._remove(c);
  const s = g.startPlace, stop = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
  p.teleport(s.position, s.heading); p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  const f = p.forward.clone(), at = { x: p.position.x + f.x * 300, y: p.position.y, z: p.position.z + f.z * 300 };
  let v, u = null, c = null;
  if (job === 'cordon') {
    v = g.createVehicle('patrol', 'patrol', { x: at.x, y: at.y + 1, z: at.z }, 0, { police: true, spawn: true });
    v.onCall = true;
    c = { v, cones: [], state: 'test' };
  } else {
    u = g.spawnPoliceNear(p.position, 1);
    if (!u) return 'no unit';
    v = u.vehicle;
    if (job === 'patrol') d.adopt(u);
    if (job === 'crash') g.crashes.scenes.push({ kind: 'parked', car: {}, at, t: 0, unit: u, phase: 'coming', got: 0, blip: 0, wait: 0, seen: g.crashes._asSeen() });
    if (job === 'blocking') g.blocking.unit = u;
  }
  for (const o of d.units.slice()) if (o !== u) d.retire(o);
  g.heat.reset();
  const h = s.heading + (from === 'side' ? Math.PI / 2 : from === 'head' ? Math.PI : 0), gap = from === 'side' ? 5 : 6.5;
  v.teleport({ x: p.position.x + f.x * gap, y: p.position.y + 0.1, z: p.position.z + f.z * gap }, h); v._readState();
  v.setVelocity({ x: Math.sin(h) * theirs, y: 0, z: Math.cos(h) * theirs });
  p.setVelocity({ x: f.x * speed, y: 0, z: f.z * speed }); p._readState(); v._readState();
  if (c) g.emergency.cordons = [c];
  const upd = g.emergency._cordonUpdate; if (c) g.emergency._cordonUpdate = () => {};
  if (blow) v.damage = 0.9;
  v._here = 5; v._drove = true; if (blow) v._fate = true;
  let first = null;
  for (let i = 0; i < 60; i++) {
    g.stepHeadless(1 / 60, stop);
    if (first === null && g.heat.value > 0) first = i;
  }
  const r = { job, from, speed, theirs, stars: g.heat.tier, at: first, why: g.heat.lastEvent, knock: +(p.lastImpact || 0).toFixed(1), damage: +(v.damage || 0).toFixed(2),
    gone: !!v.removed, onBoard: u ? d.units.includes(u) : null, errors: g.updateErrors || 0, error: g.updateError ? String(g.updateError.stack || g.updateError).slice(0, 200) : null };
  if (c) { g.emergency._cordonUpdate = upd; g.emergency.cordons = []; if (!v.removed) { v.removed = true; g.removeVehicle(v); } }
  g.heat.reset(); g.heat.lastEvent = '';
  return r;
}

// Changing car in the repair bay with the old one at `damage`: what the new one has.  m.swap(0.9)
// "If I have 100% damage ... instant change car ... then you just have 100% health."  window.__oldSwapMend = true for how it was.
export function swap(damage = 0.9) {
  const g = window.__game, p = g.player;
  g.heat.reset();
  p.damage = damage; p.zones = { front: 1, rear: 0, left: 0, right: 0 }; p.wheels[0].punctured = true; p.wheels[0].condition = 0.4;
  const inBay = g.garage.inBay;
  g.garage.inBay = () => true; p.setVelocity({ x: 0, y: 0, z: 0 }); p._readState();
  const ch = g.carChoices;
  if (ch) g.swapCar(ch.find((c) => c.id !== p.specKey).id);
  g.garage.inBay = inBay;
  const v = g.player;
  return { swapped: v !== p, from: p.specKey, to: v.specKey, damage: v.damage, zones: v.zones, tyre: v.wheels[0].condition, flat: v.wheels[0].punctured };
}
