// Taking a car (game/steal.js). "Swap cars to lose them ... if the police see you switch, then like they should then know the colour
// and the type of your car again."
//   const m = await import('/tests/steal.js');  m.steal({ stars: 2, seen: false })   // window.__steal
// On a fresh page. The nearest awake traffic car is held still, the player put beside it and F pressed. `stars` 0: no chase.
// `stars` > 0: a unit has a look at the first car, then (seen false) every unit is moved 400 m off and the helicopter grounded before
// the swap, or (seen true) a unit sits 25 m behind through it. Then a unit 20 m behind, in sight: how long until it knows the car.
export async function steal(opts = {}) {
  const { stars = 2, seen = false } = opts;
  const out = window.__steal = { done: false, log: [] };
  try {
    for (let i = 0; i < 150 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 200));
    const g = window.__game, H = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
    g.paused = true;
    g.fpsTimer = -1e9;
    g.onBusted = () => out.log.push('busted');
    g.heat._checkBust = () => {};
    const say0 = g.say.bind(g);
    g.say = (k, ...r) => { const t = say0(k, ...r); if (t && /swap|chase-start/.test(k)) out.log.push(`${Math.round(g.clock)} ${k}: ${t}`); return t; };
    const step = async (s, each) => {
      for (let i = 0; i < Math.round(s * 30); i++) { if (each) each(); g.stepHeadless(1 / 30, H); }
      await new Promise((r) => setTimeout(r));
    };
    const live = () => g.dispatcher.units.filter((x) => x.vehicle && !x.vehicle.disabled && !x.human && g.vehicles.includes(x.vehicle));
    const icons = () => ['knownkind', 'knowncolour'].map((id) => (document.getElementById(id).classList.contains('on') ? 'red' : 'white'));
    let u = null;
    const behind = (d) => () => {
      if (!u || !g.vehicles.includes(u.vehicle)) u = live()[0];
      if (!u) return;
      const n = g.player, f = n.forward;
      u.vehicle.teleport({ x: n.position.x - f.x * d, y: n.position.y + 0.3, z: n.position.z - f.z * d }, Math.atan2(f.x, f.z));
    };
    const p = g.player;
    let c = null;
    for (let k = 0; k < 25 && !(c && (!stars && !seen || u)); k++) {
      await step(1);
      c = g.traffic.cars.filter((x) => !x.v.dormant && !x.crash)
        .sort((a, b) => a.v.position.distanceTo(p.position) - b.v.position.distanceTo(p.position))[0];
      u = live()[0];
    }
    c.taking = true;
    if (stars) {
      g._setWanted(stars, false);
      for (let k = 0; k < 20 && !u; k++) { await step(1); u = live()[0]; }
      await step(2, behind(20));
      out.before = { seen: g.dispatcher.knowledge.seen, icons: icons() };
      if (!seen) {
        g.heliGrounded = true;
        if (g.helicopter.reset) g.helicopter.reset();
        for (const x of live()) x.vehicle.teleport({ x: p.position.x + 400, y: x.vehicle.position.y + 2, z: p.position.z + 400 }, 0);
      }
    }
    const v = c.v, L = { x: -v.forward.z, z: v.forward.x };
    p.teleport({ x: v.position.x + L.x * 3.6, y: v.position.y + 0.4, z: v.position.z + L.z * 3.6 }, Math.atan2(v.forward.x, v.forward.z));
    await step(3);
    c.taking = false;
    g.steal.press();
    out.pressed = g.steal.busy;
    await step(6.5, seen ? behind(25) : null);
    const n = g.player;
    out.after = { kind: n.specKey, stolen: !!n.spec.stolen, heat: +g.heat.value.toFixed(2), disguised: g.known.disguised, icons: icons() };
    if (stars || seen) {
      u = live()[0];
      const t0 = g.clock;
      let at = null;
      for (let s = 0; s < 12 && at === null; s++) {
        for (let j = 0; j < 30 && at === null; j++) { behind(20)(); g.stepHeadless(1 / 30, H); if (!g.known.disguised) at = +(g.clock - t0).toFixed(2); }
        await new Promise((r) => setTimeout(r));
      }
      out.knownAfter = at;
      out.final = { heat: +g.heat.value.toFixed(2), icons: icons(), file: g.known.file };
    }
    g.say = say0;
  } catch (e) {
    out.err = String(e.stack || e);
  }
  out.done = true;
  return out;
}
