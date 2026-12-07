// Driving like nobody else does, in front of the police (Game.wild, _checkWild; known.js partial; Dispatcher RECOGNISE_*).
// "Then you go onto the pavement ... like the entire car is driving on the pavement, and kind of is knocking over any lampposts, and
// they're searching for you. And in that scenario, then yeah, like make them resume pursuit ... do check tests ... over and over."
//   const m = await import('/tests/wild.js');  m.wild()   // window.__wild
// On a fresh city page. Each scenario after g.restart():
//  pave     no stars, a unit 25 m behind, the whole car carried along the pavement at 8 m/s: a chase?
//  paveNone the same with every unit 400 m off: none.
//  kerb     no stars, a unit behind, two wheels up on the kerb: none.
//  lamp     no stars, a unit behind, driven into a lamp post: a chase?
//  respray  two stars, seen in the Runner, a car taken unseen, the chase dropped, the report in, resprayed: then the pavement in
//           front of a unit -- a chase, and back to two stars?
//  search   two stars, a car taken unseen; a unit 35 m behind: 8 s on the road at 8 m/s (known?), then the pavement (known how soon?).
export async function wild(opts = {}) {
  const out = window.__wild = { done: false };
  for (let i = 0; i < 150 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 200));
  const g = window.__game, H = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
  g.paused = true;
  g.fpsTimer = -1e9;
  g.onBusted = () => {};
  g.heat._checkBust = () => {};
  const said = [];
  const say0 = g.say.bind(g);
  g.say = (k, ...r) => { const t = say0(k, ...r); if (t && /chase-start|swap|known|stolen/.test(k)) said.push(`${k}: ${t}`); return t; };
  const tick = () => new Promise((r) => setTimeout(r));
  const step = async (s, each, inp = H) => { for (let i = 0; i < Math.round(s * 30); i++) { if (each) each(); g.stepHeadless(1 / 30, inp); } await tick(); };
  const live = () => g.dispatcher.units.filter((x) => x.vehicle && !x.vehicle.disabled && !x.human && g.vehicles.includes(x.vehicle));
  const S = (x, z) => g.sim.surfaceAt(x, z);
  const icons = () => ['knownkind', 'knowncolour'].map((id) => (document.getElementById(id).classList.contains('on') ? 'red' : 'white'));

  // A straight run of pavement, 30 m, 3 m wide, with road beside it for the unit.
  const p0 = g.player.position;
  let seed = opts.seed || 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let pave = null;
  for (let i = 0; i < 40000 && !pave; i++) {
    const x = p0.x + (rnd() - 0.5) * 600, z = p0.z + (rnd() - 0.5) * 600, h = rnd() * Math.PI * 2;
    const fx = Math.sin(h), fz = Math.cos(h), lx = fz, lz = -fx;
    let ok = true;
    for (let s = -28; s <= 30 && ok; s += 2) for (const w of [-1.2, 0, 1.2]) if (S(x + fx * s + lx * w, z + fz * s + lz * w) !== 2) { ok = false; break; }
    // And road beside it, where the unit drives: 4 to 9 m to one side, all along.
    let road = 0;
    for (const side of [1, -1]) {
      if (!ok || road) continue;
      for (let w = 3; w <= 14 && !road; w++) {
        let hits = 0;
        for (let s = -28; s <= 30; s += 4) if (S(x + fx * s + lx * w * side, z + fz * s + lz * w * side) === 1) hits++;
        if (hits >= 13) road = w * side;
      }
    }
    if (ok && road) pave = { x, z, h, fx, fz, road };
  }
  out.pavementFound = !!pave;
  const gy = (x, z) => (g.roadY ? g.roadY(x, z) : 0);
  let u = null;
  let side = 0;   // m to the left of the car the unit drives, when you are on the pavement: on the road
  const unitBehind = (d) => () => {
    if (!u || !g.vehicles.includes(u.vehicle)) u = live()[0];
    if (!u) return;
    const n = g.player, f = n.forward, lx = f.z, lz = -f.x;
    const x = n.position.x - f.x * d + lx * side, z = n.position.z - f.z * d + lz * side;
    u.vehicle.teleport({ x, y: gy(x, z) + 0.9, z }, Math.atan2(f.x, f.z));
  };
  // Take the nearest traffic car that will be taken: held still, the player beside it, F.
  const takeCar = async (each) => {
    for (let k = 0; k < 20 && !g.traffic.cars.some((x) => !x.v.dormant && !x.crash); k++) await step(1);
    const cars = g.traffic.cars.filter((x) => !x.v.dormant && !x.crash)
      .sort((a, b) => a.v.position.distanceTo(g.player.position) - b.v.position.distanceTo(g.player.position)).slice(0, 6);
    for (const c of cars) {
      c.taking = true;
      await step(2, each);
      for (const sd of [3.6, -3.6]) {
        const v = c.v, L = { x: -v.forward.z, z: v.forward.x };
        g.player.teleport({ x: v.position.x + L.x * sd, y: v.position.y + 0.4, z: v.position.z + L.z * sd }, Math.atan2(v.forward.x, v.forward.z));
        await step(1.5, each);
        const t = g.steal.target();
        if (t && t.c === c) {
          c.taking = false;
          g.steal.press();
          let seen = false;
          await step(6.5, () => { if (each) each(); if (g.dispatcher.knowledge.seen) seen = true; });
          return { took: !!g.player.spec.stolen, seen };
        }
      }
      c.taking = false;
    }
    return { took: false };
  };
  const away = () => { for (const x of live()) x.vehicle.teleport({ x: g.player.position.x + 400, y: x.vehicle.position.y + 2, z: g.player.position.z + 400 }, 0); };
  const ready = async () => { for (let k = 0; k < 25 && !live().length; k++) await step(1); };
  const toPave = (off = 0) => {
    const lx = pave.fz, lz = -pave.fx;
    // From the start of the run: 56 m of it, 7 s at 8 m/s.
    const x = pave.x - pave.fx * 26 + lx * off, z = pave.z - pave.fz * 26 + lz * off;
    g.player.teleport({ x, y: gy(x, z) + 0.9, z }, pave.h);
    side = off ? 0 : pave.road;
  };
  const carry = (sp) => () => { const f = g.player.forward; g.player.setVelocity({ x: f.x * sp, y: 0, z: f.z * sp }); };
  const both = (...fs) => () => { for (const f of fs) if (f) f(); };
  const fresh = async () => { g.restart(); said.length = 0; u = null; await step(1); g.heliGrounded = true; if (g.helicopter.reset) g.helicopter.reset(); await ready(); };

  try {
    if (!pave) throw new Error('no pavement found');
    // pave
    await fresh();
    toPave(); await step(1, unitBehind(25));
    let t0 = g.clock, at = null, on = 0, n = 0, seen = 0, maxFor = 0;
    for (let s = 0; s < 4 && at === null; s++) {
      for (let j = 0; j < 30 && at === null; j++) {
        carry(8)(); unitBehind(25)(); g.stepHeadless(1 / 30, { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 });
        n++; if (g.player.onPavement) on++; if (g.dispatcher.knowledge.seen) seen++; maxFor = Math.max(maxFor, g._paveFor || 0);
        if (g.heat.value > 0) at = +(g.clock - t0).toFixed(2);
      }
    }
    out.pave = { chaseAfter: at, onPavementFrames: `${on}/${n}`, seenFrames: seen, maxPaveFor: +maxFor.toFixed(2),
      wheels: g.player.wheels.map((w) => `${w.grounded ? 'g' : 'a'}${w.surface}`).join(' '), said: said.slice() };
    await tick();

    // paveNone
    await fresh();
    away(); toPave(); await step(1);
    await step(4, carry(8), { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 });
    out.paveNone = { heat: g.heat.value };

    // kerb: the car's middle on the edge of the pavement, half on the road.
    await fresh();
    let kerb = null;
    for (let k = 3; k <= 24 && kerb === null; k++) for (const side of [k * 0.5, -k * 0.5]) {
      const lx = pave.fz, lz = -pave.fx, x = pave.x + lx * side, z = pave.z + lz * side;
      if (kerb === null && S(x + lx * 1, z + lz * 1) !== S(x - lx * 1, z - lz * 1)) kerb = side;
    }
    if (kerb !== null) {
      toPave(kerb); await step(1, unitBehind(25));
      let pavedFrames = 0;
      for (let i = 0; i < 120; i++) { carry(8)(); unitBehind(25)(); g.stepHeadless(1 / 30, { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 }); if (g.player.onPavement) pavedFrames++; }
      out.kerb = { side: kerb, heat: g.heat.value, pavedFrames };
    } else out.kerb = 'no kerb found';
    await tick();

    // lamp
    await fresh();
    const lamp = g.props.props.filter((q) => !q.down && q.def && /lamp/i.test(q.key || q.kind || q.def.name || 'lamp'))
      .sort((a, b) => Math.hypot(a.x - p0.x, a.z - p0.z) - Math.hypot(b.x - p0.x, b.z - p0.z))[0];
    if (lamp) {
      // Ten metres off it, on the road side, pointed at it.
      let best = null;
      for (let a = 0; a < 16 && !best; a++) {
        const h = (a / 16) * Math.PI * 2, x = lamp.x - Math.sin(h) * 10, z = lamp.z - Math.cos(h) * 10;
        if (S(x, z) === 1) best = { x, z, h };
      }
      if (best) {
        g.player.teleport({ x: best.x, y: gy(best.x, best.z) + 0.9, z: best.z }, best.h);
        await step(0.5, unitBehind(30));
        t0 = g.clock; at = null;
        for (let i = 0; i < 90 && at === null; i++) { carry(10)(); unitBehind(30)(); g.stepHeadless(1 / 30, { throttle: 0.5, brake: 0, steer: 0, handbrake: 0 }); if (g.heat.value > 0) at = +(g.clock - t0).toFixed(2); }
        out.lamp = { knocked: lamp.down, chaseAfter: at };
      } else out.lamp = 'no road beside a lamp';
    } else out.lamp = 'no lamp';
    await tick();

    // respray: the player's own story.
    await fresh();
    g._setWanted(2, false);
    await ready();
    await step(2, unitBehind(20));
    for (let k = 0; k < 20 && !g.traffic.cars.some((x) => !x.v.dormant && !x.crash); k++) await step(1);
    away();
    out.respraySwap = await takeCar(away);
    // The chase dropped, as once lost; the owner's report in.
    g.heat.value = 0;
    for (const r of g.steal.reports) { r.t = 0; r.force = true; }
    await step(1, away);
    const filed = g.known.file && { ...g.known.file };
    g.paintCar(g.player, 3);
    g.known.resprayed();
    await step(0.5, away);
    out.respray = { filed, icons: icons(), kind: g.player.specKey };
    toPave(); await step(1, unitBehind(25));
    t0 = g.clock; at = null;
    let back = null, rs = 0, rn = 0, rp = 0, rmax = 0, units = live().length, sd = [];
    for (let s = 0; s < 8 && back === null; s++) {
      for (let j = 0; j < 30 && back === null; j++) {
        carry(8)(); unitBehind(25)();
        g.stepHeadless(1 / 30, { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 });
        rn++; if (g.dispatcher.knowledge.seen) rs++; if (g.player.onPavement) rp++; rmax = Math.max(rmax, g._paveFor || 0);
        if (j === 0 && u) sd.push([Math.round(u.distanceTo(g.player.position)), u.role, !!g.dispatcher.units.includes(u)]);
        if (at === null && g.heat.value > 0) at = +(g.clock - t0).toFixed(2);
        if (g.heat.value >= 2) back = +(g.clock - t0).toFixed(2);
      }
      await tick();
    }
    out.respray.diag = { seen: `${rs}/${rn}`, paved: rp, maxPaveFor: +rmax.toFixed(2), units, sd: sd.slice(0, 3), sight: g.dispatcher.sightRange };
    out.respray.chaseAfter = at;
    out.respray.backToTwoAfter = back;
    out.respray.heat = +g.heat.value.toFixed(2);
    out.respray.said = said.slice();

    // resprayCalm: the same car, a one-star chase, driven quietly along the road with a unit 20 m behind: how long to know it.
    await fresh();
    g._setWanted(2, false);
    await ready();
    await step(2, unitBehind(20));
    away();
    out.resprayCalmSwap = await takeCar(away);
    g.heat.value = 0;
    for (const r of g.steal.reports) { r.t = 0; r.force = true; }
    await step(1, away);
    g.paintCar(g.player, 3);
    g.known.resprayed();
    g._setWanted(1, false);
    toPave(pave.road); await step(0.5, unitBehind(20));
    t0 = g.clock; back = null;
    for (let s = 0; s < 14 && back === null; s++) {
      for (let j = 0; j < 30 && back === null; j++) {
        carry(8)(); unitBehind(20)();
        g.stepHeadless(1 / 30, { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 });
        if (g.heat.value >= 2) back = +(g.clock - t0).toFixed(2);
      }
      await tick();
    }
    out.resprayCalm = { knownAfter: back, heat: +g.heat.value.toFixed(2), onRoad: S(g.player.position.x, g.player.position.z) === 1 };

    // search
    await fresh();
    g._setWanted(2, false);
    await ready();
    await step(2, unitBehind(20));
    for (let k = 0; k < 20 && !g.traffic.cars.some((x) => !x.v.dormant && !x.crash); k++) await step(1);
    away();
    out.searchSwap = Object.assign(await takeCar(away), { disguised: g.known.disguised });
    u = live()[0];
    // Calm, on the road.
    { const rx = pave.x + pave.fz * pave.road, rz = pave.z - pave.fx * pave.road; g.player.teleport({ x: rx, y: gy(rx, rz) + 0.9, z: rz }, pave.h); }
    side = 0;
    const roadOk = S(g.player.position.x, g.player.position.z) === 1;
    await step(8, both(carry(8), unitBehind(35)), { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 });
    const calm = { disguised: g.known.disguised, look: +(g.dispatcher.recogniseLook || 0).toFixed(2), onRoad: roadOk };
    toPave();
    t0 = g.clock; at = null;
    for (let s = 0; s < 8 && at === null; s++) {
      for (let j = 0; j < 30 && at === null; j++) { carry(8)(); unitBehind(35)(); g.stepHeadless(1 / 30, { throttle: 0.4, brake: 0, steer: 0, handbrake: 0 }); if (!g.known.disguised) at = +(g.clock - t0).toFixed(2); }
      await tick();
    }
    out.search = { calm, paveKnownAfter: at, heat: +g.heat.value.toFixed(2), said: said.slice() };
  } catch (e) {
    out.err = String(e.stack || e);
  }
  g.say = say0;
  out.done = true;
  return out;
}
