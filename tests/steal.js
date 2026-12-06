// Taking a car (game/steal.js). "Swap cars to lose them ... if the police see you switch, then like they should then know the colour
// and the type of your car again." "If you act very much like a normal civilian vehicle and be very slow ... they're less likely to
// recognise you ... if you're trying to shoot past them relatively fast ... they engage pursuit of you most of the time."
//   const m = await import('/tests/steal.js');  m.steal({ stars: 2 })   // window.__steal
// On a fresh page. The nearest awake traffic car is held still, the player put beside it and F pressed.
// `stars` > 0: a unit has a look at the first car, then every unit is moved 400 m off and the helicopter grounded before the swap.
// Then, in the taken car: `calm` s stopped with a unit 15 m behind (still not known?); then carried along the road at `kph` with
// a unit 20 m behind: how long until it knows the car. `stars` 0: the owner's report instead, and F back into your own car.
export async function steal(opts = {}) {
  const { stars = 2, calm = 10, kph = 100 } = opts;
  const out = window.__steal = { done: false, log: [] };
  try {
    for (let i = 0; i < 150 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 200));
    const g = window.__game, H = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
    g.paused = true;
    g.fpsTimer = -1e9;
    g.onBusted = () => out.log.push('busted');
    g.heat._checkBust = () => {};
    const say0 = g.say.bind(g);
    g.say = (k, ...r) => { const t = say0(k, ...r); if (t && /swap|chase-start|stolen|known/.test(k)) out.log.push(`${Math.round(g.clock)} ${k}: ${t}`); return t; };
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
    for (let k = 0; k < 25 && !c; k++) {
      await step(1);
      c = g.traffic.cars.filter((x) => !x.v.dormant && !x.crash)
        .sort((a, b) => a.v.position.distanceTo(p.position) - b.v.position.distanceTo(p.position))[0];
    }
    c.taking = true;
    if (stars) {
      g._setWanted(stars, false);
      for (let k = 0; k < 20 && !u; k++) { await step(1); u = live()[0]; }
      await step(2, behind(20));
      out.before = { seen: g.dispatcher.knowledge.seen, icons: icons() };
      g.heliGrounded = true;
      if (g.helicopter.reset) g.helicopter.reset();
      for (const x of live()) x.vehicle.teleport({ x: p.position.x + 400, y: x.vehicle.position.y + 2, z: p.position.z + 400 }, 0);
    }
    const v = c.v, L = { x: -v.forward.z, z: v.forward.x };
    p.teleport({ x: v.position.x + L.x * 3.6, y: v.position.y + 0.4, z: v.position.z + L.z * 3.6 }, Math.atan2(v.forward.x, v.forward.z));
    await step(3);
    c.taking = false;
    g.steal.press();
    out.pressed = g.steal.busy;
    await step(6.5);
    const n = g.player;
    out.after = { kind: n.specKey, stolen: !!n.spec.stolen, heat: +g.heat.value.toFixed(2), disguised: g.known.disguised, icons: icons() };
    if (stars) {
      // Calm: stopped, a unit right behind.
      u = live()[0];
      await step(calm, behind(15));
      out.calm = { secs: calm, disguised: g.known.disguised, look: +(g.dispatcher.recogniseLook || 0).toFixed(2) };
      // Fast past them: carried along the way it points.
      const t0 = g.clock, sp = kph / 3.6;
      let at = null;
      for (let s = 0; s < 10 && at === null; s++) {
        for (let j = 0; j < 30 && at === null; j++) {
          const f = g.player.forward;
          g.player.setVelocity({ x: f.x * sp, y: 0, z: f.z * sp });
          behind(20)();
          g.stepHeadless(1 / 30, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
          if (!g.known.disguised) at = +(g.clock - t0).toFixed(2);
        }
        await new Promise((r) => setTimeout(r));
      }
      out.fastKnownAfter = at;
      out.final = { heat: +g.heat.value.toFixed(2), icons: icons(), file: g.known.file };
    } else {
      // The owner rings in; then F by your own car.
      for (let s = 0; s < 35 && !(g.known.file && g.known.file.reason === 'stolen'); s++) await step(1);
      out.report = { file: g.known.file, icons: icons() };
      const own = g.steal.own;
      g.player.teleport({ x: own.position.x - own.left.x * 3.4, y: own.position.y + 0.4, z: own.position.z - own.left.z * 3.4 }, Math.atan2(own.forward.x, own.forward.z));
      await step(1.5);
      out.target = g.steal.target() && (g.steal.target().v === own ? 'own' : 'traffic');
      g.steal.press();
      await step(2);
      out.back = { own: g.player === own, kind: g.player.specKey, left: g.steal.left.length, icons: icons() };
    }
    g.say = say0;
  } catch (e) {
    out.err = String(e.stack || e);
  }
  out.done = true;
  return out;
}
