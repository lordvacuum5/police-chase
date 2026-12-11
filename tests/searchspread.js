// How far the search spreads once they have lost you. "I just sat there for like ... 10 minutes, and they just keep searching
// around the same area ... They need to be really split up ... they can see me from quite far away. So they can really split off
// quite a lot more and just drive around in the countryside in general."
//
//   const s = await import('/tests/searchspread.js');  s.start(6)   (6: the lockdown; 5: an ordinary five stars; s.start(6, true): the old search)
//   then  await s.run(20)  a few times (seconds of game each call), and  s.report()
//
// Lost where the player was; the player then put far off out of the way and the helicopter grounded, so nobody finds them and the
// search is all there is. Reported: each unit's distance from where they lost you (median, 90th, furthest), and how many 100 m
// squares have a unit in them.
export function start(level = 6, old = false) {
  const g = window.__game;
  window.__oldSearch = old;
  g.paused = true;
  g.fpsTimer = -1e9;
  // Never arrested: the setup stands still among the force for forty seconds, and a BUSTED run stops everything.
  g.onBusted = () => {};
  g.outcome = null;
  g.heliGrounded = true;
  if (level === 6) { g.input.word = 'six'; g._wantedShortcut(g.input); g.heliGrounded = true; }
  else g._setWanted(level, false);
  // Let the force come.
  for (let i = 0; i < 160; i++) g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
  const k = g.dispatcher.knowledge;
  window.__ss = { lost: { x: g.player.position.x, z: g.player.position.z }, t: 0, rows: [], level };
  // Far off: the corner of the map furthest from where they lost you.
  const H = 900;
  const fx = g.player.position.x > 0 ? -H : H, fz = g.player.position.z > 0 ? -H : H;
  g.player.teleport({ x: fx, y: g.roadY ? 5 : 5, z: fz }, 0);
  k.seen = false; k.timeSinceSeen = g.dispatcher.trackSeconds + 0.5;
  k.position.set(window.__ss.lost.x, 0, window.__ss.lost.z);
  k.velocity.set(0, 0, 0);
  if (g.lockdown) g.lockdown.reportIn = 1e9;
  // Blind to the hidden car for good (2026-12-11): a unit put on near it saw it, the chase moved there and the far rule retired the
  // whole search, which read as n 0. Nobody can find it now; the search is all that is measured.
  const d = g.dispatcher;
  if (!d._blindWrap) {
    d._blindWrap = d._updateKnowledge;
    d._updateKnowledge = (dt) => { k.seen = false; k.spotter = null; k.timeSinceSeen += dt; d.inContact = false; };
  }
  return { units: g.dispatcher.units.length, lost: window.__ss.lost, hidden: { x: fx, z: fz } };
}

export async function run(seconds = 20) {
  const g = window.__game, s = window.__ss, k = g.dispatcher.knowledge;
  if (s.t === 0) { k.seen = false; k.position.set(s.lost.x, 0, s.lost.z); k.velocity.set(0, 0, 0); }
  for (let i = 0; i < seconds * 4; i++) {
    if (g.lockdown) g.lockdown.reportIn = 1e9;
    g.stepHeadless(0.25, { throttle: 0, brake: 1, steer: 0, handbrake: 1 });
    s.t += 0.25;
    // Blind: a unit that happens on the hidden car is not the search finding it, and would end the measurement. Counted, and
    // undone: they still have not seen you, last seen where they lost you.
    if (k.seen || k.timeSinceSeen < s.t) {
      if (k.seen) s.found = (s.found || 0) + 1;
      k.seen = false; k.position.set(s.lost.x, 0, s.lost.z); k.velocity.set(0, 0, 0);
      k.timeSinceSeen = s.t + g.dispatcher.trackSeconds + 0.5;
    }
    if (i % 8 === 0) await new Promise((r) => setTimeout(r));
  }
  const d = [];
  const cells = new Set();
  for (const u of g.dispatcher.units) {
    if (u.vehicle.disabled) continue;
    const p = u.vehicle.position;
    d.push(Math.hypot(p.x - s.lost.x, p.z - s.lost.z));
    cells.add(`${Math.floor(p.x / 100)},${Math.floor(p.z / 100)}`);
  }
  d.sort((a, b) => a - b);
  const q = (f) => Math.round(d[Math.min(d.length - 1, Math.floor(d.length * f))] || 0);
  const roles = {};
  for (const u of g.dispatcher.units) roles[u.role] = (roles[u.role] || 0) + 1;
  const row = { t: s.t, found: s.found || 0, n: d.length, median: q(0.5), p90: q(0.9), max: Math.round(d[d.length - 1] || 0), cells: cells.size, seen: k.seen, roles };
  s.rows.push(row);
  return row;
}

export function report() {
  return window.__ss;
}
