// The emergency services, timed (game/emergency.js).
//
//   const m = await import('/tests/emergency.js');
//   m.fire({ x, z }, big)   // a fire there; the engines sent at once. m.log() for what has happened since.
//   m.ems(distance)         // the ambulance sent to a road node about that far from the hospital.
//
// Each logs every 5 s: clock, squares caught, squares burning, each engine's state and distance, the frame rate.
const out = [];
let timer = null;

export function log() { return out.join(' | '); }

function watch(fn) {
  out.length = 0;
  clearInterval(timer);
  timer = setInterval(() => out.push(fn()), 5000);
}

export function fire(site, big = false) {
  const g = window.__game, e = g.emergency;
  if (e.fire) e.fire.cells.clear();
  e.fire = null;
  e.startFire(site, big);
  e.fire.reportAt = 1;
  watch(() => {
    const f = e.fire;
    const burning = f ? [...f.cells.values()].filter((c) => c.burning).length : 0;
    const eng = e.engines.map((x) => `${x.state}${x.spraying ? '*' : ''}:${Math.round(Math.hypot(x.v.position.x - site.x, x.v.position.z - site.z))}`).join(',');
    return `${Math.round(g.clock)} ${f ? f.cells.size : 'out'} ${burning} ${eng} ${Math.round(g.fps || 0)}fps`;
  });
  return { size: e.fire.size, fromStation: Math.round(Math.hypot(site.x - e.station.site.cx, site.z - e.station.site.cz)) };
}

export function ems(distance = 220) {
  const g = window.__game, a = g.emergency.ambulance, h = a.home;
  const n = g.graph.nodes.find((n) => Math.abs(Math.hypot(n.x - h.x, n.z - h.z) - distance) < 40);
  g.emergency.callEMS({ x: n.x, y: 0, z: n.z }, 'public', null);
  watch(() => `${Math.round(g.clock)} ${a.state} ${Math.round(Math.hypot(a.v.position.x - n.x, a.v.position.z - n.z))} ${Math.round(Math.hypot(a.v.position.x - h.x, a.v.position.z - h.z))}`);
  return [Math.round(n.x), Math.round(n.z)];
}

/**
 * One responder to a road node `distance` m from home (ambulance: 'ambulance'; an engine: 'fireengine'), as an EMS call is. Samples
 * every 0.1 s: sliding (sideways speed over 2.5 m/s), off the road (more than 2 m past its edge). m.log() then gives the totals.
 */
export async function drive(kind = 'fireengine', distance = 600, seed = 1, old = false) {
  const g = window.__game, em = g.emergency;
  const r = kind === 'ambulance' ? em.ambulance : em.engines[0];
  // `old`: driven as before (traffic's driver, its lane, tight corners, no top speed of its own). Reload between the two.
  const { Driver, SKILL } = await import('/src/ai/driver.js');
  r.oldDrive = old;
  r.driver = new Driver(r.v, old ? SKILL.regular : SKILL.advanced);
  const h = r.home;
  const nodes = g.graph.nodes.filter((n) => n.edges.length && Math.abs(Math.hypot(n.x - h.x, n.z - h.z) - distance) < 60);
  const n = nodes[(seed * 7919) % nodes.length];
  r.send({ x: n.x, z: n.z }, 3);
  const st = { slide: 0, off: 0, t: 0, there: null, home: null, unstuck: 0, trace: [] };
  window.__driveSt = st;
  const t0 = g.clock;
  let lastTrace = -2, lastPut = 0;
  out.length = 0;
  clearInterval(timer);
  timer = setInterval(() => {
    const v = r.v;
    const dtv = (g.clock - t0) - st.t;
    st.t = g.clock - t0;
    const side = Math.abs(v.linvel.x * v.forward.z - v.linvel.z * v.forward.x);
    if (side > 2.5) st.slide += dtv;
    if (st.t - lastTrace >= 2 || (r.unstuck || 0) !== lastPut) {
      st.trace.push(`${Math.round(st.t)}:${Math.round(v.position.x)},${Math.round(v.position.z)}${r.driver.reverseTimer > 0 ? 'R' : ''}${(r.unstuck || 0) !== lastPut ? '*' : ''}`);
      lastTrace = st.t; lastPut = r.unstuck || 0;
    }
    const s = g.graph.nearestEdge(v.position.x, v.position.z, 60);
    if (!s || s.dist > s.edge.width * 0.5 + 2) st.off += dtv;
    if (st.there === null && r.state === 'there') st.there = +st.t.toFixed(1);
    if (st.home === null && st.there !== null && r.state === 'home') st.home = +st.t.toFixed(1);
    st.unstuck = r.unstuck || 0;
    out[0] = `${kind} to ${Math.round(n.x)},${Math.round(n.z)}: there ${st.there}s, home ${st.home}s, sliding ${st.slide.toFixed(1)}s, off road ${st.off.toFixed(1)}s, put back ${st.unstuck}, ${r.state}`;
    if (st.home !== null) clearInterval(timer);
  }, 100);
  return [Math.round(n.x), Math.round(n.z)];
}

/**
 * The Wexbury corner the fire engine got stuck on (Albion Road / Chapel Street, a turn of about 135 degrees): engine 0 put 90 m before
 * it, heading in, sent to (547, 416). `corner` is the route's corner cut (window.__callCorner). Says after 25 s how far it got.
 */
export async function corner(corner = 30) {
  const g = window.__game, r = g.emergency.engines[0];
  window.__callCorner = corner;
  r.v.teleport({ x: 197, y: g.groundAt(197, 226) + 1.2, z: 226 }, Math.atan2(145 - 197, 260 - 226));
  r.state = 'home';
  r.driver.setPath([]);
  r.unstuck = 0;
  r.send({ x: 547, z: 416 }, 3);
  r.delay = 0;
  const t0 = performance.now(), tr = [];
  while (performance.now() - t0 < 25000) {
    await new Promise((res) => setTimeout(res, 1000));
    tr.push(`${Math.round(r.v.position.x)},${Math.round(r.v.position.z)}`);
  }
  return `corner ${corner}: after 25 s at ${tr[tr.length - 1]}, put back ${r.unstuck || 0} | ${tr.join(' ')}`;
}

/**
 * A fire by a road, `from` m or more from you, reported at once: the cordon either side (Emergency._planCordon) and whether its cars
 * pull aside for the engines. m.log() every 5 s: cordons built, each car's state and distance from its block spot, engines.
 */
export function cordon(from = 300) {
  const g = window.__game, em = g.emergency, p = g.player.position;
  let at = null;
  for (const e of g.graph.edges) {
    if (e.dead || e.cut || e.kind === 'alley' || e.kind === 'track' || e.width < 6 || e.length < 160) continue;
    const m = g.graph.pointAt(e, e.length / 2);
    if (Math.hypot(m.x - p.x, m.z - p.z) < from) continue;
    const ox = -m.tz * (e.width / 2 + 9), oz = m.tx * (e.width / 2 + 9);
    at = { x: m.x + ox, z: m.z + oz };
    break;
  }
  if (!at) return 'no site';
  em.fire = null;
  em.startFire(at, true);
  em.fire.reportAt = 0.5;
  watch(() => `${Math.round(g.clock)} plan ${em.cordonPlan.length} built ${em.cordons.length}: ${em.cordons.map((k) => `${k.state}:${Math.round(Math.hypot(k.v.position.x - k.block.x, k.v.position.z - k.block.z))}`).join(',')} | ${em.engines.map((e) => e.state + ':' + Math.round(Math.hypot(e.v.position.x - at.x, e.v.position.z - at.z))).join(',')} | burning ${em.fire ? [...em.fire.cells.values()].filter((c) => c.burning).length : 'out'}`);
  return [Math.round(at.x), Math.round(at.z)];
}
