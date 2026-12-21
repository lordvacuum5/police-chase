// Blowing up (game/burnout.js): what does it, and what must not. On any map, police and traffic put down on a road.
//   const m = await import('/tests/burnout.js?v=' + Date.now());  await m.check()
const STEP = 1 / 60;

function car(g, police, x, z, h) {
  const v = g.createVehicle(police ? 'patrol' : 'estate', police ? 'patrol' : 'estate', { x, y: g.sim.heightAt(x, z) + 0.9, z }, h, { police });
  if (!police) v.isTraffic = true;
  v.assist.shielded = false;
  return v;
}

/** Every knock the car is told of, as "dv:fall:up". */
function spy(v) {
  const out = [], post = v.constructor.prototype.postStep;
  v.postStep = function (dt) {
    post.call(this, dt);
    const h = this.bigHit;
    if (h) { const k = `${h.dv.toFixed(1)}:${h.fall.toFixed(1)}:${this.up.y.toFixed(1)}`; if (out[out.length - 1] !== k) out.push(k); }
  };
  return out;
}

export async function check() {
  const g = window.__game, p = g.player;
  window.__noIdleCam = true; g.paused = true;
  g.traffic.clear(); g.traffic.update = () => {};
  for (const u of g.dispatcher.units.slice()) g.dispatcher.retire(u);
  const e = g.graph.edges.filter((q) => q.length > 150 && !q.deck && !q.tunnel).sort((a, b) => b.length - a.length)[0];
  const A = e.points ? e.points[0] : e.a, B = e.points ? e.points[e.points.length - 1] : e.b;
  const run = (s) => { for (let t = 0; t < s; t += STEP) g.stepHeadless(STEP, { throttle: 0, brake: 1, steer: 0 }); };
  const out = {};
  const h = Math.atan2(B.x - A.x, B.z - A.z), x = A.x + (B.x - A.x) * 0.4, z = A.z + (B.z - A.z) * 0.4;
  // A drop: from `up` m, rolled by `roll` rad.
  const drop = (up, roll, kind) => {
    g.burnout.reset();
    const v = car(g, kind !== 'civ', x, z, h);
    run(1);
    const q = { x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) };
    v.body.setRotation(q, true);
    v.body.setTranslation({ x, y: g.sim.heightAt(x, z) + up, z }, true);
    v.body.setLinvel({ x: 0, y: -0.1, z: 0 }, true);
    v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    const seen = spy(v);
    run(4);
    const r = { blew: g.burnout.wrecks.length, damage: +(v.damage || 0).toFixed(2), knocks: seen };
    if (!v.removed) g.removeVehicle(v);
    return r;
  };
  out.drop2mRoof = drop(2.5, Math.PI);
  out.drop3mWheels = drop(3.5, 0);
  out.drop9mRoof = drop(10, Math.PI);
  out.drop20mWheels = drop(21, 0);
  // Two cars, one driven into the other at `kph`; `times` goes; disabled first or not.
  const ram = (kph, times, disabled) => {
    g.burnout.reset();
    const v = car(g, true, x, z, h);
    const w = car(g, false, x - Math.sin(h) * 14, z - Math.cos(h) * 14, h);
    run(1);
    if (disabled) { v.damage = 1; v.disabled = true; run(1.5); }
    const r = [];
    for (let k = 0; k < times && !v.removed; k++) {
      const at = { x: v.position.x - Math.sin(h) * 9, z: v.position.z - Math.cos(h) * 9 };
      if (w.removed) break;
      w.repair();
      w.teleport({ x: at.x, y: g.sim.heightAt(at.x, at.z) + 0.6, z: at.z }, h);
      w.setVelocity({ x: Math.sin(h) * kph / 3.6, y: 0, z: Math.cos(h) * kph / 3.6 });
      const seen = spy(v);
      for (let t = 0; t < 1.2; t += STEP) g.stepHeadless(STEP, { throttle: 0, brake: 0, steer: 0 });
      r.push(`${seen.join('/')}${v._rams ? ' r' + v._rams : ''}`);
    }
    const lit = g.burnout.burning.size;
    run(7);
    const res = { hits: r, alight: lit, blew: g.burnout.wrecks.length };
    for (const c of [v, w]) if (!c.removed) g.removeVehicle(c);
    return res;
  };
  out.bump20 = ram(20, 6, true);
  out.ram45healthy = ram(45, 1, false);
  out.ram60disabled = ram(60, 5, true);
  out.ram100disabled = ram(100, 4, true);
  // Into a wall: a building's side, at `kph`, by setting it going at one. (A tree is the same knock.)
  // A civilian car: a bump while knocked about does nothing; hard rams on it do.
  const civ = (kph, times) => {
    g.burnout.reset();
    const v = car(g, false, x, z, h), w = car(g, false, x - Math.sin(h) * 14, z - Math.cos(h) * 14, h);
    run(1);
    v.damage = 0.9;
    run(1.5);
    for (let k = 0; k < times && !v.removed; k++) {
      if (w.removed) break;
      w.repair();
      const ax = v.position.x - Math.sin(h) * 9, az = v.position.z - Math.cos(h) * 9;
      w.teleport({ x: ax, y: g.sim.heightAt(ax, az) + 0.6, z: az }, h);
      w.setVelocity({ x: Math.sin(h) * kph / 3.6, y: 0, z: Math.cos(h) * kph / 3.6 });
      for (let t = 0; t < 1.2; t += STEP) g.stepHeadless(STEP, { throttle: 0, brake: 0, steer: 0 });
    }
    run(7);
    const n = g.burnout.wrecks.length;
    for (const c of [v, w]) if (!c.removed) g.removeVehicle(c);
    return n;
  };
  out.civBump20 = civ(20, 6);
  out.civRam100 = civ(100, 4);
  out.errors = g.updateErrors || 0;
  return out;
}

/** Flat into the nearest building from the road, at `kph`: police and civilian. And the level 1 to 2 jump. */
export async function wall(kph = 100) {
  const g = window.__game, W = await import('/src/physics/world.js');
  window.__noIdleCam = true; g.paused = true;
  const out = [];
  for (const police of [true, false]) {
    g.burnout.reset();
    let found = null;
    const p = g.player.position;
    for (let r = 10; r < 300 && !found; r += 10) for (let a = 0; a < 6.28 && !found; a += 0.5) {
      const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, y = g.sim.heightAt(x, z) + 1;
      for (let h = 0; h < 6.28; h += Math.PI / 2) {
        const dir = { x: Math.sin(h), y: 0, z: Math.cos(h) };
        const hit = W.raycast(g.world, { x, y, z }, dir, 40, W.groups(0xFFFF, W.GROUP.BUILDING));
        const d = hit && (hit.distance ?? hit.toi ?? hit.timeOfImpact);
        if (d > 20 && d < 35) { found = { x, z, h }; break; }
      }
    }
    const v = car(g, police, found.x, found.z, found.h);
    for (let t = 0; t < 1; t += STEP) g.stepHeadless(STEP, { throttle: 0, brake: 1, steer: 0 });
    v.setVelocity({ x: Math.sin(found.h) * kph / 3.6, y: 0, z: Math.cos(found.h) * kph / 3.6 });
    const seen = spy(v);
    for (let t = 0; t < 2.5; t += STEP) g.stepHeadless(STEP, { throttle: 0, brake: 0, steer: 0 });
    out.push({ police, kph, blew: g.burnout.wrecks.length, knocks: seen });
    if (!v.removed) g.removeVehicle(v);
  }
  return out;
}

export async function level() {
  const g = window.__game, p = g.player;
  g.paused = true;
  const out = {};
  for (const [name, level, disable] of [['level1', 1, true], ['level1NoWreck', 1, false], ['level3', 3, true]]) {
    const v = car(g, true, p.position.x + 8, p.position.z + 8, 0);
    g.heat.value = level;
    if (disable) { v.disabled = true; v.damage = 1; }
    g.heat.update(STEP, p, g.dispatcher);
    out[name] = +g.heat.value.toFixed(2);
    g.removeVehicle(v);
  }
  g.heat.value = 0;
  return out;
}
