// Getaway jobs (game/jobs.js), end to end. "You basically pick up someone and you instantly get like a pretty high wanted
// level ... any wanted level apart from 1 and 2. And yeah, you basically drive across the other end of the map. And not get
// captured."
//   const m = await import('/tests/jobs.js');  m.jobs({ picks: 20 })   // window.__jobs
// `picks` offers made and taken: where the pickup was (m from you, on the road?), the stars, the drop-off (m from the pickup);
// with the police on you, the pickup refused; one delivered (coins before and after); one busted on the way (failed?).
export async function jobs(opts = {}) {
  const { picks = 20 } = opts;
  const out = window.__jobs = { done: false };
  try {
    for (let i = 0; i < 150 && !(window.__game && window.__game.player); i++) await new Promise((r) => setTimeout(r, 200));
    const g = window.__game, J = g.jobs, H = { throttle: 0, brake: 0, steer: 0, handbrake: 1 };
    window.__inApp = true;   // coins only in the app (game/coins.js)
    g.paused = true;
    g.onBusted0 = g.onBusted;
    const step = async (s) => { for (let i = 0; i < Math.round(s * 30); i++) g.stepHeadless(1 / 30, H); await new Promise((r) => setTimeout(r)); };
    const toPick = () => {
      const s = J.pick;
      g.player.teleport({ x: s.x, y: (g.sim.heightAt(s.x, s.z) || 0) + 0.8, z: s.z }, g.player ? Math.atan2(g.player.forward.x, g.player.forward.z) : 0);
    };
    const calm = () => { g.heat.reset(); g.dispatcher.standDown(); if (g.lockdown.on) g.lockdown.reset(); };
    const offer = async () => { J.state = 'idle'; J.wait = 0; calm(); await step(0.2); return J.state === 'offer'; };
    out.allowed = J.allowed();
    out.firstWait = Math.round(J.wait);
    const stars = {}, pickD = [], dropD = [], onRoad = [];
    let failedOffers = 0;
    for (let k = 0; k < picks; k++) {
      if (!(await offer())) { failedOffers++; continue; }
      const p0 = g.player.position;
      pickD.push(Math.round(Math.hypot(J.pick.x - p0.x, J.pick.z - p0.z)));
      onRoad.push(g.sim.surfaceAt(J.pick.x, J.pick.z) === 1);
      toPick();
      await step(0.6);
      const pressed = J.press();
      await step(2.4);
      if (J.state !== 'carry') { out.stuckAt = { state: J.state, pressed, can: J.can, speed: +g.player.speed.toFixed(2) }; break; }
      const s = g.heat.lockdown ? 6 : Math.floor(g.heat.value);
      stars[s] = (stars[s] || 0) + 1;
      dropD.push(Math.round(Math.hypot(J.drop.x - J.pick.x, J.drop.z - J.pick.z)));
      J.fail();
    }
    out.stars = stars;
    out.pickFromYou = [Math.min(...pickD), Math.max(...pickD)];
    out.pickOnRoad = `${onRoad.filter(Boolean).length}/${onRoad.length}`;
    out.dropFromPickup = [Math.min(...dropD), Math.round(dropD.reduce((a, b) => a + b, 0) / dropD.length), Math.max(...dropD)];
    out.failedOffers = failedOffers;

    // Wanted when you get there: they will not get in.
    await offer();
    toPick();
    await step(0.6);
    g.heat.bump(1, 'speeding');
    J.press();
    await step(2.4);
    out.refusedWhenWanted = J.state === 'offer' && g.heat.value > 0;

    // Delivered: the police held off, stopped in the drop-off.
    await offer();
    toPick();
    await step(0.6);
    J.press();
    await step(2.4);
    const before = (await import('/src/game/coins.js')).coins();
    const want = J.stars;
    const d = J.drop;
    const away = () => { for (const u of g.dispatcher.units) if (u.vehicle && !u.human) u.vehicle.teleport({ x: d.x + 500, y: u.vehicle.position.y + 3, z: d.z + 500 }, 0); };
    g.player.teleport({ x: d.x, y: (g.sim.heightAt(d.x, d.z) || 0) + 0.8, z: d.z }, 0);
    for (let i = 0; i < 90; i++) { away(); g.stepHeadless(1 / 30, H); }
    const after = (await import('/src/game/coins.js')).coins();
    out.delivered = { stars: want, state: J.state, coins: after - before, stillWanted: g.heat.value > 0 };

    // Busted on the way.
    await offer();
    toPick();
    await step(0.6);
    J.press();
    await step(2.4);
    const carrying = J.state;
    g.onBusted();
    out.busted = { was: carrying, now: J.state, marker: J.marker };
    g.restart();
    await step(0.5);
    out.afterRestart = { state: J.state, wait: Math.round(J.wait) };
  } catch (e) {
    out.err = String(e.stack || e);
  }
  out.done = true;
  return out;
}
