// Two games in one browser, a tab each, talking over a BroadcastChannel (http://localhost:8477/?net=local in both): nothing draws or runs
// in a tab that is not in front, so this steps each by the clock on the wall instead.
//   host and join from the menu in each tab, then in both:  const m = await import('/tests/coop.js');  m.run()      m.look() for what is there
// `window.__drive(g, t)`, if set, gives the player's controls.
let timer = null;
export function run() {
  const g = window.__game;
  g.paused = true; g._render = () => {};
  stop();
  let was = performance.now();
  const go = () => {
    const now = performance.now(), dt = Math.min(0.5, (now - was) / 1000);
    was = now;
    try { g.stepHeadless(dt, (window.__drive && window.__drive(g, g.clock)) || { throttle: 0, brake: 0, steer: 0, handbrake: 1 }); } catch (e) { window.__coopError = String(e.stack).slice(0, 700); return; }
    // The player's model where the car is, as drawing would put it: the hose's water starts from it.
    const p = g.player;
    if (p && p.view) { p.view.position.copy(p.position); if (p.rotation) p.view.quaternion.copy(p.rotation); }
    timer = setTimeout(go, 60);
  };
  go();
  return 'running';
}
export function stop() { clearTimeout(timer); timer = null; }
export function look() {
  const g = window.__game, p = g.player, v3 = (v) => [Math.round(v.position.x), Math.round(v.position.y), Math.round(v.position.z)];
  const em = g.emergency;
  return {
    map: g.mapDef.id, clock: Math.round(g.clock), open: g.netOpen, chaser: g.netChaser, service: g.serviceMode, police: g.soloPolice, car: p.spec && p.spec.name, at: v3(p),
    error: window.__coopError || (g.updateError && String(g.updateError.stack || g.updateError).slice(0, 500)) || null, errors: g.updateErrors || 0,
    units: g.dispatcher.units.map((u) => `${u.callsign || u.netId || '?'}:${u.role}`).slice(0, 12), traffic: g.traffic.cars.length,
    net: [...(g.netCars || new Map()).entries()].map(([id, v]) => `${id}:${v.spec && v.spec.name}@${v3(v)}`).slice(0, 14),
    suspect: g.netSuspect ? g.netSuspect.netId : null, heat: +g.heat.value.toFixed(2),
    fire: em && em.fire ? { cells: em.fire.cells.size, burning: [...em.fire.cells.values()].filter((c) => c.burning).length } : null,
    call: g.service && g.service.call ? g.service.call.kind || g.service.call.type || 'a call' : null, outcome: g.outcome || null,
    log: [...document.querySelectorAll('#radio div, #log div')].slice(-5).map((e) => e.textContent.slice(0, 80)),
  };
}
/** The menu, clicked through by what the buttons say: await m.click(['MULTIPLAYER', 'HOST A GAME', 'FIRE CREW', 'FIRE ENGINE', 'WEXBURY'], 'NAME'). */
export async function click(words, name = null) {
  const out = [];
  for (let k = 0; k < 60 && ![...document.querySelectorAll('#menu button')].some((b) => b.offsetParent !== null); k++) await new Promise((r) => setTimeout(r, 250));
  for (const t of words) {
    // A job or a button by how it starts (the runner's card says 'Not with a fire crew...'), a map or a car by any of its words.
    const b = [...document.querySelectorAll('#menu button, #maps .mapcard, #cars .carcard')].find((q) => {
      const said = q.textContent.toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').trim();
      return q.offsetParent !== null && (said.startsWith(t) || (q.matches('.mapcard, .carcard') && said.includes(t)));
    });
    if (name && document.getElementById('gamename').offsetParent !== null) document.getElementById('gamename').value = name;
    out.push(!b ? `no ${t}` : b.disabled ? `off: ${b.textContent}` : (b.click(), `ok ${t}`));
    await new Promise((r) => setTimeout(r, t === 'NEXT' && name ? 2500 : 250));
  }
  return { out, seen: [...document.querySelectorAll('#menu button, #menu .mapcard, #menuq, #joinnote, #netstatus')].filter((b) => b.offsetParent !== null).map((b) => (b.disabled ? '(off) ' : '') + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 80)) };
}
